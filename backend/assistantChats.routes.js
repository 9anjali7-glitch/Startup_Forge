const express = require('express');
const { randomUUID } = require('crypto');
const pool = require('./db');

const router = express.Router();
let schemaPromise;

function ensureAssistantChatSchema() {
  if (!schemaPromise) {
    schemaPromise = pool.query(`
      CREATE TABLE IF NOT EXISTS assistant_conversations (
        id UUID PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES auth_accounts(user_id) ON DELETE CASCADE,
        title TEXT NOT NULL DEFAULT 'New chat',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS assistant_conversations_user_updated_idx
        ON assistant_conversations(user_id, updated_at DESC);
      CREATE TABLE IF NOT EXISTS assistant_chat_messages (
        id BIGSERIAL PRIMARY KEY,
        conversation_id UUID NOT NULL REFERENCES assistant_conversations(id) ON DELETE CASCADE,
        role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
        content TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS assistant_chat_messages_conversation_idx
        ON assistant_chat_messages(conversation_id, id);
    `).catch(error => {
      schemaPromise = null;
      throw error;
    });
  }
  return schemaPromise;
}

function validConversationId(value) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(value || ''));
}

router.get('/', async (req, res) => {
  if (!req.auth?.id) return res.status(401).json({ error: 'Sign in to view saved AI chats.' });
  try {
    await ensureAssistantChatSchema();
    const result = await pool.query(`
      SELECT c.id, c.title, c.updated_at AS "updatedAt",
        (SELECT m.content FROM assistant_chat_messages m
          WHERE m.conversation_id = c.id ORDER BY m.id DESC LIMIT 1) AS preview
      FROM assistant_conversations c
      WHERE c.user_id = $1
      ORDER BY c.updated_at DESC
      LIMIT 100
    `, [req.auth.id]);
    return res.json({ conversations: result.rows });
  } catch (error) {
    console.error('Assistant history list failed:', error.message);
    return res.status(503).json({ error: 'Saved AI chats are temporarily unavailable.' });
  }
});

router.post('/', async (req, res) => {
  if (!req.auth?.id) return res.status(401).json({ error: 'Sign in to save AI chats.' });
  const title = typeof req.body?.title === 'string' ? req.body.title.trim().slice(0, 120) : '';
  const id = randomUUID();
  try {
    await ensureAssistantChatSchema();
    const result = await pool.query(
      'INSERT INTO assistant_conversations (id, user_id, title) VALUES ($1, $2, $3) RETURNING id, title, updated_at AS "updatedAt"',
      [id, req.auth.id, title || 'New chat']
    );
    return res.status(201).json({ conversation: result.rows[0] });
  } catch (error) {
    console.error('Assistant conversation create failed:', error.message);
    return res.status(503).json({ error: 'A new AI chat could not be saved right now.' });
  }
});

router.get('/:conversationId', async (req, res) => {
  if (!req.auth?.id) return res.status(401).json({ error: 'Sign in to open saved AI chats.' });
  if (!validConversationId(req.params.conversationId)) return res.status(400).json({ error: 'That chat link is invalid.' });
  try {
    await ensureAssistantChatSchema();
    const conversation = await pool.query(
      'SELECT id, title, updated_at AS "updatedAt" FROM assistant_conversations WHERE id = $1 AND user_id = $2',
      [req.params.conversationId, req.auth.id]
    );
    if (!conversation.rows.length) return res.status(404).json({ error: 'Saved chat not found.' });
    const messages = await pool.query(
      'SELECT role, content FROM assistant_chat_messages WHERE conversation_id = $1 ORDER BY id ASC',
      [req.params.conversationId]
    );
    return res.json({ conversation: conversation.rows[0], messages: messages.rows });
  } catch (error) {
    console.error('Assistant conversation load failed:', error.message);
    return res.status(503).json({ error: 'That saved AI chat could not be loaded right now.' });
  }
});

router.post('/:conversationId/turn', async (req, res) => {
  if (!req.auth?.id) return res.status(401).json({ error: 'Sign in to save AI chats.' });
  if (!validConversationId(req.params.conversationId)) return res.status(400).json({ error: 'That chat link is invalid.' });
  const userMessage = typeof req.body?.userMessage === 'string' ? req.body.userMessage.trim() : '';
  const assistantMessage = typeof req.body?.assistantMessage === 'string' ? req.body.assistantMessage.trim() : '';
  if (!userMessage || userMessage.length > 4000 || !assistantMessage || assistantMessage.length > 12000) {
    return res.status(400).json({ error: 'The chat turn is empty or too long to save.' });
  }
  let client;
  try {
    await ensureAssistantChatSchema();
    client = await pool.connect();
    await client.query('BEGIN');
    const updated = await client.query(`
      UPDATE assistant_conversations
      SET title = CASE WHEN title = 'New chat' THEN LEFT($3, 120) ELSE title END,
          updated_at = NOW()
      WHERE id = $1 AND user_id = $2
      RETURNING id, title, updated_at AS "updatedAt"
    `, [req.params.conversationId, req.auth.id, userMessage]);
    if (!updated.rows.length) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Saved chat not found.' });
    }
    await client.query(
      'INSERT INTO assistant_chat_messages (conversation_id, role, content) VALUES ($1, $2, $3), ($1, $4, $5)',
      [req.params.conversationId, 'user', userMessage, 'assistant', assistantMessage]
    );
    await client.query('COMMIT');
    return res.json({ conversation: updated.rows[0] });
  } catch (error) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    console.error('Assistant chat turn save failed:', error.message);
    return res.status(503).json({ error: 'This answer could not be added to saved chat history.' });
  } finally {
    if (client) client.release();
  }
});

module.exports = router;
