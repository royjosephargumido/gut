// Automatic releases. The release workflow runs this on every push to main:
//
//   node tools/release.mjs plan     prints release=<true|false> and version=<x.y.z> for $GITHUB_OUTPUT
//   node tools/release.mjs apply <version>
//                                   sets the version in metadata.json and package.json, and writes the
//                                   version's CHANGELOG.md section from the commits, unless one exists
//
// A release happens only when the commits since the latest tag hold a user-facing change: feat, fix,
// perf, update, a revert, or a breaking change. The version follows from those commits: a breaking
// change bumps the major, a feat the minor, and anything else the patch. The first release is 1.0.0.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BREAKING_FOOTER, hasSection, insertSection, readCommits, renderSection, SUBJECT } from './changelog.mjs';

const VERSION = /^(?<major>\d+)\.(?<minor>\d+)\.(?<patch>\d+)$/u;
export const FIRST_VERSION = '1.0.0';
export const RELEASE_COMMIT = /^chore: release v/u;
const USER_FACING_TYPES = new Set(['feat', 'fix', 'perf', 'update', 'revert']);

const parts = version => {
  const match = VERSION.exec(version);
  return match ? [match.groups.major, match.groups.minor, match.groups.patch].map(Number) : null;
};

const isBreaking = ({ subject, body = '' }) =>
  SUBJECT.exec(subject)?.groups.breaking === '!' || BREAKING_FOOTER.test(body);

const typeOf = subject => SUBJECT.exec(subject)?.groups.type;

const ownCommits = commits => commits.filter(({ subject }) => !RELEASE_COMMIT.test(subject));

export const isUserFacing = commits =>
  ownCommits(commits).some(
    commit =>
      isBreaking(commit) || USER_FACING_TYPES.has(typeOf(commit.subject)) || commit.subject.startsWith('Revert ')
  );

export const bumpLevel = commits => {
  let level = 'patch';
  for (const commit of ownCommits(commits)) {
    if (isBreaking(commit)) return 'major';
    if (typeOf(commit.subject) === 'feat') level = 'minor';
  }
  return level;
};

// `latest` is the newest release tag without its v, or '' before the first release.
export const nextVersion = (latest, commits) => {
  if (!latest) return FIRST_VERSION;
  const [major, minor, patch] = parts(latest);
  const level = bumpLevel(commits);
  if (level === 'major') return `${major + 1}.0.0`;
  if (level === 'minor') return `${major}.${minor + 1}.0`;
  return `${major}.${minor}.${patch + 1}`;
};

// Replaces the value of one top-level string key in JSON text, keeping the rest of the formatting.
export const setJsonString = (text, key, value) => {
  const pattern = new RegExp(`^(?<before>  "${key}": ")[^"]*(?<after>")`, 'mu');
  if (!pattern.test(text)) throw new Error(`no "${key}" string to update`);
  return text.replace(pattern, `$<before>${value}$<after>`);
};

// The newest release tag reachable from `ref`, or '' when there is none.
export const latestTag = (cwd = process.cwd(), ref = 'HEAD') => {
  try {
    return execFileSync('git', ['describe', '--tags', '--abbrev=0', '--match', 'v[0-9]*', ref], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return '';
  }
};

export const plan = (cwd = process.cwd()) => {
  const tag = latestTag(cwd);
  const commits = readCommits(cwd, tag);
  return { release: isUserFacing(commits), version: nextVersion(tag.replace(/^v/u, ''), commits), since: tag };
};

const apply = version => {
  if (!parts(version)) throw new Error(`${version} is not a version such as 1.0.1`);
  writeFileSync('metadata.json', setJsonString(readFileSync('metadata.json', 'utf8'), 'version-name', version));
  writeFileSync('package.json', setJsonString(readFileSync('package.json', 'utf8'), 'version', version));
  const changelog = readFileSync('CHANGELOG.md', 'utf8');
  if (hasSection(changelog, version)) {
    console.log(`gut: CHANGELOG.md already has a section for ${version}; kept it.`);
    return;
  }
  const commits = ownCommits(readCommits(process.cwd(), latestTag()));
  const date = new Date().toISOString().slice(0, 10);
  writeFileSync('CHANGELOG.md', insertSection(changelog, version, renderSection(version, date, commits)));
  console.log(`gut: wrote the CHANGELOG.md section for ${version} from ${commits.length} commits.`);
};

const main = () => {
  const [command, version] = process.argv.slice(2);
  if (command === 'plan') {
    const { release, version: next, since } = plan();
    console.log(`release=${release}\nversion=${next}`);
    console.error(
      `gut: ${release ? `release ${next}` : 'no user-facing change, no release'} (since ${since || 'the start'}).`
    );
    return;
  }
  if (command === 'apply' && version) {
    apply(version.replace(/^v/u, ''));
    return;
  }
  console.error('Usage: node tools/release.mjs plan | apply <version>');
  process.exit(1);
};

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
