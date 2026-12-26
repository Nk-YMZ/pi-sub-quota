# Changelog

All notable changes to this project are documented in this file. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project follows
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Fixed

- No more "This extension ctx is stale after session replacement or reload"
  error on `/new` and `/resume` when pi-subagents is loaded before this
  extension: its `session_start` runs first and emits
  `subagent:jobs-changed` on the shared event bus, which reached this
  extension's refresh before its own `session_start` had supplied the new
  context. `session_shutdown` now forgets the context, so the refresh
  finds none instead of a dead one.

## [0.2.6] - 2026-12-26

### Fixed

- V3 plans report their 5h and 7d windows as `CREDIT_LIMIT` entries; both
  `CREDIT_LIMIT` and legacy `TOKENS_LIMIT` entries now map to token windows,
  so these plans show their quota instead of falling back to the built-in
  footer.

### Removed

- Kimi's weekly (7d) window: Kimi removed the weekly quota limit from its
  coding plans, so the weekly pool and the legacy weekly request count read
  zero and only produced a permanent `7d 0%`. The rolling 5h window and the
  30d monthly pool (on plans that report one) remain; the membership tier
  now comes from the account endpoint alone.

## [0.2.5] - 2026-12-05

### Added

- Quota refreshes while pi-subflow workflow runs burn the same account:
  every billed `pi-subflow:usage` event drives the gated refresh, while a
  replayed or cached ask — billed where it first ran — does not.

## [0.2.4] - 2026-11-04

### Fixed

- The spend of a turn that ends inside the five-minute TTL window is no
  longer stranded: when the activity refresh is skipped as redundant (fresh
  cache, or the machine-wide one-minute request floor), one wake-up is
  armed for the moment that gate opens, so a session that goes idle right
  after a big turn still reaches its numbers. A session with no pending
  activity arms nothing — no polling.

## [0.2.3] - 2026-11-04

### Added

- The `/quota` panel appends a relative countdown to each reset time
  (`reset 13:47 (3h17m)`), so the remaining time reads without calendar
  math.

## [0.2.2] - 2026-11-04

### Fixed

- An API key stored as an environment template (`$VAR`) or a shell command
  (`!cmd`) — a form pi resolves for its own calls — is no longer sent as a
  Bearer token: the provider is skipped with an explanatory note on the
  `/quota` panel instead of a guaranteed 401 on every refresh cycle.
- `/quota` completions match case-insensitively and split on words, so
  `Mode L` completes like `mode l` and `modex` no longer reads as `mode x`.
- A timed-out quota fetch reports `request timed out after 8s` on the panel
  instead of fetch's opaque `This operation was aborted`.

## [0.2.1] - 2026-11-04

### Added

- OpenCode Go usage windows (rolling 5h / weekly / monthly) for the
  `opencode-go` provider.

## [0.2.0] - 2026-11-04

### Added

- Moonshot, MiniMax, Anthropic, Codex, and OpenRouter quota providers.

## [0.1.4] - 2026-10-30

### Added

- Quota refresh while pi-subagents children run, driven by child progress.

## [0.1.3] - 2026-10-30

### Added

- Mid-run refreshes on completed assistant turns.

### Fixed

- Serialized refreshes, one in-cycle retry for transient failures, and fetch
  failures explained on the `/quota` panel instead of interrupting.

## [0.1.2] - 2026-10-22

### Added

- On-demand fetching with a machine-wide rate limit and an instant cached
  `/quota` panel.

## [0.1.1] - 2026-10-22

### Added

- Kimi membership tier from the account endpoint and the booster wallet
  balance.

## [0.1.0] - 2026-10-22

### Added

- Initial release: ZAI/GLM, Kimi, and DeepSeek quota in the pi footer with
  line, inline, and off display modes.
