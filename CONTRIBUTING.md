# Contributing

Everyone taking part in gut follows the [Code of Conduct](CODE_OF_CONDUCT.md).

## Getting started

1. Use Ubuntu 26.04 with GNOME Shell 50, in a Wayland session.
2. Install VTE for GTK4: `sudo apt install gir1.2-vte-3.91`.
3. Install Bun to run the scripts, and Node.js, which runs the unit tests. `package.json` pins the Bun version in `packageManager`, and `.nvmrc` pins the Node.js version that CI uses.
4. Clone the repository, and run `bun install`. It installs Biome and turns on the pre-push hook.
5. Run the app in a normal window:

   ```bash
   glib-compile-schemas schemas && gjs -m src/app/main.js --standalone
   ```

The standalone app uses its own application ID and session file, so it never touches your installed drop-down.

## Project layout

```
gut/
├── .github/
│   └── workflows/
│       ├── ci.yml            # checks every PR and every push to main
│       ├── zizmor.yml        # audits the workflows on PRs that change .github/
│       └── release.yml       # releases automatically when main gets a user-facing change
├── .githooks/
│   └── pre-push              # unit tests, check, and lint before every push
├── assets/
│   └── demo.gif              # the README demo, made by tools/demo.sh
├── biome.json                # lint, format, and import order rules
├── bunfig.toml               # Bun settings: no telemetry, a 7-day minimum package age
├── .editorconfig             # editor settings matching the Biome formatter
├── .nvmrc                    # the Node.js version CI and the release use
├── extension.js              # GNOME Shell extension entry point
├── prefs.js                  # Preferences entry point
├── metadata.json             # extension metadata
├── data/
│   └── icons/                # logo and gut's own symbolic icons
├── schemas/                  # GSettings schema
├── src/
│   ├── shell/                # extension: F11, drop-down window, top bar icon
│   ├── app/                  # terminal app (GTK4 + VTE) the extension launches
│   ├── prefs/                # Preferences window
│   ├── about/                # About window
│   └── common/               # pure logic with no GTK imports, shared by the above
├── tests/
│   ├── unit/                 # Node tests for src/common/ and the docs
│   ├── smoke/                # gjs tests in a headless nested GNOME Shell
│   │   ├── app/
│   │   └── extension/
│   └── manual-checklist.md   # checks that need a person at a real desktop
└── tools/                    # install, pack, changelog, demo, and syntax check scripts
```

## Branching

Branch from `main` using one of these prefixes:

| Prefix | When to use |
|--------|-------------|
| `feat/` | New feature. |
| `fix/` | Bug fix. |
| `chore/` | Build, tooling, dependency updates. |
| `docs/` | Documentation only. |

Example: `feat/saved-commands`.

- Open a PR from your branch into `main`. Nothing is pushed to `main` directly.
- Squash-merge the PR, so `main` keeps one commit per change, then delete the branch.
- The PR title becomes that commit's subject, so it follows the commit message rules below. It decides whether the merge releases, and which version. CI fails a title in any other form.

## Commit messages

Follow [Conventional Commits](https://www.conventionalcommits.org/):

```
<type>(<scope>): <short summary>

[optional body]
```

The type decides where the commit lands in the release notes:

| Type | Release notes heading |
|------|-----------------------|
| `type!:` or a `BREAKING CHANGE:` footer | ⚠️ Breaking Changes. |
| `feat` | ✨ Added. |
| `update`, `perf`, a revert | 💅 Changed. |
| `fix` | 🐛 Fixed. |
| `chore`, `docs`, `refactor`, `test`, `ci`, `build` | 🔧 Internal. |

A subject in any other form lands under Internal as written. A squash merge's `(#N)` suffix, or the PR a merge commit brought in, adds a `PR# N:` prefix.

- Each commit covers exactly one logical change.
- The subject and body are complete sentences.
- Body bullets use `- `.

## Pre-PR checklist

Run every check before you open a PR:

```bash
bun run prepush
```

It runs these in order and stops at the first failure:

```bash
bun run test    # unit tests, including the README rules
bun run check   # syntax check of every JS file, strict schema validation
bun run lint    # Biome: lint rules, formatting, and import order
bun run smoke   # app and extension tests in a headless nested GNOME Shell
```

- Run `bun run format` to apply the formatting and import order that `bun run lint` checks. Your editor's Biome extension can do it on save.
- The pre-push hook runs the unit tests, the check, and lint on every `git push`. Skip it once with `git push --no-verify`.
- The [CI workflow](.github/workflows/ci.yml) runs the same three checks and a test build of the release zip on every PR and every push to `main`, and checks the PR title. The smoke suite needs a nested GNOME Shell, so it runs only locally.

- A smoke test file fails when gjs exits non-zero, or when its stderr shows a critical, a JS error, an unhandled promise rejection, or a widget finalized with children.
- Run one area with `GUT_SMOKE_ONLY`, which matches part of a test file's path: `GUT_SMOKE_ONLY=column bun run smoke`.
- Keep the smoke run's temporary directory for its logs with `GUT_SMOKE_KEEP=1`.
- For a change you can see or click, go through the matching items in [tests/manual-checklist.md](tests/manual-checklist.md), and add items for new behavior.

## Trying a change in the real shell

```bash
tools/install.sh

gdbus call --session --dest io.github.royjosephargumido.Gut --object-path /io/github/royjosephargumido/Gut --method io.github.royjosephargumido.Gut.Quit
```

- The `Quit` call ends every shell running in gut. Press F11 to start the new version.
- A change to `extension.js` or `src/shell/` needs a log out and back in, since GNOME Shell loads the extension only at login.
- Watch the logs with `journalctl --user -f -o cat | grep 'gut:'`.

## Where code goes

- Put logic that needs no GTK in `src/common/`, and cover it with a Node test in `tests/unit/`.
- Cover widget behavior with a smoke test in `tests/smoke/app/` or `tests/smoke/extension/`.
- A new setting needs its key in `schemas/org.gnome.shell.extensions.gut.gschema.xml` and in the `EXPECTED` table of `tests/unit/schema.test.js`.
- A new shortcut needs its entry in `src/common/shortcuts.js`, its `shortcut-*` key in the schema, and a row in the README's shortcut table. Unit tests check that all three match.

## Releasing

Releases are automatic. Every push to `main` runs the [Release workflow](.github/workflows/release.yml), which plans the release from the commits since the latest tag:

| Commits since the latest tag | Result |
|------------------------------|--------|
| A breaking change: `type!:` or a `BREAKING CHANGE:` footer. | A major release, such as `2.0.0`. |
| A `feat`. | A minor release, such as `1.1.0`. |
| A `fix`, `perf`, `update`, or revert. | A patch release, such as `1.0.1`. |
| Only `docs`, `chore`, `ci`, `test`, `refactor`, or `build`. | No release. |

When it releases, the workflow:

- Sets the version in `metadata.json` and `package.json`.
- Writes the version's `CHANGELOG.md` section from the commits, grouped under ⚠️ Breaking Changes, ✨ Added, 💅 Changed, 🐛 Fixed, and 🔧 Internal, each with its PR number and commit link. A section you already wrote for that version is kept, so to curate the notes, add the section in the last PR before the merge.
- Runs `bun run test`, `bun run check`, and `bun run lint`, and builds `gut-<version>.shell-extension.zip` with `tools/pack.sh`.
- Commits the version and changelog to `main` as `chore: release v<version>.` through the GraphQL API, so the commit shows as Verified, and tags it `v<version>`.
- Creates the GitHub release `v<version>`, marked latest, with the zip attached and the `CHANGELOG.md` section as its notes, plus a Full Changelog compare link.

`main`'s ruleset must list GitHub Actions as a bypass actor, since the release commit goes to `main` without a pull request.

Preview a release locally:

```bash
node tools/release.mjs plan                 # whether the next push releases, and which version
node tools/changelog.mjs notes <version>    # the notes it would publish
```

`tools/pack.sh` holds the same files `gnome-extensions pack` would, and fails when the zip breaks an extensions.gnome.org review rule, so the same zip can be uploaded there. The zip carries no `gschemas.compiled`: both `gnome-extensions install` and an extensions.gnome.org install compile the schema.

## A new GNOME Shell version

`metadata.json` lists the GNOME Shell versions gut runs on, and GNOME Shell disables gut on any version missing from that list. When a new GNOME Shell release ships:

1. Branch from `main`, such as `fix/gnome-shell-51`.
2. Add the new major version to `shell-version` in `metadata.json`, as a string: `["50", "51"]`. Drop a version only when gut stops supporting it.
3. On the new GNOME Shell, run `bun run prepush`, then the manual checklist.
4. Update the GNOME Shell version under Requirements in the README.
5. Open the PR with a `fix:` title, such as `fix: support GNOME Shell 51.`, so the merge releases a patch.

## Pull requests

- Keep PRs focused on one concern.
- Add or update tests for any behavior change.
- Update the README and the manual checklist when behavior you can see changes. When the look changes, regenerate the demo GIF with `tools/demo.sh`, which records the real window in a headless GNOME Shell.
- Reference the relevant issue, if any, in the PR description.
- Title the PR as a commit subject, such as `fix(links): keep focus after a drop.`, since the squash merge turns it into the commit on `main`.
- All checks in the pre-PR checklist must pass, and the CI workflow must be green.

## Repository settings

The workflows depend on these GitHub settings:

| Settings page | Setting |
|---------------|---------|
| General | Visibility: Public, so anyone can download releases. |
| General, Pull Requests | Allow squash merging, with the default commit message set to Pull request title. |
| Advanced Security | Private vulnerability reporting, Dependabot alerts, and Dependabot security updates: on. |
| Rules, Rulesets | `main`: require a pull request, and the status checks `Tests, check, lint, pack` and `Pull request title`. |
| Rules, Rulesets | `main` bypass list: GitHub Actions, for the release commit. |

Without the Pull request title default, GitHub uses a single-commit PR's own commit message instead, and the title check no longer guards the release.

## License

By contributing, you agree that your contributions are licensed under the [GNU General Public License v3.0 or later](LICENSE).
