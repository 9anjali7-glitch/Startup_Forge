const MAX_MESSAGE_LENGTH = 2_500_000;
const MAX_TEXT_LENGTH = 4_000;
const MAX_FILE_NAME_LENGTH = 255;
const MESSAGE_TYPES = new Set(['text', 'image', 'file']);

function normalizeMessagePayload(body) {
  const content = typeof body?.content === 'string' ? body.content : '';
  const type = String(body?.type || 'text');
  const fileName = typeof body?.fileName === 'string'
    ? body.fileName.trim().slice(0, MAX_FILE_NAME_LENGTH)
    : null;

  let error = null;
  if (!content.trim() || content.length > MAX_MESSAGE_LENGTH || !MESSAGE_TYPES.has(type)) {
    error = 'Message is empty, too large, or has an unsupported type.';
  } else if (type === 'text' && content.length > MAX_TEXT_LENGTH) {
    error = 'Text messages can contain up to 4,000 characters.';
  }

  return { content, type, fileName, error };
}

module.exports = {
  MAX_MESSAGE_LENGTH,
  MAX_TEXT_LENGTH,
  MAX_FILE_NAME_LENGTH,
  normalizeMessagePayload,
};
