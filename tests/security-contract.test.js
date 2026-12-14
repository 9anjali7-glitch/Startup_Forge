const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = relative => fs.readFileSync(path.join(__dirname, '..', relative), 'utf8');

test('real account APIs are mounted behind session authentication', () => {
  const server = read('backend/server.js');
  assert.match(server, /app\.use\(\['\/chat', '\/inbox', '\/connections', '\/api\/investments'\], requireAuthenticatedSessions\)/);
  assert.match(server, /req\.auth = \{ id: String\(account\.user_id\)/);
});

test('account chat requires both registered accounts and a graph connection', () => {
  const chat = read('backend/chat.routes.js');
  assert.match(chat, /FROM auth_accounts WHERE user_id = ANY\(\$1::text\[\]\)/);
  assert.match(chat, /accounts\.rows\.length !== 2/);
  assert.match(chat, /CONNECTED_TO/);
  assert.match(chat, /req\.auth\?\.role/);
});

test('saved AI conversations are scoped to their owner', () => {
  const chats = read('backend/assistantChats.routes.js');
  assert.match(chats, /WHERE id = \$1 AND user_id = \$2/);
  assert.match(chats, /WHERE c\.user_id = \$1/);
});

test('investment handlers enforce founder and investor responsibilities', () => {
  const investments = read('backend/investments.routes.js');
  assert.match(investments, /req\.auth\?\.role !== 'investor'/);
  assert.match(investments, /req\.auth\?\.role !== 'founder'/);
});
