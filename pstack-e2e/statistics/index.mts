export function analyzeText(input: unknown) {
  if (typeof input !== 'string') {
    throw new TypeError('Expected input to be a string');
  }

  const statistics = {
    characters: 0,
    lines: input.length === 0 ? 0 : 1,
    asciiLetters: 0,
    digits: 0,
    whitespace: 0,
  };

  for (const character of input) {
    statistics.characters += 1;
    // LF is counted once for both LF and CRLF line endings.
    if (character === '\n') statistics.lines += 1;
    if (/[A-Za-z]/.test(character)) statistics.asciiLetters += 1;
    if (/[0-9]/.test(character)) statistics.digits += 1;
    if (/\s/.test(character)) statistics.whitespace += 1;
  }

  return statistics;
}
