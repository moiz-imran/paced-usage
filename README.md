# Paced Usage

Track remaining 5-hour and weekly quota for **Codex**, **Claude**, and **Antigravity** in one [Orca](https://orca.dev) right-sidebar panel. A vertical tick on each bar marks where your remaining quota would sit under an even burn rate across the window, so you see right away whether you are under or over pace.

![Paced Usage in Orca: pace bar examples beside the right-sidebar panel showing Codex, pooled Claude accounts, and Antigravity model groups](assets/cover.png)

## What you get

- **Even-pace markers.** Every 5-hour and weekly bar draws a vertical pace tick and shows how far under or over pace you are, along with the time until reset.
- **Pooled Claude capacity.** Reads your system sign-in and every managed Claude account from `orca account list` dynamically. When you have two or more Claude accounts, a pooled summary shows average remaining quota and how much capacity returns at the soonest reset.
- **Antigravity model groups.** Reads each model group from `agy usage --json` dynamically (falling back to `orca account list --json`), showing separate 5-hour and weekly bars per group.
- **Codex included.** Reads your default Codex sign-in from `~/.codex/auth.json` alongside Claude and Antigravity.
- **Configurable polling.** Choose `Manual only` or every `2`, `5`, `10`, `15`, or `30` minutes in **Settings → Plugins → Paced Usage**, or trigger an immediate refresh from the panel button or the `Paced Usage: show and refresh` command.

## Install

Requires Orca 1.4.248 or newer.

In Orca, open **Settings → Plugins**, search for **Paced Usage**, and install it. Or from a terminal:

```sh
orca plugin install moiz-imran/paced-usage
```

Orca shows what the plugin may access and asks you to approve it. The panel appears as **Paced Usage** in the right sidebar.

## What it is allowed to do

The plugin runs a Node worker on your machine (`trusted-worker`), which Orca marks as **Full access**. Here is everything it reads and contacts:

- **Claude.** Reads OAuth access tokens read-only from macOS Keychain (or `.credentials.json` in each account's config directory) without refreshing or rotating them, then calls `https://api.anthropic.com/api/oauth/usage`.
- **Codex.** Reads `~/.codex/auth.json` (or `$CODEX_HOME/auth.json`) and calls `https://chatgpt.com/backend-api/wham/usage`.
- **Antigravity.** Runs `agy usage --json` locally, falling back to `orca account list --json` if `agy` is unavailable.
- **Storage and settings.** Stores the latest usage snapshot and last-known-good fallback in its own storage (`storage:own`), and reads your chosen refresh interval from its own settings (`settings:own`).

It sends no telemetry or analytics and contacts only the provider usage endpoints above.

## Limits

- Tested on macOS. Claude Keychain lookup uses the macOS `security` CLI and falls back to `.credentials.json` on other platforms.
- Codex currently reads the default `~/.codex/auth.json` account rather than multiple managed Codex profiles.
- If a provider returns a transient error (such as HTTP 429), the panel keeps the last good numbers and marks the header as `stale`.

## Develop

```sh
orca plugin test .
orca plugin validate .
orca plugin dev load .
orca plugin dev reload
```

## License

[MIT](LICENSE).
