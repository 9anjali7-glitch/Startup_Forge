const test = require('node:test');
const assert = require('node:assert/strict');
const {
  MAX_MESSAGE_LENGTH,
  MAX_TEXT_LENGTH,
  normalizeMessagePayload,
} = require('../backend/messageValidation');

test('accepts ordinary text messages and defaults the type', () => {
  assert.deepEqual(normalizeMessagePayload({ content: ' Hello ' }), {
    content: ' Hello ',
    type: 'text',
    fileName: null,
    error: null,
  });
});

test('accepts bounded image and file payloads and normalizes file names', () => {
  const image = normalizeMessagePayload({ content: 'data:image/png;base64,abc', type: 'image' });
  assert.equal(image.error, null);
  const file = normalizeMessagePayload({ content: 'data:application/pdf;base64,abc', type: 'file', fileName: '  plan.pdf  ' });
  assert.equal(file.fileName, 'plan.pdf');
  assert.equal(file.error, null);
});

test('rejects blank, unsupported, oversized, and overlong text messages', () => {
  assert.notEqual(normalizeMessagePayload({ content: '   ' }).error, null);
  assert.notEqual(normalizeMessagePayload({ content: 'x', type: 'script' }).error, null);
  assert.match(normalizeMessagePayload({ content: 'x'.repeat(MAX_TEXT_LENGTH + 1) }).error, /4,000/);
  assert.match(normalizeMessagePayload({ content: 'x'.repeat(MAX_MESSAGE_LENGTH + 1), type: 'file' }).error, /too large/);
});

test('limits the optional attachment name', () => {
  const result = normalizeMessagePayload({ content: 'data:application/pdf;base64,abc', type: 'file', fileName: 'f'.repeat(400) });
  assert.equal(result.fileName.length, 255);
});
