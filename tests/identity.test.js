const test = require('node:test');
const assert = require('node:assert/strict');
const { graphIdLookup, sameGraphId } = require('../backend/identity');

test('normalizes numeric graph IDs, including Neo4j float strings', () => {
  assert.deepEqual(graphIdLookup(' 17 '), {
    aliases: ['17', '17.0'],
    elementId: '17',
  });
  assert.equal(sameGraphId('17', '17.0'), true);
  assert.equal(sameGraphId('-0', '0'), true);
});

test('does not treat frontend directory IDs as graph IDs', () => {
  assert.deepEqual(graphIdLookup('Investor-3'), { aliases: [], elementId: '' });
  assert.equal(sameGraphId('investor-3', 'neo4j:investor-3'), false);
});

test('resolves Neo4j-prefixed IDs and keeps distinct IDs separate', () => {
  assert.deepEqual(graphIdLookup('neo4j:abc-123'), { aliases: [], elementId: 'abc-123' });
  assert.equal(sameGraphId('neo4j:abc-123', 'abc-123'), true);
  assert.equal(sameGraphId('12', '13'), false);
});

test('does not add aliases for unsafe integers', () => {
  const lookup = graphIdLookup('9007199254740992');
  assert.deepEqual(lookup.aliases, ['9007199254740992']);
});
