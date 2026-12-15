const express = require('express');
const { randomBytes, randomUUID, scrypt: scryptCallback, timingSafeEqual, createHash } = require('crypto');
const { promisify } = require('util');
const neo4j = require('neo4j-driver');
const pool = require('./db');
const { sendVerificationEmail, configured: emailConfigured } = require('./email.service');

const scrypt = promisify(scryptCallback);
const router = express.Router();
const uri = process.env.NEO4J_URI || 'bolt://host.docker.internal:7687';
const graph = neo4j.driver(uri, neo4j.auth.basic(
  process.env.NEO4J_USER || 'neo4j', process.env.NEO4J_PASSWORD || 'password'
), uri.startsWith('bolt') ? { encrypted: false } : {});

let schemaPromise;
function ensureAuthSchema() {
  if (!schemaPromise) {
    schemaPromise = pool.query(`
      CREATE TABLE IF NOT EXISTS auth_accounts (
        id UUID PRIMARY KEY,
        user_id TEXT NOT NULL UNIQUE,
        email TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        name TEXT NOT NULL,
        role TEXT NOT NULL CHECK (role IN ('founder', 'investor')),
        organization TEXT NOT NULL,
        email_verified_at TIMESTAMPTZ,
        verification_status TEXT NOT NULL DEFAULT 'not_required' CHECK (verification_status IN ('pending', 'verified', 'rejected', 'not_required')),
        verification_token_hash CHAR(64),
        verification_expires_at TIMESTAMPTZ,
        email_notifications BOOLEAN NOT NULL DEFAULT FALSE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      ALTER TABLE auth_accounts ADD COLUMN IF NOT EXISTS email_verified_at TIMESTAMPTZ;
      ALTER TABLE auth_accounts ADD COLUMN IF NOT EXISTS verification_status TEXT DEFAULT 'not_required';
      UPDATE auth_accounts SET verification_status = CASE WHEN role = 'founder' THEN 'pending' ELSE 'not_required' END WHERE verification_status IS NULL OR (role = 'founder' AND verification_status = 'not_required');
      ALTER TABLE auth_accounts ALTER COLUMN verification_status SET DEFAULT 'not_required';
      ALTER TABLE auth_accounts ALTER COLUMN verification_status SET NOT NULL;
      ALTER TABLE auth_accounts ADD COLUMN IF NOT EXISTS verification_token_hash CHAR(64);
      ALTER TABLE auth_accounts ADD COLUMN IF NOT EXISTS verification_expires_at TIMESTAMPTZ;
      ALTER TABLE auth_accounts ADD COLUMN IF NOT EXISTS email_notifications BOOLEAN NOT NULL DEFAULT FALSE;
      CREATE TABLE IF NOT EXISTS email_notification_windows (
        account_id UUID NOT NULL REFERENCES auth_accounts(id) ON DELETE CASCADE,
        notification_type TEXT NOT NULL,
        context_id TEXT NOT NULL,
        last_sent_at TIMESTAMPTZ NOT NULL,
        PRIMARY KEY (account_id, notification_type, context_id)
      );
      CREATE TABLE IF NOT EXISTS auth_sessions (
        id UUID PRIMARY KEY,
        account_id UUID NOT NULL REFERENCES auth_accounts(id) ON DELETE CASCADE,
        token_hash CHAR(64) NOT NULL UNIQUE,
        expires_at TIMESTAMPTZ NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS auth_sessions_expiry_idx ON auth_sessions(expires_at);
    `).catch(error => {
      schemaPromise = null;
      throw error;
    });
  }
  return schemaPromise;
}

// Prepare auth tables as the process starts so the first user does not pay
// the one-time schema setup cost. Login still awaits this promise and retries
// if the database was unavailable during startup.
setImmediate(() => {
  ensureAuthSchema().catch(error => {
    console.error('Auth schema startup warm-up failed:', error.message);
  });
});

const tokenDigest = token => createHash('sha256').update(token).digest('hex');
async function makePasswordHash(password) {
  const salt = randomBytes(16);
  const key = await scrypt(password, salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$${salt.toString('base64url')}$${key.toString('base64url')}`;
}
async function verifyPassword(password, saved) {
  const [algorithm, saltText, keyText] = String(saved || '').split('$');
  if (algorithm !== 'scrypt' || !saltText || !keyText) return false;
  const expected = Buffer.from(keyText, 'base64url');
  const actual = await scrypt(password, Buffer.from(saltText, 'base64url'), expected.length, { N: 16384, r: 8, p: 1 });
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

const SESSION_CLEANUP_INTERVAL_MS = 15 * 60 * 1000;
let lastSessionCleanupAt = 0;
function cleanExpiredSessionsInBackground() {
  const now = Date.now();
  if (now - lastSessionCleanupAt < SESSION_CLEANUP_INTERVAL_MS) return;
  lastSessionCleanupAt = now;
  pool.query('DELETE FROM auth_sessions WHERE expires_at <= NOW()')
    .catch(error => console.error('Expired auth session cleanup failed:', error.message));
}

async function createSession(account) {
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  cleanExpiredSessionsInBackground();
  await pool.query(
    'INSERT INTO auth_sessions (id, account_id, token_hash, expires_at) VALUES ($1, $2, $3, $4)',
    [randomUUID(), account.id, tokenDigest(token), expiresAt]
  );
  return { token, expiresAt };
}

function publicAccount(account) {
  return {
    id: String(account.user_id),
    name: account.name,
    role: account.role,
    headline: account.role === 'founder' ? `Founder at ${account.organization}` : `Investor at ${account.organization}`,
    organization: account.organization,
    verificationStatus: account.verification_status || (account.role === 'founder' ? 'pending' : 'not_required'),
    expiresAt: account.expiresAt || account.expires_at,
  };
}

async function syncAccountProfile(account) {
  const id = String(account.user_id || account.id || '');
  if (!id || !['founder', 'investor'].includes(account.role)) throw new Error('Account profile is incomplete.');
  const session = graph.session();
  try {
    if (account.role === 'investor') {
      await session.run(`
        MERGE (u:Investor {id: $id})
        ON CREATE SET u.name = $name, u.firm_name = $organization,
          u.short_bio = '', u.location = 'Not provided', u.domain = '', u.primary_domain = '',
          u.is_active_investing = true, u.profile_source = 'account registration',
          u.verification_status = 'not_required'
        ON MATCH SET u.name = $name, u.firm_name = $organization
      `, { id, name: account.name, organization: account.organization });
    } else {
      await session.run(`
        MERGE (u:Company {id: $id})
        ON CREATE SET u.name = $organization, u.founder = $name,
          u.description = '', u.location = 'Not provided', u.domain = '',
          u.profile_source = 'account registration',
          u.verification_status = $verificationStatus
        ON MATCH SET u.name = $organization, u.founder = $name
      `, {
        id,
        name: account.name,
        organization: account.organization,
        verificationStatus: account.verification_status || 'pending',
      });
    }
  } finally {
    await session.close();
  }
}

async function authenticateToken(token) {
  if (!token || token.length > 200) return null;
  await ensureAuthSchema();
  const result = await pool.query(`
    SELECT a.id, a.user_id, a.name, a.role, a.organization, a.verification_status, s.expires_at
    FROM auth_sessions s JOIN auth_accounts a ON a.id = s.account_id
    WHERE s.token_hash = $1 AND s.expires_at > NOW()
  `, [tokenDigest(token)]);
  return result.rows[0] || null;
}

const authAttempts = new Map();
function limitAuthAttempts(req, res, next) {
  const now = Date.now();
  const key = req.ip || req.socket.remoteAddress || 'unknown';
  const prior = authAttempts.get(key);
  if (!prior || now - prior.start > 15 * 60 * 1000) {
    authAttempts.set(key, { start: now, count: 1 });
    return next();
  }
  if (prior.count >= 30) return res.status(429).json({ error: 'Too many sign-in attempts. Please wait 15 minutes and try again.' });
  prior.count += 1;
  next();
}

router.post('/register', limitAuthAttempts, async (req, res) => {
  const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  const role = typeof req.body?.role === 'string' ? req.body.role.trim().toLowerCase() : '';
  const organization = typeof req.body?.organization === 'string' ? req.body.organization.trim() : '';
  if (name.length < 2 || name.length > 120 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    return res.status(400).json({ error: 'Enter your name and a valid email address.' });
  }
  if (password.length < 12 || password.length > 128) return res.status(400).json({ error: 'Use a password between 12 and 128 characters.' });
  if (!['founder', 'investor'].includes(role) || organization.length < 2 || organization.length > 160) {
    return res.status(400).json({ error: 'Choose Founder or Investor and enter your company or fund.' });
  }

  const id = randomUUID();
  let account;
  let graphCreated = false;
  try {
    await ensureAuthSchema();
    const passwordHash = await makePasswordHash(password);
    const inserted = await pool.query(`
      INSERT INTO auth_accounts (id, user_id, email, password_hash, name, role, organization, verification_status)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
      RETURNING id, user_id, name, role, organization, verification_status
    `, [id, id, email, passwordHash, name, role, organization, role === 'founder' ? 'pending' : 'not_required']);
    account = inserted.rows[0];

    try {
      await syncAccountProfile(account);
      graphCreated = true;
    } catch (graphError) {
      // Keep authentication available while the optional graph service is offline.
      console.error('Account graph profile sync deferred:', graphError.message);
    }

    const { token, expiresAt } = await createSession(account);
    return res.status(201).json({ success: true, token, expiresAt, user: publicAccount({ ...account, expiresAt }) });
  } catch (error) {
    if (graphCreated) {
      const cleanup = graph.session();
      try { await cleanup.run('MATCH (u) WHERE u.id = $id DETACH DELETE u', { id }); }
      catch (cleanupError) { console.error('Could not remove an incomplete account profile:', cleanupError.message); }
      finally { await cleanup.close(); }
    }
    if (account) {
      await pool.query('DELETE FROM auth_accounts WHERE id = $1', [account.id]).catch(() => {});
    }
    if (error.code === '23505') return res.status(409).json({ error: 'An account with that email already exists.' });
    console.error('Account registration failed:', error.message);
    return res.status(503).json({ error: 'Account setup is temporarily unavailable. Please retry shortly.' });
  }
});

router.post('/login', limitAuthAttempts, async (req, res) => {
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  const requestedRole = typeof req.body?.role === 'string' ? req.body.role.trim().toLowerCase() : '';
  if (!['founder', 'investor'].includes(requestedRole)) {
    return res.status(400).json({ error: 'Select Founder or Investor before signing in.' });
  }
  if (email.length > 254 || password.length > 128) return res.status(400).json({ error: 'Email or password is invalid.' });
  try {
    await ensureAuthSchema();
    const result = await pool.query(
      'SELECT id, user_id, email, password_hash, name, role, organization, verification_status, email_verified_at FROM auth_accounts WHERE email = $1',
      [email]
    );
    const account = result.rows[0];
    if (!account || !(await verifyPassword(password, account.password_hash))) {
      return res.status(401).json({ error: 'Email or password is incorrect.' });
    }
    if (account.role !== requestedRole) {
      const accountRole = account.role === 'founder' ? 'Founder' : 'Investor';
      return res.status(403).json({ error: `This account is registered as a ${accountRole}. Select ${accountRole} and try again.` });
    }
    const { token, expiresAt } = await createSession(account);
    res.json({ success: true, token, expiresAt, user: publicAccount({ ...account, expiresAt }) });
    setImmediate(() => {
      syncAccountProfile(account).catch(graphError => {
        console.error('Sign-in graph profile sync deferred:', graphError.message);
      });
    });
    return;
  } catch (error) {
    console.error('Sign-in failed:', error.message);
    return res.status(503).json({ error: 'Sign-in is temporarily unavailable. Please retry shortly.' });
  }
});

router.post('/verify-email', async (req, res) => {
  const token = typeof req.body?.token === 'string' ? req.body.token : '';
  if (token.length < 20 || token.length > 200) return res.status(400).json({ error: 'Verification link is invalid or expired.' });
  try {
    await ensureAuthSchema();
    const verified = await pool.query(`
      UPDATE auth_accounts SET email_verified_at = NOW(), verification_token_hash = NULL, verification_expires_at = NULL
      WHERE verification_token_hash = $1 AND verification_expires_at > NOW()
      RETURNING id, user_id, name, role, organization, verification_status
    `, [tokenDigest(token)]);
    if (!verified.rows.length) return res.status(400).json({ error: 'Verification link is invalid or expired. Please register again.' });
    const account = verified.rows[0];
    const { token: sessionToken, expiresAt } = await createSession(account);
    return res.json({ success: true, token: sessionToken, expiresAt, user: publicAccount({ ...account, expiresAt }) });
  } catch (error) {
    console.error('Email verification failed:', error.message);
    return res.status(503).json({ error: 'Email verification is temporarily unavailable.' });
  }
});

router.get('/email-status', (_req, res) => res.json({ configured: emailConfigured() }));

function requireAdmin(req, res, next) {
  const configuredKey = process.env.ADMIN_API_KEY || '';
  const suppliedKey = req.get('x-admin-api-key') || '';
  const expected = Buffer.from(configuredKey);
  const actual = Buffer.from(suppliedKey);
  if (!configuredKey) return res.status(503).json({ error: 'Founder verification is disabled until ADMIN_API_KEY is configured.' });
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return res.status(401).json({ error: 'Invalid administrative credentials.' });
  next();
}

router.get('/founder-verifications/pending', requireAdmin, async (_req, res) => {
  try {
    await ensureAuthSchema();
    const pending = await pool.query(`SELECT user_id AS "userId", email, name, organization, created_at
      FROM auth_accounts WHERE role = 'founder' AND verification_status = 'pending'
      ORDER BY created_at ASC`);
    return res.json({ founders: pending.rows });
  } catch (error) {
    console.error('Founder verification queue failed:', error.message);
    return res.status(503).json({ error: 'Founder verification queue is temporarily unavailable.' });
  }
});

router.get('/accounts', requireAdmin, async (_req, res) => {
  try {
    await ensureAuthSchema();
    const accounts = await pool.query(`SELECT user_id AS "accountId", email, name, role, organization,
      verification_status, email_verified_at, created_at FROM auth_accounts ORDER BY created_at ASC`);
    return res.json({ accounts: accounts.rows });
  } catch (error) {
    console.error('Account roster failed:', error.message);
    return res.status(503).json({ error: 'Account roster is temporarily unavailable.' });
  }
});

router.post('/founder-verifications/:userId', requireAdmin, async (req, res) => {
  const status = req.body?.status;
  if (!['verified', 'rejected'].includes(status)) return res.status(400).json({ error: 'Status must be verified or rejected.' });
  try {
    await ensureAuthSchema();
    const updated = await pool.query(`UPDATE auth_accounts SET verification_status = $2
      WHERE user_id = $1 AND role = 'founder'
      RETURNING user_id, name, organization, verification_status`, [req.params.userId, status]);
    if (!updated.rows.length) return res.status(404).json({ error: 'Founder account was not found.' });
    const founder = updated.rows[0];
    try {
      await syncAccountProfile({ ...founder, role: 'founder', verification_status: status });
    } catch (graphError) {
      console.error('Founder graph profile sync deferred:', graphError.message);
    }
    return res.json({ success: true, founder });
  } catch (error) {
    console.error('Founder verification update failed:', error.message);
    return res.status(503).json({ error: 'Founder verification update is temporarily unavailable.' });
  }
});

router.put('/email-preferences', async (req, res) => {
  const account = await authenticateToken(req.get('authorization')?.replace(/^Bearer\\s+/i, ''));
  if (!account) return res.status(401).json({ error: 'Sign in again to continue.' });
  const enabled = req.body?.enabled === true;
  try {
    const updated = await pool.query(`UPDATE auth_accounts SET email_notifications = $2
      WHERE user_id = $1 AND ($2 = FALSE OR email_verified_at IS NOT NULL)
      RETURNING email_notifications`, [String(account.user_id), enabled]);
    if (!updated.rows.length) return res.status(400).json({ error: 'Verify your email before enabling notifications.' });
    return res.json({ success: true, enabled: updated.rows[0].email_notifications });
  } catch (error) {
    console.error('Email preferences update failed:', error.message);
    return res.status(503).json({ error: 'Email preferences are temporarily unavailable.' });
  }
});

router.post('/logout', async (req, res) => {
  const token = req.get('authorization')?.replace(/^Bearer\s+/i, '');
  if (token) {
    try {
      await ensureAuthSchema();
      await pool.query('DELETE FROM auth_sessions WHERE token_hash = $1', [tokenDigest(token)]);
    } catch (error) {
      console.error('Session logout failed:', error.message);
      return res.status(503).json({ error: 'The session could not be revoked on the server. Close this tab and sign in again later.' });
    }
  }
  res.json({ success: true });
});

router.get('/me', async (req, res) => {
  const account = await authenticateToken(req.get('authorization')?.replace(/^Bearer\s+/i, ''));
  if (!account) return res.status(401).json({ error: 'Sign in again to continue.' });
  res.json({ success: true, user: publicAccount(account) });
});

module.exports = { router, authenticateToken };


