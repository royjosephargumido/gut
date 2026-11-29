import { readFileSync } from 'node:fs';

const SCHEMA_URL = new URL('../../../schemas/org.gnome.shell.extensions.gut.gschema.xml', import.meta.url);

// Returns { xml, keys } where keys maps key name to
// { type, def, range: [min, max] | null, choices: string[] }. `def` is the raw
// (XML-escaped) GVariant text of <default>.
export function readSchemaKeys() {
  const xml = readFileSync(SCHEMA_URL, 'utf8');
  const keys = new Map();
  for (const m of xml.matchAll(/<key name="([^"]+)" type="([^"]+)">([\s\S]*?)<\/key>/g)) {
    const body = m[3];
    const range = /<range min="(-?\d+)" max="(-?\d+)"\s*\/>/.exec(body);
    keys.set(m[1], {
      type: m[2],
      def: /<default>([\s\S]*?)<\/default>/.exec(body)?.[1].trim(),
      range: range ? [Number(range[1]), Number(range[2])] : null,
      choices: [...body.matchAll(/<choice value="([^"]+)"\s*\/>/g)].map(c => c[1]),
    });
  }
  return { xml, keys };
}
