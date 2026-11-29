// The list of saved commands every terminal can pick from. In GSettings it
// is an a(ss) of [name, command] pairs; here each entry is { name, command }.
// Picking a saved command copies it into the terminal, so editing the list
// never changes a terminal's command.

// Line breaks become spaces and the ends are trimmed. A name collapses all
// whitespace, since it is a one-line label; a command keeps its inner
// spacing, which can matter to the shell. A missing name falls back to the
// command. Returns null for an entry with no command.
export function normalizeEntry(name, command) {
  const cleanCommand = typeof command === 'string' ? command.replace(/[\r\n]+/g, ' ').trim() : '';
  if (cleanCommand === '') return null;
  const cleanName = typeof name === 'string' ? name.replace(/\s+/g, ' ').trim() : '';
  return { name: cleanName || cleanCommand, command: cleanCommand };
}

export function fromPairs(pairs) {
  if (!Array.isArray(pairs)) return [];
  return pairs
    .map(pair => (Array.isArray(pair) ? normalizeEntry(pair[0], pair[1]) : null))
    .filter(entry => entry !== null);
}

export function toPairs(entries) {
  return entries.map(({ name, command }) => [name, command]);
}

// Adds an entry at the end, or replaces the one at `index`. An entry with
// no command leaves the list as it is.
export function upsertEntry(entries, index, name, command) {
  const entry = normalizeEntry(name, command);
  if (entry === null) return entries;
  if (Number.isInteger(index) && index >= 0 && index < entries.length)
    return entries.map((old, i) => (i === index ? entry : old));
  return [...entries, entry];
}

export function removeEntry(entries, index) {
  return entries.filter((_entry, i) => i !== index);
}
