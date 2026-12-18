export function normalizeText(input) {
  if (typeof input !== 'string') {
    throw new TypeError('normalizeText expects a string');
  }

  return input.trim().replace(/\s+/gu, ' ');
}
