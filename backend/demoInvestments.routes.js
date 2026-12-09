const express = require('express');
const pool = require('./db');

const router = express.Router();
let schemaPromise;

function ensureSchema() {
  if (!schemaPromise) {
    schemaPromise = pool.query(`
      CREATE TABLE IF NOT EXISTS demo_investment_reports (
        connection_id TEXT NOT NULL,
        submitted_by TEXT NOT NULL,
        role TEXT NOT NULL CHECK (role IN ('founder', 'investor')),
        round TEXT,
        year TEXT,
        amount TEXT,
        approval_status TEXT NOT NULL DEFAULT 'PENDING_FOUNDER',
        reviewed_by TEXT,
        reviewed_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        removal_status TEXT NOT NULL DEFAULT 'NONE',
        removal_requested_by TEXT,
        removal_responded_at TIMESTAMPTZ,
        PRIMARY KEY (connection_id, submitted_by)
      );
      CREATE INDEX IF NOT EXISTS demo_investment_reports_connection_idx
        ON demo_investment_reports (connection_id);
      ALTER TABLE demo_investment_reports ADD COLUMN IF NOT EXISTS approval_status TEXT NOT NULL DEFAULT 'PENDING_FOUNDER';
      ALTER TABLE demo_investment_reports ADD COLUMN IF NOT EXISTS reviewed_by TEXT;
      ALTER TABLE demo_investment_reports ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ;
      ALTER TABLE demo_investment_reports ADD COLUMN IF NOT EXISTS removal_status TEXT NOT NULL DEFAULT 'NONE';
      ALTER TABLE demo_investment_reports ADD COLUMN IF NOT EXISTS removal_requested_by TEXT;
      ALTER TABLE demo_investment_reports ADD COLUMN IF NOT EXISTS removal_responded_at TIMESTAMPTZ;
    `).catch(error => {
      schemaPromise = null;
      throw error;
    });
  }
  return schemaPromise;
}

async function getAcceptedDemoConnection(connectionId, userId) {
  await ensureSchema();
  const result = await pool.query(`
    SELECT id, sender_id, sender_role, receiver_id, receiver_role
    FROM demo_connection_requests
    WHERE id = $1 AND status = 'ACCEPTED' AND connection_active = TRUE
      AND (sender_id = $2 OR receiver_id = $2)
  `, [connectionId, userId]);
  return result.rows[0] || null;
}

function normalizeAmount(value) {
  return String(value ?? '').replace(/[^0-9.]/g, '').replace(/\.00$/, '');
}

router.get('/updates', async (req, res) => {
  const userId = String(req.get('x-user-id') || '');
  if (!userId) return res.status(401).json({ error: 'Sign in to view confirmed investment activity.' });
  try {
    await ensureSchema();
    const result = await pool.query(`
      SELECT r.round, r.year, r.amount, r.updated_at,
        c.sender_id, c.sender_role, c.sender_name, c.sender_headline,
        c.receiver_id, c.receiver_role, c.receiver_name, c.receiver_headline
      FROM demo_investment_reports r
      JOIN demo_connection_requests c ON c.id = r.connection_id
      WHERE c.status = 'ACCEPTED' AND c.connection_active = TRUE AND r.role = 'investor'
        AND r.approval_status = 'ACCEPTED' AND r.amount IS NOT NULL
        AND COALESCE(r.removal_status, 'NONE') <> 'ACCEPTED'
        AND ($1 = c.sender_id OR $1 = c.receiver_id)
      ORDER BY r.updated_at DESC
    `, [userId]);
    const stripRole = value => String(value || '').replace(/^(?:(?:co-)?founder|ceo|investor)(?:\s*&\s*ceo)?\s+(?:at|of)\s+/i, '').trim();
    return res.json(result.rows.map(row => {
      const founderIsSender = row.sender_role === 'founder';
      const founder = founderIsSender ? row.sender_name : row.receiver_name;
      const founderHeadline = founderIsSender ? row.sender_headline : row.receiver_headline;
      const investor = founderIsSender ? row.receiver_name : row.sender_name;
      return {
        company: stripRole(founderHeadline) || founder,
        founder,
        investor,
        round: row.round,
        year: row.year,
        amount: row.amount,
        time: row.updated_at,
      };
    }));
  } catch (error) {
    console.error('Demo confirmed investment activity failed:', error.message);
    return res.status(503).json({ error: 'Confirmed investment activity is temporarily unavailable.' });
  }
});

// Only mutually confirmed deals are shown. Accepted removal requests hide them immediately.
router.get('/profile-history', async (req, res) => {
  const role = String(req.query.role || '').toLowerCase();
  const name = String(req.query.name || '').trim().slice(0, 120);
  const company = String(req.query.company || '').trim().slice(0, 160);
  if (!['founder', 'investor'].includes(role) || name.length < 2) {
    return res.status(400).json({ error: 'A valid profile role and name are required.' });
  }
  try {
    await ensureSchema();
    const result = await pool.query(`
      SELECT r.round, r.year, r.amount, r.updated_at,
        c.sender_role, c.sender_name, c.sender_headline,
        c.receiver_role, c.receiver_name, c.receiver_headline
      FROM demo_investment_reports r
      JOIN demo_connection_requests c ON c.id = r.connection_id
      WHERE c.status = 'ACCEPTED' AND c.connection_active = TRUE
        AND r.role = 'investor' AND r.approval_status = 'ACCEPTED'
        AND r.amount IS NOT NULL AND COALESCE(r.removal_status, 'NONE') <> 'ACCEPTED'
        AND (($1 = 'founder' AND c.sender_role = 'founder'
              AND (lower(c.sender_name) = lower($2) OR ($3 <> '' AND lower(c.sender_headline) = lower($3))))
          OR ($1 = 'founder' AND c.receiver_role = 'founder'
              AND (lower(c.receiver_name) = lower($2) OR ($3 <> '' AND lower(c.receiver_headline) = lower($3))))
          OR ($1 = 'investor' AND c.sender_role = 'investor' AND lower(c.sender_name) = lower($2)
              AND ($3 = '' OR lower(c.sender_headline) LIKE '%' || lower($3) || '%'))
          OR ($1 = 'investor' AND c.receiver_role = 'investor' AND lower(c.receiver_name) = lower($2)
              AND ($3 = '' OR lower(c.receiver_headline) LIKE '%' || lower($3) || '%')))
      ORDER BY r.updated_at DESC
    `, [role, name, company]);
    const stripRole = value => String(value || '').replace(/^(?:(?:co-)?founder|ceo|investor)(?:\s*&\s*ceo)?\s+(?:at|of)\s+/i, '').trim();
    return res.json(result.rows.map(row => {
      const founderIsSender = row.sender_role === 'founder';
      return {
        company: stripRole(founderIsSender ? row.sender_headline : row.receiver_headline) || (founderIsSender ? row.sender_name : row.receiver_name),
        founder: founderIsSender ? row.sender_name : row.receiver_name,
        investor: founderIsSender ? row.receiver_name : row.sender_name,
        round: row.round, year: row.year, amount: row.amount, time: row.updated_at,
      };
    }));
  } catch (error) {
    console.error('Profile investment history failed:', error.message);
    return res.status(503).json({ error: 'Investment history is temporarily unavailable.' });
  }
});

router.get('/status/:connectionId', async (req, res) => {
  const userId = String(req.get('x-user-id') || '');
  const connectionId = String(req.params.connectionId || '');
  if (!userId || !connectionId) return res.status(400).json({ error: 'Missing connection or user.' });
  try {
    await ensureSchema();
    const result = await pool.query(`
      SELECT r.round, r.year, r.amount, r.approval_status, r.submitted_by, r.removal_status, r.removal_requested_by
      FROM demo_connection_requests c
      LEFT JOIN LATERAL (
        SELECT round, year, amount, approval_status, submitted_by, removal_status, removal_requested_by
        FROM demo_investment_reports
        WHERE connection_id = c.id AND role = 'investor' AND amount IS NOT NULL
        ORDER BY updated_at DESC LIMIT 1
      ) r ON TRUE
      WHERE c.id = $1 AND c.status = 'ACCEPTED' AND c.connection_active = TRUE
        AND ($2 = c.sender_id OR $2 = c.receiver_id)
    `, [connectionId, userId]);
    if (!result.rows[0]) return res.status(404).json({ error: 'Accepted demo connection not found.' });
    const report = result.rows[0];
    if (!report.submitted_by) return res.json({ status: 'NONE' });
    return res.json({ status: report.removal_status === 'ACCEPTED' ? 'REMOVED' : report.approval_status, removalStatus: report.removal_status || 'NONE', removalRequestedBy: report.removal_requested_by, deal: report.removal_status === 'ACCEPTED' ? undefined : { round: report.round, year: report.year, amount: report.amount }, investorId: report.submitted_by });
  } catch (error) {
    console.error('Demo investment status failed:', error.message);
    return res.status(503).json({ error: 'Investment reports are temporarily unavailable.' });
  }
});

router.post('/remove-request', async (req, res) => {
  const userId = String(req.get('x-user-id') || '');
  const connectionId = String(req.body?.connectionId || '');
  if (!userId || !connectionId) return res.status(400).json({ error: 'Missing connection or user.' });
  try {
    const connection = await getAcceptedDemoConnection(connectionId, userId);
    if (!connection) return res.status(404).json({ error: 'Active connection not found.' });
    const result = await pool.query(`UPDATE demo_investment_reports SET removal_status = 'PENDING', removal_requested_by = $2,
      removal_responded_at = NULL, updated_at = NOW()
      WHERE connection_id = $1 AND role = 'investor' AND approval_status = 'ACCEPTED' AND amount IS NOT NULL
        AND removal_status IN ('NONE', 'REJECTED') RETURNING removal_status`, [connectionId, userId]);
    if (!result.rows[0]) return res.status(409).json({ error: 'No removable confirmed investment was found, or a request is already pending.' });
    res.json({ removalStatus: result.rows[0].removal_status });
  } catch (error) {
    console.error('Demo investment removal request failed:', error.message);
    res.status(503).json({ error: 'Could not request investment removal.' });
  }
});

router.post('/remove-respond', async (req, res) => {
  const userId = String(req.get('x-user-id') || '');
  const connectionId = String(req.body?.connectionId || '');
  const decision = String(req.body?.decision || '').toUpperCase();
  if (!userId || !connectionId || !['ACCEPTED', 'REJECTED'].includes(decision)) return res.status(400).json({ error: 'A valid decision is required.' });
  try {
    const connection = await getAcceptedDemoConnection(connectionId, userId);
    if (!connection) return res.status(404).json({ error: 'Active connection not found.' });
    const result = await pool.query(`UPDATE demo_investment_reports SET removal_status = $3,
      removal_responded_at = NOW(), updated_at = NOW()
      WHERE connection_id = $1 AND role = 'investor' AND approval_status = 'ACCEPTED'
        AND removal_status = 'PENDING' AND removal_requested_by <> $2 RETURNING removal_status`, [connectionId, userId, decision]);
    if (!result.rows[0]) return res.status(409).json({ error: 'No investment removal request is waiting for your agreement.' });
    res.json({ removalStatus: result.rows[0].removal_status });
  } catch (error) {
    console.error('Demo investment removal decision failed:', error.message);
    res.status(503).json({ error: 'Could not record your decision.' });
  }
});

router.post('/report', async (req, res) => {
  const userId = String(req.get('x-user-id') || '');
  const connectionId = String(req.body?.connectionId || '');
  if (!userId || !connectionId) return res.status(400).json({ error: 'Missing connection or user.' });
  try {
    const connection = await getAcceptedDemoConnection(connectionId, userId);
    if (!connection) return res.status(404).json({ error: 'Accepted demo connection not found.' });
  const role = connection.sender_id === userId ? connection.sender_role : connection.receiver_role;
  if (role !== 'investor') return res.status(403).json({ error: 'Only the investor can submit investment details.' });
    await pool.query(`
      INSERT INTO demo_investment_reports (connection_id, submitted_by, role)
      VALUES ($1, $2, $3)
      ON CONFLICT (connection_id, submitted_by) DO NOTHING
    `, [connectionId, userId, role]);
    return res.json({ success: true, status: 'PENDING' });
  } catch (error) {
    console.error('Demo investment report failed:', error.message);
    return res.status(503).json({ error: 'Investment reports are temporarily unavailable.' });
  }
});

router.post('/confirm', async (req, res) => {
  const userId = String(req.get('x-user-id') || '');
  const connectionId = String(req.body?.connectionId || '');
  const data = req.body?.data || {};
  const round = String(data.round || '').trim();
  const year = String(data.year || '').trim();
  const amount = String(data.amount || '').trim();
  if (!userId || !connectionId || !round || !/^\d{4}$/.test(year) || !normalizeAmount(amount)) {
    return res.status(400).json({ error: 'Enter a round, four-digit year, and investment amount.' });
  }
  try {
    const connection = await getAcceptedDemoConnection(connectionId, userId);
    if (!connection) return res.status(404).json({ error: 'Accepted demo connection not found.' });
    const role = connection.sender_id === userId ? connection.sender_role : connection.receiver_role;
    if (role !== 'investor') return res.status(403).json({ error: 'Only the investor can submit investment details.' });
    const prior = await pool.query('SELECT approval_status FROM demo_investment_reports WHERE connection_id = $1 AND submitted_by = $2', [connectionId, userId]);
    if (prior.rows[0]?.approval_status === 'ACCEPTED') return res.status(409).json({ error: 'The founder already accepted this record. It cannot be changed.' });
    await pool.query(`
    INSERT INTO demo_investment_reports (connection_id, submitted_by, role, round, year, amount, approval_status, updated_at)
      VALUES ($1, $2, $3, $4, $5, $6, 'PENDING_FOUNDER', NOW())
      ON CONFLICT (connection_id, submitted_by) DO UPDATE SET
        role = EXCLUDED.role, round = EXCLUDED.round, year = EXCLUDED.year,
        amount = EXCLUDED.amount, approval_status = 'PENDING_FOUNDER', reviewed_by = NULL, reviewed_at = NULL, updated_at = NOW()
    `, [connectionId, userId, role, round, year, amount]);
    return res.json({ status: 'PENDING_FOUNDER', success: true });
  } catch (error) {
    console.error('Demo investment confirmation failed:', error.message);
    return res.status(503).json({ error: 'Investment confirmation is temporarily unavailable.' });
  }
});

router.post('/respond', async (req, res) => {
  const userId = String(req.get('x-user-id') || '');
  const connectionId = String(req.body?.connectionId || '');
  const decision = String(req.body?.decision || '').toUpperCase();
  if (!userId || !connectionId || !['ACCEPTED', 'REJECTED'].includes(decision)) return res.status(400).json({ error: 'A valid decision is required.' });
  try {
    const connection = await getAcceptedDemoConnection(connectionId, userId);
    if (!connection) return res.status(404).json({ error: 'Accepted demo connection not found.' });
    const role = connection.sender_id === userId ? connection.sender_role : connection.receiver_role;
    if (role !== 'founder') return res.status(403).json({ error: 'Only the founder can accept or reject this report.' });
    const result = await pool.query(`UPDATE demo_investment_reports SET approval_status = $3, reviewed_by = $2, reviewed_at = NOW(), updated_at = NOW()
      WHERE connection_id = $1 AND role = 'investor' AND amount IS NOT NULL AND approval_status = 'PENDING_FOUNDER'
      RETURNING round, year, amount, approval_status`, [connectionId, userId, decision]);
    if (!result.rows[0]) return res.status(409).json({ error: 'There is no pending investor report to review.' });
    const deal = result.rows[0];
    return res.json({ status: deal.approval_status, deal: { round: deal.round, year: deal.year, amount: deal.amount } });
  } catch (error) {
    console.error('Demo investment decision failed:', error.message);
    return res.status(503).json({ error: 'Investment decision is temporarily unavailable.' });
  }
});

module.exports = router;


