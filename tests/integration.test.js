const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');

const projectRoot = path.resolve(__dirname, '..');
const port = 3100 + Math.floor(Math.random() * 1000);
const baseUrl = `http://127.0.0.1:${port}`;
const password = 'Integration-Test-Pass-2026!';

let server;
let serverOutput = '';

async function request(route, { method = 'GET', token, userId, body } = {}) {
  const headers = {};
  if (token) headers.authorization = `Bearer ${token}`;
  if (userId) headers['x-user-id'] = userId;
  if (body !== undefined) headers['content-type'] = 'application/json';
  const response = await fetch(`${baseUrl}${route}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let payload = null;
  try { payload = text ? JSON.parse(text) : null; } catch { payload = text; }
  return { status: response.status, payload };
}

async function waitForReady() {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    if (server.exitCode !== null) throw new Error(`Backend exited early.\\n${serverOutput}`);
    try {
      const response = await fetch(`${baseUrl}/health`);
      if (response.ok) return;
    } catch { /* The service is still starting. */ }
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
  throw new Error(`Backend did not become healthy.\\n${serverOutput}`);
}

test('PostgreSQL and Neo4j integration: accounts, roles, connections, chat, investments, and ownership', async t => {
  const env = {
    ...process.env,
    NODE_ENV: 'test',
    PORT: String(port),
    DATABASE_URL: process.env.DATABASE_URL || 'postgresql://startupforge:startupforge_test@127.0.0.1:5432/startupforge_test',
    NEO4J_URI: process.env.NEO4J_URI || 'bolt://127.0.0.1:7687',
    NEO4J_USER: process.env.NEO4J_USER || 'neo4j',
    NEO4J_PASSWORD: process.env.NEO4J_PASSWORD || 'testpassword123',
    CORS_ORIGINS: 'http://localhost:5173',
  };
  server = spawn(process.execPath, ['backend/server.js'], { cwd: projectRoot, env, stdio: ['ignore', 'pipe', 'pipe'] });
  server.stdout.on('data', chunk => { serverOutput += chunk.toString(); });
  server.stderr.on('data', chunk => { serverOutput += chunk.toString(); });
  t.after(() => {
    if (server && server.exitCode === null) server.kill('SIGTERM');
  });
  await waitForReady();

  const unique = `${Date.now()}-${process.pid}`;
  async function register(role, prefix, name, organization) {
    const response = await request('/api/auth/register', {
      method: 'POST',
      body: { name, email: `${prefix}-${unique}@integration.startupforge.test`, password, role, organization },
    });
    assert.equal(response.status, 201, JSON.stringify(response.payload));
    assert.ok(response.payload.token);
    return { ...response.payload.user, token: response.payload.token };
  }

  const investor = await register('investor', 'investor', 'CI Investor', 'CI Ventures');
  const founder = await register('founder', 'founder', 'CI Founder', 'CI Startup');
  const unrelatedInvestor = await register('investor', 'other', 'Other Investor', 'Other Fund');

  await t.test('login enforces selected role and creates usable sessions', async () => {
    const wrongRole = await request('/api/auth/login', {
      method: 'POST',
      body: { email: `investor-${unique}@integration.startupforge.test`, password, role: 'founder' },
    });
    assert.equal(wrongRole.status, 403);
    const login = await request('/api/auth/login', {
      method: 'POST',
      body: { email: `investor-${unique}@integration.startupforge.test`, password, role: 'investor' },
    });
    assert.equal(login.status, 200, JSON.stringify(login.payload));
    assert.equal(login.payload.user.role, 'investor');
    const me = await request('/api/auth/me', { token: login.payload.token });
    assert.equal(me.status, 200);
    assert.equal(me.payload.user.id, investor.id);
  });

  await t.test('connection request is accepted only by the intended registered peer', async () => {
    const spoofed = await request('/connections/request', {
      method: 'POST',
      token: investor.token,
      userId: unrelatedInvestor.id,
      body: { sender_id: investor.id, sender_role: 'investor', receiver_id: founder.id, receiver_role: 'founder', receiver_name: founder.name, receiver_company: founder.organization },
    });
    assert.equal(spoofed.status, 403);

    const sent = await request('/connections/request', {
      method: 'POST',
      token: investor.token,
      userId: investor.id,
      body: { sender_id: 'forged-id', sender_role: 'founder', receiver_id: founder.id, receiver_role: 'founder', receiver_name: founder.name, receiver_company: founder.organization },
    });
    assert.equal(sent.status, 201, JSON.stringify(sent.payload));
    assert.equal(sent.payload.status, 'PENDING');

    const requestId = `${investor.id}_${founder.id}_investor`;
    const accepted = await request(`/connections/accept/${encodeURIComponent(requestId)}`, {
      method: 'POST', token: founder.token, userId: founder.id,
    });
    assert.equal(accepted.status, 200, JSON.stringify(accepted.payload));
    assert.equal(accepted.payload.status, 'ACCEPTED');
  });

  const ids = [investor.id, founder.id].sort();
  const connectionId = `conn_${ids[0]}_${ids[1]}`;

  await t.test('chat is limited to connected accounts, stores messages, and requires mutual clear approval', async () => {
    const outsider = await request('/chat', {
      method: 'POST', token: unrelatedInvestor.token, userId: unrelatedInvestor.id,
      body: { targetUserId: founder.id },
    });
    assert.equal(outsider.status, 403);

    const opened = await request('/chat', {
      method: 'POST', token: investor.token, userId: investor.id,
      body: { targetUserId: founder.id },
    });
    assert.equal(opened.status, 200, JSON.stringify(opened.payload));

    const sent = await request(`/chat/${founder.id}/messages`, {
      method: 'POST', token: investor.token, userId: investor.id,
      body: { content: 'integration message', type: 'text' },
    });
    assert.equal(sent.status, 201, JSON.stringify(sent.payload));

    const badMessage = await request(`/chat/${founder.id}/messages`, {
      method: 'POST', token: investor.token, userId: investor.id,
      body: { content: ' ', type: 'text' },
    });
    assert.equal(badMessage.status, 400);

    const clear = await request(`/chat/${founder.id}/clear-request`, {
      method: 'POST', token: investor.token, userId: investor.id,
    });
    assert.equal(clear.status, 200, JSON.stringify(clear.payload));
    const incoming = await request(`/chat/${investor.id}/messages`, { token: founder.token, userId: founder.id });
    assert.equal(incoming.payload.clearRequest.requestedBy, investor.id);
    assert.equal(incoming.payload.messages.length, 1);

    const erased = await request(`/chat/${investor.id}/clear-respond`, {
      method: 'POST', token: founder.token, userId: founder.id, body: { decision: 'ACCEPTED' },
    });
    assert.equal(erased.status, 200, JSON.stringify(erased.payload));
    const empty = await request(`/chat/${founder.id}/messages`, { token: investor.token, userId: investor.id });
    assert.equal(empty.payload.messages.length, 0);
  });

  await t.test('investment report actions enforce investor and founder roles and connection ownership', async () => {
    const founderStart = await request('/api/investments/report', {
      method: 'POST', token: founder.token, userId: founder.id, body: { connectionId },
    });
    assert.equal(founderStart.status, 403);

    const investorStart = await request('/api/investments/report', {
      method: 'POST', token: investor.token, userId: investor.id, body: { connectionId },
    });
    assert.equal(investorStart.status, 200, JSON.stringify(investorStart.payload));

    const investorConfirm = await request('/api/investments/confirm', {
      method: 'POST', token: investor.token, userId: investor.id,
      body: { connectionId, data: { round: 'Seed', year: '2026', amount: '250000' } },
    });
    assert.equal(investorConfirm.status, 200, JSON.stringify(investorConfirm.payload));
    assert.equal(investorConfirm.payload.status, 'PENDING_FOUNDER');

    const secondStageWhilePending = await request('/api/investments/confirm', {
      method: 'POST', token: investor.token, userId: investor.id,
      body: { connectionId, data: { round: 'Series A', year: '2026', amount: '1000000' } },
    });
    assert.equal(secondStageWhilePending.status, 409);

    const investorRespond = await request('/api/investments/respond', {
      method: 'POST', token: investor.token, userId: investor.id,
      body: { connectionId, investmentId: investorConfirm.payload.investmentId, decision: 'ACCEPTED' },
    });
    assert.equal(investorRespond.status, 403);

    const founderRespond = await request('/api/investments/respond', {
      method: 'POST', token: founder.token, userId: founder.id,
      body: { connectionId, investmentId: investorConfirm.payload.investmentId, decision: 'ACCEPTED' },
    });
    assert.equal(founderRespond.status, 200, JSON.stringify(founderRespond.payload));
    assert.equal(founderRespond.payload.status, 'ACCEPTED');

    const investorSecondStage = await request('/api/investments/confirm', {
      method: 'POST', token: investor.token, userId: investor.id,
      body: { connectionId, data: { round: 'Series A', year: '2026', amount: '1000000' } },
    });
    assert.equal(investorSecondStage.status, 200, JSON.stringify(investorSecondStage.payload));
    const founderSecondStageRespond = await request('/api/investments/respond', {
      method: 'POST', token: founder.token, userId: founder.id,
      body: { connectionId, investmentId: investorSecondStage.payload.investmentId, decision: 'ACCEPTED' },
    });
    assert.equal(founderSecondStageRespond.status, 200, JSON.stringify(founderSecondStageRespond.payload));
    const investmentStatus = await request(`/api/investments/status/${encodeURIComponent(connectionId)}`, {
      token: investor.token, userId: investor.id,
    });
    assert.equal(investmentStatus.status, 200, JSON.stringify(investmentStatus.payload));
    assert.equal(investmentStatus.payload.reports.filter(report => report.status === 'ACCEPTED').length, 2);

    const foreignReport = await request('/api/investments/report', {
      method: 'POST', token: unrelatedInvestor.token, userId: unrelatedInvestor.id, body: { connectionId },
    });
    assert.equal(foreignReport.status, 403);
  });

  await t.test('saved AI conversations remain private to their owner', async () => {
    const created = await request('/api/assistant-chats', {
      method: 'POST', token: investor.token, userId: investor.id, body: { title: 'CI business chat' },
    });
    assert.equal(created.status, 201, JSON.stringify(created.payload));
    const conversationId = created.payload.conversation.id;

    const saved = await request(`/api/assistant-chats/${conversationId}/turn`, {
      method: 'POST', token: investor.token, userId: investor.id,
      body: { userMessage: 'How do seed rounds work?', assistantMessage: 'They fund an early stage.' },
    });
    assert.equal(saved.status, 200, JSON.stringify(saved.payload));

    const ownHistory = await request(`/api/assistant-chats/${conversationId}`, { token: investor.token, userId: investor.id });
    assert.equal(ownHistory.status, 200);
    assert.equal(ownHistory.payload.messages.length, 2);

    const foreignHistory = await request(`/api/assistant-chats/${conversationId}`, {
      token: unrelatedInvestor.token, userId: unrelatedInvestor.id,
    });
    assert.equal(foreignHistory.status, 404);
  });
});

