// URL detection for terminal output. LINK_PATTERN uses only syntax that
// PCRE2 (VTE's matcher) and JavaScript read the same way, so the unit
// tests exercise the exact pattern the terminal runs.

// A link starts with a scheme or "www." and runs over URL characters, but
// never ends on punctuation that usually closes a sentence or a bracket:
// "see http://localhost:3000/." matches without the final period.
export const LINK_PATTERN =
  '(?:(?:https?|ftp|file)://|mailto:|www\\.)' +
  "[A-Za-z0-9\\-._~:/?#\\[\\]@!$&'()*+,;=%]*" +
  '[A-Za-z0-9\\-_~/#@$&*+=%]';

// PCRE2_CASELESS | PCRE2_MULTILINE. VTE requires MULTILINE on match regexes.
export const LINK_PCRE2_FLAGS = 0x00000008 | 0x00000400;

// Turns matched text into a URI a launcher can open.
export function linkToUri(text) {
  if (typeof text !== 'string' || text === '') return null;
  return /^www\./i.test(text) ? `http://${text}` : text;
}
