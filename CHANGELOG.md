# Changelog

All notable user-facing improvements to **Signalbox** are documented in this file.
This project adheres to [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and [Semantic Versioning](https://semver.org/).

---

## [Unreleased]

---

## [1.12.0] - 2026-12-16

### Added
- **AI agent guide for personal priority rules:** New `docs/PRIORITY_RULES_AGENT_GUIDE.md` walks an AI coding agent through setting up your personal Signalbox priority rules, with README and agent-instruction links so asks like "set up my priority rules" land on the guide.
- **Today briefing cards in multiple columns:** The Today briefing now lays its summary groups out in responsive columns on wide screens, with bordered card styling and accent colors for needs-response and unclear asks.

### Changed
- **Full follow-up context in AI summaries:** Summarizing an anchored notification now includes every reply posted after the linked comment — no 3-comment cap — labeled as follow-up replies and bounded by the 12,000-character source limit, so answers that arrived after your alert show up in the summary. Thread fallbacks likewise keep all comments that fit instead of only the last three. Cached summaries refresh automatically (summary format version 11).
- **UI polish:** Accented Today/Priority/Inbox sidebar icons, a slide-out animation for swept rows (respecting reduced-motion), an `@user · role` organizational-signal badge, attention-styled "unclear" summary badge, and removed the "Experimental" pill from Today.

### Fixed
- **No more silently skipped rows when summarizing a view:** Rows are only marked checked once their summary actually finishes, clicking **Summarize** while a row is still checking its cached summary now summarizes it instead of skipping it, rate-limit (429) cooldowns automatically resume the queue when they expire, and a single item's GitHub 401/403 (private or SSO repository) no longer halts summarization for the rest of the queue.

---

## [1.11.0] - 2026-12-09

### Added
- **Persistent per-view scan caching and Priority delta checks:** Inbox scans now persist in `chrome.storage.local` across browser restarts (full local day for **Today**, 3 hours for **Subscriptions**, and 6 hours for **Priority**). **Priority** also runs background Page-1 delta checks every 15 minutes and surfaces a non-jumping **`N update(s) · Apply`** chip so rows stay put while you read.
- **Redesigned Settings page and slim toolbar popup:** Settings now use a left rail with dedicated **Subscriptions**, **AI & Summaries**, **Priority Rules**, and **Cache & Data** panes, live provider status, and structured editors for **Key people**, **Core & adjacent repositories**, and **Highest-priority GitHub Apps** synced with Advanced JSON. The toolbar popup now stays slim and focused on Subscriptions.
- **Thinking / reasoning mode:** Choose **Off**, **Low**, **Medium**, or **High** reasoning effort for supported local and cloud providers.
- **Highest-priority GitHub Apps (`highestPriorityApps`):** Pin notifications opened by selected GitHub Apps at the top of **Priority** and **Today**, configurable in Settings or `priority-config.local.json`.
- **One-click clear generated summaries:** Added **Clear generated summaries** in **Settings → AI & Summaries** and **Clear summaries** in the GitHub Notifications **`⋯`** menu to clear cached item summaries and Today's briefing while keeping your subscriptions and model settings intact.

### Fixed
- **Provider detection and summary cache keys:** Fixed AI provider detection and error handling (eliminating spurious missing-provider/summarizer failures) and switched summary cache storage keys to hashed keys.
- **Closed issues and merged pull requests:** State-only closures and merges no longer surface stale earlier asks as active requests.
- **Sign-in and SAML/org SSO modal handling:** Signalbox now detects GitHub sign-in, passkey, and SAML/org SSO walls before scraping fallback content so auth modals are never summarized or cached, and clearing summaries fully resets in-memory comment sources and Today's briefing for clean regeneration.

---

## [1.10.0] - 2026-11-04

### Added
- **Saved items always show:** Every saved item now appears in Subscriptions, even when it has no inbox notification. Those rows are marked **Latest activity** and summarize the item's latest comment. Signalbox checks three pages at a time and reuses them for 10 minutes; **Refresh** checks again.

### Changed
- **Subscriptions order:** Unread notifications come first, then everything else from newest to oldest.

### Fixed
- **Comment times on older page layouts:** When reading a thread from page markup, Signalbox now finds each comment's author and time instead of leaving them blank.

---

## [1.9.1] - 2026-11-04

### Fixed
- **Quote replies are read correctly:** When someone quotes a comment (`> …`) and replies under it, the summary now treats the quote as the other person's view and summarizes the reply. An old ask that someone quotes back no longer marks an item as needing your reply. Summaries refresh once to pick this up.
- **More comment cues reach the AI:** Code blocks and logs, struck-through text, task checkboxes, collapsed sections, and quoted email replies keep their markers. A mention inside code or crossed-out text no longer counts as a request. Hidden issue-template comments and email reply footers are dropped.

---

## [1.9.0] - 2026-11-03

### Added
- **Re-rank from summaries:** Summaries now also say whether a thread is blocked, already resolved, or has a deadline. Priority and Today use these to move items up or down. If the order would change, a **"N moved · Re-sort"** chip appears in the header, so rows never jump while you read.
- **Close calls get summarized first:** Items just below the Priority or Today cutoff are summarized first, so they can move up if the comment shows a real ask.

### Changed
- **Calmer header:** One button now does it all: **Summarize**, then **Stop · 3/12** while running, then it hides when every row is done. **Pause** sits next to the search status and only shows while searching. **AI settings**, **Manage list**, **Show caught up**, and search details moved into the **···** menu in labeled groups. A red dot on **···** flags AI settings that need attention. **Undo caught up** fades after 10 seconds.

---

## [1.8.0] - 2026-10-30

### Added
- **Titles in "Your list":** Saved items now show their real title, with the `owner/repo#N` reference and type underneath. Search matches titles too. Titles come from notification rows, item pages you visit, and GitHub's own hover card for each item. They're saved once and not updated if the title changes later.
- **Closed items group:** Closed issues and merged pull requests move to a faded **Closed** group at the bottom of the list. Open items are rechecked about twice a day while you have GitHub notifications open.
- **Remove all closed, with Undo:** One click clears the closed group. An **Undo** bar brings everything back, including saved summaries and caught-up markers. Single removals can be undone too.

---

## [1.7.0] - 2026-10-29

### Added
- **Editable Today's P1s prompt:** Customize the tone, length, or focus of the Today summary with up to 2,000 characters of your own instructions. Open **Edit prompt** on the card, or **Settings → Edit the Today's P1s prompt**. Your instructions are saved locally with your settings and can be reset to the default at any time. The fixed rules that keep the format and links intact are shown read-only.

### Changed
- **"Today's Executive Briefing" is now "Today's P1s, summarized":** Instead of one long paragraph, you get a one-line headline (the first thing to do) and a short list grouped into **Needs your response**, **Unclear asks**, and **FYI**. Each item shows the full issue or pull request title as a link, the `owner/repo#N` reference, and one line on what you need to do. Summaries saved in the old format are regenerated.

### Fixed
- **Wrong role in the Today summary:** The summary now uses the role of the person who wrote the latest comment. Before, it could borrow the role of a more senior person elsewhere in the thread.
- **"Nothing to preview" summaries:** Signalbox no longer reads GitHub's empty comment-box preview as the latest comment. Summaries now use the real latest comments, and exact comment previews work on comments you can edit. Summaries saved before this fix are regenerated.

---

## [1.6.0] - 2026-10-26

### Added
- **Cloud & GitHub Copilot Providers:** Added optional support for **GitHub Copilot** (`api.githubcopilot.com`, supporting both `/chat/completions` and `/responses` models plus `copilot:auto`), **OpenAI** (`api.openai.com`), **Anthropic** (`api.anthropic.com`), and **Google Gemini** (`generativelanguage.googleapis.com`) alongside local engines (**Splash**, **Local MLX**, **LM Studio**, and **Ollama**).
- **Two-Slot Hybrid Model Routing:** Configure **Row summaries** (`Inbox`, `Priority`, `Subscriptions`) and **Today's Executive Briefing (`#today`)** independently—for example, keeping bulk row summaries on a `$0` local model while routing the once-a-day `#today` synthesis (~1,000 tokens/day) to a frontier model (`copilot:claude-opus-5.5` or `gemini-2.5-pro`).
- **Near-Zero-Cost Controls (`Manual row clicks only`):** Added a one-click toggle that hides bulk `Summarize comments` and disables automatic on-load summarization so cloud tokens are only spent when you explicitly click `Summarize` on a specific row.
- **Automatic Cloud-to-Local Fallback with UI Warnings:** If a selected cloud model is unavailable or rate-limited, Signalbox automatically falls back to the next available Copilot/cloud model and then to your local engine (`Splash :8000` / `MLX :8080`)—displaying an amber **`Local fallback`** warning pill so you never get stuck without a summary.

### Changed
- **Redesigned Settings & List Manager (`manager.html`):** Reorganized the settings page into a two-column top workspace (**Add GitHub links** beside **Your list**), side-by-side **Row summaries** and **Today's Executive Briefing** cards, and a compact **Local cache & review state** bar.

![Signalbox v1.6.0 Two-Slot Model Routing & Manager](docs/changelog/v1.6-manager-routing.png)

---

## [1.5.0] - 2026-10-23

### Added
- **Experimental `Today` View (`#today`) with Morning Executive Briefing:** Filters your inbox to **P1 Priority** notifications (`score >= 70`), automatically summarizes un-summarized P1 threads, and synthesizes a single-paragraph ($\le$250-word) executive briefing above the P1 rows—crafted around Joel Schwartzberg's *Get to the Point* and Paul Graham's *Write Like You Talk* / *How to Write Usefully*.
- **Full-Day Briefing Persistence:** Once generated, Today's briefing is saved for the rest of the calendar day (`today-briefing:v1:<viewer>`) so revisiting **Today** is instant unless you click **Regenerate briefing**.
- **Automatic Unread Restoration (`/notifications/beta/unmark`):** Summarizing or previewing an unread notification immediately restores its unread state on GitHub so unread threads stay unread until you actually open them.

### Changed
- **Top-of-Sidebar Filter Placement:** Moved **Today**, **Priority**, and **Subscriptions** to the top of GitHub's **Filters** sidebar list.
- **Zero-Jump Native `Done` Handling:** Preloaded cached summaries into RAM and tracked per-tab check state so GitHub's DOM swap after clicking **Done** never re-runs inference or shifts row layout.

![Signalbox v1.5.0 Today Morning Executive Briefing](docs/changelog/v1.5-today-briefing.png)

---

## [1.4.0] - 2026-10-22

### Added
- **Splash Local Engine Default (`127.0.0.1:8000`):** Added [Splash](https://github.com/incoai/splash) as the default local inference server while preserving existing saved provider selections.
- **Priority-Ordered Summary Scheduling:** Batch summarization starts the highest-scoring Priority notifications first while running in parallel up to the model's context window token budget.

---

## [1.3.0] - 2026-10-20

### Added
- **Smart `Priority` View (`#priority`) with 4-Hour Pinned Snapshot:** Scores notifications (0–100) using direct asks/mentions, organizational hierarchy & core repository rules (`priority-config.local.json` / settings UI), a 72-hour bimodal SLA recency curve, and optional local **Kev-4B** (`127.0.0.1:8009/v1/systemone`) triage. Locks the Priority list order for 4 hours so clicking into issues and navigating back never reshuffles your list.
- **Inline AI Summaries on *Every* GitHub Filter View:** Added **Summarize comments** and per-row **Summarize** to native GitHub views (`Inbox`, `Mentioned`, `Assigned`, `Participating`, `Review requested`, custom filters) in addition to **Priority** and **Subscriptions**.
- **One-Click Quick Sweep (`Read & Done`):** Batch-archive noisy `Review requested`, `Team mentioned`, and `Stale participating` threads directly from the header.
- **Multi-Stage Thread Fallback Extraction:** Extracts React `embeddedData` JSON, opening issue/PR descriptions, earlier `@mention` comments, and the latest 3 timeline comments when a notification has no `#issuecomment-` anchor.

![Signalbox v1.3.0 Priority Triage & Quick Sweep](docs/changelog/v1.3-priority-triage.png)

![Signalbox v1.3.0 Native Filter View Summaries](docs/changelog/v1.3-native-summaries.png)

[Unreleased]: https://github.com/gaurav-ketkar/signalbox/compare/v1.12.0...HEAD
[1.12.0]: https://github.com/gaurav-ketkar/signalbox/compare/v1.11.0...v1.12.0
[1.11.0]: https://github.com/gaurav-ketkar/signalbox/compare/v1.10.0...v1.11.0
[1.10.0]: https://github.com/gaurav-ketkar/signalbox/compare/v1.9.1...v1.10.0
[1.9.1]: https://github.com/gaurav-ketkar/signalbox/compare/v1.9.0...v1.9.1
[1.9.0]: https://github.com/gaurav-ketkar/signalbox/compare/v1.8.0...v1.9.0
[1.8.0]: https://github.com/gaurav-ketkar/signalbox/compare/v1.7.0...v1.8.0
[1.7.0]: https://github.com/gaurav-ketkar/signalbox/compare/v1.6.0...v1.7.0
[1.6.0]: https://github.com/gaurav-ketkar/signalbox/releases/tag/v1.6.0
