# Changelog

## 1.1.0 - 2026-12-22
### Added
- Sign-in with first-run administrator setup, sign out, and a command to add users.
- Evaluation screen: run 40 built-in questions or upload a JSON/CSV set, with citation accuracy, refusal rates, retry and CSV export.
- Server-side usage, latency and token logs.
- Model Settings screen (endpoint, model, refusal threshold).
- Automated tests, Docker support.
### Changed
- Service failures are flagged as errors, so they are not counted as refusals.
- Requires Python 3.12 or newer.
### Security
- Removed the API key that was in `.env.example`.

## 1.0.0
- Document library, hybrid search, cited answers with verification, research threads, pins, printable notes.
