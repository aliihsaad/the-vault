const CONTROL_AND_FORMAT = /[\p{Cc}\p{Cf}]/gu;

/**
 * Saved text for use in a question: in quotes, on one line and shortened, so
 * it can't pass for part of the question.
 */
export function quote(text: string, longest = 80): string {
  const line = text.replace(/\s+/g, ' ').replace(CONTROL_AND_FORMAT, '').replaceAll('"', '\'').trim();
  if (!line) return '(no text)';
  const characters = [...line];
  return `"${characters.length > longest ? `${characters.slice(0, longest - 1).join('').trimEnd()}…` : line}"`;
}
