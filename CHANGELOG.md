# Changelog

## 1.1.0 — release candidate (unreleased)

### Added

- Auto Close Tabs: closes a file tab after Chrome confirms its download came from that exact page.
- Popup switch for Auto Close Tabs and a close delay of 1, 2, 3 or 5 seconds (default 2).
- Closing countdown and cancellation messages in the popup.

### Changed

- Auto Download now starts on. A saved on or off choice is kept. Anyone who never used the v1.0.0 button has no saved choice, so automation turns on when they update.
- A visible CAPTCHA, challenge or modal now stops automatic clicking on that page.
- A manual click on the page before the automatic click now cancels it.

### Packaging

- ZIP entries use forward slashes so macOS and Linux tools recreate the folders.
- Packaging fails if a file Chrome needs is missing from the ZIP.

### Known limitations

- Auto Close Tabs needs a full file-page referrer. Tabs stay open when Chrome omits it, as it did in local tests of downloads served from another origin. Earlier live FuckingFast downloads also lacked referrers. Closing tabs on the real site is **NOT TESTED**.

## 1.0.0 — 2026-10-30

### Features

- Strict FuckingFast URL and verified htmx download-control detection.
- Optional one-click automation per eligible document, OFF by default.
- Independent per-tab attempts without a global busy/FIFO confirmation scheduler.
- Chrome download-event monitoring, bounded unconfirmed states, and manual fallback.
- Compact popup with persistent Enable/Disable, accurate page/activity states, accessible controls, and manifest-derived version text.
- Transparent Circle Arrow icons at 16, 32, 48, 128, and 512 pixels.

### Reliability and release preparation

- Restored important detection, observer, automation, and metadata regressions removed during earlier test-runner simplification.
- Explicit registered/executed/passed/failed/skipped test accounting.
- Security and privacy review with documented local/session data handling.
- Runtime-only ZIP packaging with manifest.json at the archive root and extracted-package validation.
- Prepared installation instructions and GitHub release notes.

### Verification

- Automated release-candidate result: 82 registered, 82 executed, 82 passed, 0 failed, 0 skipped.
- User reports successful Chrome UI testing and 6–7 independently opened automatic file downloads.
- Newly extracted ZIP load through Chrome's actual UI: **NOT TESTED**.
- Download correlation remains conservative and is not guaranteed for every download.

## 0.1.0 — development scaffold

- Added the Manifest V3 scaffold, service worker, popup, and content script.
- Established project conventions, mock fixtures, host adapter architecture, and development documentation.
- Continued development under 0.1.0 through the automation and popup phases before the proposed 1.0.0 candidate.
