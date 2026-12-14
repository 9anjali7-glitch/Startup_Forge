const express = require('express');
const crypto = require('crypto');
const { randomUUID } = require('crypto');
const neo4j = require('neo4j-driver');
const pool = require('./db');
require('dotenv').config();

const router = express.Router();
const uri = process.env.NEO4J_URI || 'bolt://host.docker.internal:7687';
const driver = neo4j.driver(
  uri,
  neo4j.auth.basic(process.env.NEO4J_USER || 'neo4j', process.env.NEO4J_PASSWORD || 'password'),
  uri.startsWith('bolt') ? { encrypted: false } : {}
);

let messageSchemaPromise;
function ensureMessageSchema() {
  if (!messageSchemaPromise) {
    messageSchemaPromise = pool.query(`
      CREATE TABLE IF NOT EXISTS direct_messages (
        id UUID PRIMARY KEY,
        connection_id TEXT NOT NULL,
        sender_id TEXT NOT NULL,
        content TEXT NOT NULL,
        message_type TEXT NOT NULL DEFAULT 'text'
          CHECK (message_type IN ('text', 'image', 'file')),
        file_name TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS direct_messages_conversation_idx
        ON direct_messages (connection_id, created_at DESC, id DESC);
      CREATE TABLE IF NOT EXISTS direct_message_clear_requests (
        connection_id TEXT PRIMARY KEY,
        requested_by TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('PENDING', 'ACCEPTED', 'REJECTED')),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `).catch(error => {
      messageSchemaPromise = null;
      throw error;
    });
  }
  return messageSchemaPromise;
}

async function getConversationAccess(userId, targetUserId, userRole) {
  if (!userId || !targetUserId || userId === targetUserId || !['founder', 'investor'].includes(userRole)) return null;
  const accounts = await pool.query(
    'SELECT user_id, role FROM auth_accounts WHERE user_id = ANY($1::text[])',
    [[userId, targetUserId]]
  );
  if (accounts.rows.length !== 2) return null;
  const target = accounts.rows.find(account => String(account.user_id) === targetUserId);
  const expectedSenderRole = userRole;
  const sender = accounts.rows.find(account => String(account.user_id) === userId);
  if (!sender || !target || sender.role !== expectedSenderRole) return null;

  const senderLabel = sender.role === 'investor' ? 'Investor' : 'Company';
  const targetLabel = target.role === 'investor' ? 'Investor' : 'Company';
  const session = driver.session();
  try {
    const result = await session.run(`
      MATCH (sender:${senderLabel} {id: $userId})-[:CONNECTED_TO]-(target:${targetLabel} {id: $targetUserId})
      RETURN count(*) > 0 AS isConnected
    `, { userId, targetUserId });
    if (!result.records[0]?.get('isConnected')) return null;
  } finally {
    await session.close();
  }

  const ids = [userId, targetUserId].sort();
  const roomKey = crypto.createHash('sha256').update(`chat:${ids[0]}_${ids[1]}`).digest('hex');
  return { connectionId: `conn_${ids[0]}_${ids[1]}`, roomKey };
}

function conversationId(req, res, next) {
  const userId = String(req.auth?.id || req.get('x-user-id') || '');
  const targetUserId = String(req.params.targetUserId || '').trim();
  if (!userId || !targetUserId || targetUserId.length > 160) {
    return res.status(400).json({ error: 'A valid connected account is required.' });
  }
  req.conversationUserId = userId;
  req.conversationTargetId = targetUserId;
  next();
}

router.post('/', async (req, res) => {
  const userId = String(req.auth?.id || req.get('x-user-id') || '');
  const targetUserId = String(req.body?.targetUserId || '').trim();
  if (!userId || !targetUserId) return res.status(400).json({ error: 'Missing x-user-id or targetUserId' });
  try {
    const access = await getConversationAccess(userId, targetUserId, req.auth?.role);
    if (!access) return res.status(403).json({ error: 'Chat is available only between connected registered accounts.' });
    return res.json(access);
  } catch (error) {
    console.error('Chat authorization failed:', error.message);
    return res.status(503).json({ error: 'Chat is temporarily unavailable.' });
  }
});

router.get('/:targetUserId/messages', conversationId, async (req, res) => {
  try {
    const access = await getConversationAccess(req.conversationUserId, req.conversationTargetId, req.auth?.role);
    if (!access) return res.status(403).json({ error: 'Chat is available only between connected registered accounts.' });
    await ensureMessageSchema();
    const [result, clearResult] = await Promise.all([
      pool.query(`
        SELECT id, sender_id, content, message_type, file_name,
          FLOOR(EXTRACT(EPOCH FROM created_at) * 1000)::bigint AS timestamp
        FROM (
          SELECT id, sender_id, content, message_type, file_name, created_at
          FROM direct_messages
          WHERE connection_id = $1
          ORDER BY created_at DESC, id DESC
          LIMIT 500
        ) recent
        ORDER BY created_at ASC, id ASC
      `, [access.connectionId]),
      pool.query('SELECT requested_by, status FROM direct_message_clear_requests WHERE connection_id = $1', [access.connectionId])
    ]);
    const clearRequest = clearResult.rows[0]
      ? { requestedBy: String(clearResult.rows[0].requested_by), status: clearResult.rows[0].status }
      : null;
    return res.json({ clearRequest, messages: result.rows.map(row => ({
      id: String(row.id),
      senderId: String(row.sender_id),
      content: row.content,
      type: row.message_type,
      fileName: row.file_name,
      timestamp: Number(row.timestamp),
    })) });
  } catch (error) {
    console.error('Chat history fetch failed:', error.message);
    return res.status(503).json({ error: 'Messages are temporarily unavailable.' });
  }
});

router.post('/:targetUserId/messages', conversationId, async (req, res) => {
  const content = typeof req.body?.content === 'string' ? req.body.content : '';
  const type = String(req.body?.type || 'text');
  const fileName = typeof req.body?.fileName === 'string' ? req.body.fileName.trim().slice(0, 255) : null;
  if (!content.trim() || content.length > 2_500_000 || !['text', 'image', 'file'].includes(type)) {
    return res.status(400).json({ error: 'Message is empty, too large, or has an unsupported type.' });
  }
  if (type === 'text' && content.length > 4000) return res.status(400).json({ error: 'Text messages can contain up to 4,000 characters.' });

  try {
    const access = await getConversationAccess(req.conversationUserId, req.conversationTargetId, req.auth?.role);
    if (!access) return res.status(403).json({ error: 'Chat is available only between connected registered accounts.' });
    await ensureMessageSchema();
    const result = await pool.query(`
      INSERT INTO direct_messages (id, connection_id, sender_id, content, message_type, file_name)
      VALUES ($1, $2, $3, $4, $5, $6)
      RETURNING id, sender_id, content, message_type, file_name,
        FLOOR(EXTRACT(EPOCH FROM created_at) * 1000)::bigint AS timestamp
    `, [randomUUID(), access.connectionId, req.conversationUserId, content, type, fileName]);
    const row = result.rows[0];
    return res.status(201).json({ message: {
      id: String(row.id),
      senderId: String(row.sender_id),
      content: row.content,
      type: row.message_type,
      fileName: row.file_name,
      timestamp: Number(row.timestamp),
    } });
  } catch (error) {
    console.error('Chat message send failed:', error.message);
    return res.status(503).json({ error: 'Message could not be sent right now.' });
  }
});

router.post('/:targetUserId/clear-request', conversationId, async (req, res) => {
  try {
    const access = await getConversationAccess(req.conversationUserId, req.conversationTargetId, req.auth?.role);
    if (!access) return res.status(403).json({ error: 'You can only clear chats with connected registered accounts.' });
    await ensureMessageSchema();
    const result = await pool.query(`
      INSERT INTO direct_message_clear_requests (connection_id, requested_by, status, updated_at)
      VALUES ($1, $2, 'PENDING', NOW())
      ON CONFLICT (connection_id) DO UPDATE
        SET requested_by = EXCLUDED.requested_by, status = 'PENDING', updated_at = NOW()
        WHERE direct_message_clear_requests.status <> 'PENDING'
      RETURNING status
    `, [access.connectionId, req.conversationUserId]);
    if (!result.rows.length) return res.status(409).json({ error: 'A clear request is already waiting for the other person.' });
    return res.json({ status: 'PENDING' });
  } catch (error) {
    console.error('Chat clear request failed:', error.message);
    return res.status(503).json({ error: 'The clear request could not be sent.' });
  }
});

router.post('/:targetUserId/clear-respond', conversationId, async (req, res) => {
  const decision = String(req.body?.decision || '').toUpperCase();
  if (!['ACCEPTED', 'REJECTED'].includes(decision)) return res.status(400).json({ error: 'Choose whether to accept or reject the clear request.' });
  let client;
  try {
    const access = await getConversationAccess(req.conversationUserId, req.conversationTargetId, req.auth?.role);
    if (!access) return res.status(403).json({ error: 'You can only respond to a clear request from a connected account.' });
    await ensureMessageSchema();
    client = await pool.connect();
    await client.query('BEGIN');
    const result = await client.query(`
      UPDATE direct_message_clear_requests
      SET status = $3, updated_at = NOW()
      WHERE connection_id = $1 AND status = 'PENDING' AND requested_by <> $2
      RETURNING connection_id
    `, [access.connectionId, req.conversationUserId, decision]);
    if (!result.rows.length) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'There is no pending clear request from the other account.' });
    }
    if (decision === 'ACCEPTED') {
      await client.query('DELETE FROM direct_messages WHERE connection_id = $1', [access.connectionId]);
    }
    await client.query('COMMIT');
    return res.json({ status: decision });
  } catch (error) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    console.error('Chat clear decision failed:', error.message);
    return res.status(503).json({ error: 'The clear decision could not be saved.' });
  } finally {
    if (client) client.release();
  }
});

module.exports = router;
