# Phase 3 MVP design and remaining verification

The MVP implements one guarded automatic click per verified page when enabled. Each tab/document has independent attempt state. A pending confirmation in one tab does not block another. It does not synthesize a second click, retry a failed page, or interact with ad tabs.

## Before extending the MVP

- Complete a real automatic-click smoke test and inspect at least two more sanitized file pages, including the site's ad and countdown states.
- Manually observe what the first and second legitimate control activations do, including tab openings, htmx requests, DOM changes, and whether a browser download starts.
- Check current Chrome extension and user-activation rules before choosing an interaction method. A scripted sequence of two synthetic clicks must not be assumed equivalent to two real user clicks.

## MVP flow and future checks

1. Respect saved settings. From v1.1.0 development onward, absent Auto Download and Auto Close Tabs preferences default to ON with a 2 second close delay.
2. Require the strict Phase 2 detector to return exactly one visible candidate for the current file ID. Revalidate immediately before any future activation.
3. Use a finite state machine with a bounded wait for a meaningful site change after an allowed interaction. Treat a new ad tab or popup as a stop condition, never as a target to close or interact with.
4. Stop on ambiguity, CAPTCHA, access-control prompts, unexpected navigation, errors, or any step that requires a real user gesture.
5. Prevent repeat requests and duplicate downloads with per-file and per-tab state. Reconcile that state with actual `chrome.downloads` events in Phase 4 before claiming success.

The current implementation uses a worker claim before clicking and prefers an exact supported-page referrer within a short window. Live Chrome events lacked referrers, so a missing-referrer fallback uses the page's verified title and download filename when available. Missing or ambiguous correlation stays unconfirmed and offers manual fallback; the filename path needs further live verification.

## Auto Close Tabs in v1.1.0 development

Filename fallback can update status only. Closing requires an exact supported file referrer, a reported click, a unique download ID, and agreement with any expected filename. The worker checks for bytes received or completion and a safe browser verdict. It asks the original document to revalidate the page, then checks the window. A visible challenge, manual click, navigation, missing API, uncertain metadata or unsafe state vetoes the close.

The worker stores the deadline in session storage. A short timer handles normal operation and a Chrome alarm provides delayed cleanup. Recovery consumes pending closes once and skips operations over five seconds late. Changes to the delay affect future confirmations. Switching either feature off cancels pending operations. Chrome exposes separate validation and tab removal calls, so a browser change between them remains possible.

Round 02 should test the real host and document what referrers and filenames Chrome supplies, without recording private values. Test reloads, manual clicks, pinned and last tabs, simultaneous closes, and a suspended worker. Confirm the browser continues downloading after a tab closes. The defaults described in the archived v1.0.0 release notes apply to that version only.
