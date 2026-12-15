import assert from 'node:assert/strict';
import test from 'node:test';
import { startAlertFeedRequests } from '../frontend/src/alertsFeed.mjs';

const jsonResponse = (value, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => value,
});

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

test('starts all alert feeds together and resolves connection alerts before investment updates', async () => {
  const pending = new Map();
  const calls = [];
  const fetcher = (url, init) => {
    calls.push({ url, init });
    const request = deferred();
    pending.set(url, request);
    return request.promise;
  };
  const signal = new AbortController().signal;
  const feeds = startAlertFeedRequests('https://api.example.test', 'user-1', signal, fetcher);

  assert.deepEqual(calls.map(call => call.url), [
    'https://api.example.test/connections/notifications',
    'https://api.example.test/connections/requests/incoming',
    'https://api.example.test/api/investments/updates',
  ]);
  assert.ok(calls.every(call => call.init.headers['x-user-id'] === 'user-1'));
  assert.ok(calls.every(call => call.init.signal === signal));

  let investmentDone = false;
  feeds.investmentUpdatesPromise.then(() => { investmentDone = true; });
  pending.get('https://api.example.test/connections/notifications').resolve(jsonResponse([{ id: 'accepted-1' }]));
  pending.get('https://api.example.test/connections/requests/incoming').resolve(jsonResponse([{ id: 'request-1' }]));

  assert.deepEqual(await feeds.connectionNotificationsPromise, {
    accepted: [{ id: 'accepted-1' }],
    requests: [{ id: 'request-1' }],
  });
  assert.equal(investmentDone, false);

  pending.get('https://api.example.test/api/investments/updates').resolve(jsonResponse([]));
  assert.equal((await feeds.investmentUpdatesPromise).ok, true);
});

test('rejects malformed connection feeds with a clear error', async () => {
  const fetcher = async url => url.endsWith('/incoming')
    ? jsonResponse({ invalid: true })
    : jsonResponse([]);
  const feeds = startAlertFeedRequests('https://api.example.test', 'user-2', new AbortController().signal, fetcher);
  await assert.rejects(feeds.connectionNotificationsPromise, /Connection request feed was invalid/);
  await feeds.investmentUpdatesPromise;
});
