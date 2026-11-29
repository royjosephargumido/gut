// Release notes and CHANGELOG.md sections from the Conventional Commits since the previous release tag,
// grouped under Breaking Changes, Added, Changed, Fixed, and Internal.
//
//   node tools/changelog.mjs notes <version>    prints the GitHub release body for v<version>: the version's
//                                              CHANGELOG.md section when it has one, else the commits
//   node tools/changelog.mjs section <version>  writes the CHANGELOG.md section for <version>, unless one exists
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = 'https://github.com/royjosephargumido/gut';
const HEADING = /^## \[?(?<version>\d+\.\d+\.\d+)\]? - /u;
const LINK = /^\[\d+\.\d+\.\d+\]: /u;
const LINK_DEFINITION = /^\[[^\]]+\]: /u;
export const SUBJECT =
  /^(?<type>feat|fix|update|chore|docs|refactor|test|perf|ci|build|revert)(?<scope>\([a-z0-9._/-]+\))?(?<breaking>!)?: (?<text>.+)$/u;
export const BREAKING_FOOTER = /^BREAKING[ -]CHANGE: /mu;
const SQUASH_SUFFIX = / \(#(?<number>\d+)\)$/u;
const MERGE = /^Merge pull request #(?<number>\d+) /u;
const VERSION_PREFIX = /^v/u;
const TERMINAL_PERIOD = /\.$/u;
const LEADING_NEWLINE = /^\n/u;
const TRAILING_NEWLINES = /\n+$/u;
const SUBHEADING = /^### /gmu;

const BREAKING = '⚠️ Breaking Changes';
const ADDED = '✨ Added';
const CHANGED = '💅 Changed';
const FIXED = '🐛 Fixed';
const INTERNAL = '🔧 Internal';
const HEADING_BY_TYPE = {
  build: INTERNAL,
  chore: INTERNAL,
  ci: INTERNAL,
  docs: INTERNAL,
  feat: ADDED,
  fix: FIXED,
  perf: CHANGED,
  refactor: INTERNAL,
  revert: CHANGED,
  test: INTERNAL,
  update: CHANGED,
};

const classify = (subject, body) => {
  const match = SUBJECT.exec(subject);
  if (!match) return { heading: subject.startsWith('Revert ') ? CHANGED : INTERNAL, text: subject };
  const { type, breaking, text } = match.groups;
  return { heading: breaking === '!' || BREAKING_FOOTER.test(body) ? BREAKING : HEADING_BY_TYPE[type], text };
};

const toEntry = ({ body, pr, sha, subject }) => {
  const squash = SQUASH_SUFFIX.exec(subject);
  const number = pr ?? (squash ? Number(squash.groups.number) : undefined);
  const { heading, text } = classify(squash ? subject.slice(0, squash.index) : subject, body);
  const summary = text.replace(TERMINAL_PERIOD, '');
  const prefix = number ? `PR# ${number}: ` : '';
  const capitalised = summary.charAt(0).toUpperCase() + summary.slice(1);
  return { heading, line: `- ${prefix}${capitalised} ([${sha.slice(0, 8)}](${REPO}/commit/${sha})).` };
};

export const renderSection = (version, date, commits) => {
  const groups = new Map([BREAKING, ADDED, CHANGED, FIXED, INTERNAL].map(heading => [heading, []]));
  for (const commit of commits) {
    const { heading, line } = toEntry(commit);
    groups.get(heading).push(line);
  }
  const blocks = [...groups]
    .filter(([, lines]) => lines.length > 0)
    .map(([heading, lines]) => `### ${heading}\n\n${lines.join('\n')}\n`);
  return `## [${version}] - ${date}\n\n${blocks.join('\n')}`;
};

// `previous` is the tag the compare link starts from, such as v1.0.0.
export const renderNotes = (version, commits, previous) => {
  const body = renderSection(version, '', commits)
    .split('\n')
    .slice(2)
    .join('\n')
    .replace(TRAILING_NEWLINES, '')
    .replace(SUBHEADING, '## ');
  const compare = previous ? `\n\n**Full Changelog**: ${REPO}/compare/${previous}...v${version}` : '';
  return `${body}${compare}\n`;
};

// The release body from the version's CHANGELOG.md section, or null when there is none. Subheadings
// move up a level, as in renderNotes, and relative links point at the files as of the tag.
export const sectionNotes = (changelog, version, previous) => {
  const lines = changelog.split('\n');
  const start = lines.findIndex(line => HEADING.exec(line)?.groups.version === version);
  if (start === -1) return null;
  let end = start + 1;
  while (end < lines.length && !lines[end].startsWith('## ') && !LINK_DEFINITION.test(lines[end])) end += 1;
  const body = lines
    .slice(start + 1, end)
    .join('\n')
    .trim()
    .replace(SUBHEADING, '## ')
    .replace(/\]\((?!https?:|#|mailto:)(?<path>[^)]+)\)/gu, (_, path) => `](${REPO}/blob/v${version}/${path})`);
  const compare = previous ? `\n\n**Full Changelog**: ${REPO}/compare/${previous}...v${version}` : '';
  return `${body}${compare}\n`;
};

export const hasSection = (changelog, version) =>
  changelog.split('\n').some(line => HEADING.exec(line)?.groups.version === version);

// Adds the section above the newest version and its link above the newest link.
export const insertSection = (changelog, version, section) => {
  const lines = changelog.replace(TRAILING_NEWLINES, '').split('\n');
  const sectionLines = section.replace(TRAILING_NEWLINES, '').split('\n');

  const headingAt = lines.findIndex(line => HEADING.test(line));
  if (headingAt === -1) lines.push('', ...sectionLines);
  else lines.splice(headingAt, 0, ...sectionLines, '');

  const link = `[${version}]: ${REPO}/releases/tag/v${version}`;
  const linkAt = lines.findIndex(line => LINK.test(line));
  if (linkAt === -1) lines.push('', link);
  else lines.splice(linkAt, 0, link);
  return `${lines.join('\n')}\n`;
};

const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' });

const records = output =>
  output
    .split('\x1e')
    .map(record => record.replace(LEADING_NEWLINE, ''))
    .filter(Boolean)
    .map(record => record.split('\x1f'));

// A merge commit's pull request owns every commit it brought in; squash merges carry the number in their subject.
const mergedPullRequests = (cwd, range) => {
  const owners = new Map();
  const merges = git(cwd, 'log', '--merges', '--reverse', '--topo-order', '--format=%P%x1f%s%x1e', range);
  for (const [parents, subject] of records(merges)) {
    const number = MERGE.exec(subject)?.groups.number;
    const [base, head] = parents.split(' ');
    if (!(number && head)) continue;
    for (const sha of git(cwd, 'rev-list', `${base}..${head}`).split('\n').filter(Boolean))
      if (!owners.has(sha)) owners.set(sha, Number(number));
  }
  return owners;
};

// The newest release tag before `ref`, or '' when there is none.
export const previousTag = (cwd = process.cwd(), ref = 'HEAD') => {
  try {
    return execFileSync('git', ['describe', '--tags', '--abbrev=0', '--match', 'v[0-9]*', `${ref}^`], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return '';
  }
};

// The commits after `since`, oldest first, or every commit when `since` is empty.
export const readCommits = (cwd = process.cwd(), since = '') => {
  const range = since ? `${since}..HEAD` : 'HEAD';
  const owners = mergedPullRequests(cwd, range);
  const log = git(cwd, 'log', '--no-merges', '--reverse', '--topo-order', '--format=%H%x1f%s%x1f%b%x1e', range);
  return records(log).map(([sha, subject, body = '']) => ({ body, pr: owners.get(sha), sha, subject }));
};

const main = () => {
  const [command, arg] = process.argv.slice(2);
  const version = arg?.replace(VERSION_PREFIX, '');
  if (!(version && (command === 'notes' || command === 'section'))) {
    console.error('Usage: node tools/changelog.mjs <notes|section> <version>');
    process.exit(1);
  }
  const since = previousTag();
  const commits = readCommits(process.cwd(), since);
  const changelog = readFileSync('CHANGELOG.md', 'utf8');
  if (command === 'notes') {
    process.stdout.write(sectionNotes(changelog, version, since) ?? renderNotes(version, commits, since));
    return;
  }
  if (hasSection(changelog, version)) {
    console.log(`CHANGELOG.md already has a section for ${version}; keeping it.`);
    return;
  }
  const date = new Date().toISOString().slice(0, 10);
  writeFileSync('CHANGELOG.md', insertSection(changelog, version, renderSection(version, date, commits)));
  console.log(`Wrote the CHANGELOG.md section for ${version} from ${commits.length} commits.`);
};

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
