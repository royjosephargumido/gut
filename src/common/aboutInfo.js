// Formats the About window's version line from metadata.json and the
// optional build-info.json written by tools/install.sh.

export function formatVersion(versionName, buildInfo) {
  const commit = buildInfo?.commit;
  if (typeof commit === 'string' && commit !== '') return `${versionName} (${commit})`;
  return versionName;
}
