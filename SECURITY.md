# Security Policy

## Supported Versions

Only the latest version on `main` receives security fixes.

## Reporting a Vulnerability

Report a security issue by opening a [private security advisory](https://github.com/royjosephargumido/gut/security/advisories/new) on GitHub, or by emailing [royjosephargumido@gmail.com](mailto:royjosephargumido@gmail.com). Never open a public GitHub issue for it.

Include:

- A description of the vulnerability and its impact.
- Steps to reproduce, or a proof of concept.
- Any fix you suggest.

You get an acknowledgment within 48 hours, and a critical fix aims to ship within 14 days.

Out of scope: anything that needs code already running as your user, since that code can drive your terminals directly, and bugs in GNOME Shell, GTK, or VTE themselves, which belong upstream.

## Privacy

gut never collects, sends, or shares any data. It has no telemetry, analytics, crash reporting, accounts, or update checks, and it makes no network connections of its own.

- Everything gut stores stays on your computer: the session file and gut's settings.
- The only time gut reaches the network is when you open a link yourself, with Ctrl+click in a terminal or the `Website` link in the About window. Your browser handles that request, not gut.
- Programs you run inside a terminal are not gut. What they send is up to them.

## Security Posture

- **Session file:** `~/.local/state/gut/session.json` sits in a `0700` folder and is written owner-only. It holds folders, terminal names, and play commands.
- **Saved commands:** the saved commands list is stored in plain text in GSettings, and play commands in the session file. Never put a password or token in a command.
- **Play:** play types the command into the terminal, exactly as if you typed it. It never runs a command outside the shell.
- **Links:** a link opens only on Ctrl+click, through GTK's `UriLauncher` and the desktop portal. gut never opens a link on its own.
- **D-Bus:** the app's session bus interface offers only `Show`, `Hide`, and `Quit`. It takes no arguments and runs no commands.
