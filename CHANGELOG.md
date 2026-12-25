# Changelog

All notable milestones of **Defect Studio** are documented in this file.

## Versioning Policy

- **Major (`X.0.0`)** — Major additions in extension capabilities.
- **Incremental (`X.Y.0`)** — Extensions of existing workflows.
- **Minor / Patch (`X.Y.Z`)** — Bug fixes, hardening, verification tests, and documentation polish.

---

## [3.1.2] — 2026-12-24
### Documentation
- Rewrote `README.md` into a public walkthrough covering goals, capabilities, quick start (temporary `dist/` and Xcode builds), permissions, keyboard shortcuts, architecture, privacy guarantees, and versioning policy.
- Added 5 custom DPI-independent SVG illustrations under `docs/images/` (`hero-banner.svg`, `studio-workspace-tour.svg`, `corner-stamp-modes.svg`, `qa-workbench-workflow.svg`, `zip-export-structure.svg`).
- Embedded 4 native GitHub Mermaid diagrams (system architecture, capture/recording sequence, read-only sitemap crawl pipeline, and IndexedDB v3 ER diagram).
- Added `CHANGELOG.md`, `LICENSE` (MIT), and `.gitignore`.

## [3.1.1] — 2026-12-24
### Tests & Verification
- Added automated Vitest unit and build-output verification suite (`10` test files, `41` tests) covering `dist/` manifest integrity, canvas geometry, filename templating, preset/window sizing, tag analytics, sitemap tree building, zero-dependency ZIP CRC32 archiving, report formatting, QA import parsers, and dual-layer QA HTML/Markdown report generation.

## [3.1.0] — 2026-12-24
### Workflow Extension — Native macOS Companion App
- Added Xcode macOS host app wrapper (`xcode/Defect Studio/`) with `ENABLE_APP_SANDBOX` and `ENABLE_HARDENED_RUNTIME` enabled.
- Added hardened `SafariWebExtensionHandler.swift` exposing strictly allowlisted `nativeMessaging` actions (`ping` and `open_host_app`) with input validation and bounded request IDs.
- Generalized host app Swift file headers for public release.

## [3.0.0] — 2026-12-24
### Major Capability — Optional Hybrid B+C QA Guide & Unified 5-Tab Studio
- Added optional project-scoped **QA / Regression Guide** workbench (`qa-view.ts`) with Split Master-Detail layout, scoped keyboard triage (`J`/`K` + `1`–`4`), inline `Note`/`Open Question`/`Issue` comments, and ungrouped **Quick Capture** auto-linking.
- Added template-free **Compile Report from Project** fallback so projects without checklists can still produce dual-layer reports.
- Wired the unified 5-tab Studio shell (`studio.html`, `studio.css`, `studio.ts`) connecting **Annotate**, **Record Screen**, **Projects & Tags**, **Sitemap**, and **QA Guide** without blocking any workflow when QA Guides are unused.

## [2.0.0] — 2026-12-24
### Major Capability — Projects, Tag Analytics & Read-Only Sitemap Discovery
- Added cross-project **Projects & Tags** analytics view (`projects-view.ts`) supporting project titles/descriptions, export folder management, and tag usage metrics across sessions.
- Added read-only **Sitemap** discovery & QA crawl view (`sitemap-view.ts`) with multi-resolution screenshot capture, destructive-route filtering, and an interactive visual tree with status and screenshot cues.

## [1.0.0] — 2026-12-24
### Major Capability — Core Studio Engine
- Added non-destructive vector canvas annotator (`canvas-geometry.ts`, `canvas-renderer.ts`, `canvas-engine.ts`, `toolbar.ts`) with arrows, shapes, pen, highlighter, numbered callouts, text pills, blur/redaction, crop, undo/redo, and viewport comparison sheets.
- Added **Overlay Pill** and **Outside Margin Bar** corner metadata stamping.
- Added Safari-native MP4 screen recorder (`recorder.ts`) with live on-page drawing support and timestamped post-recording notes.
- Added Defect/Guidance Markdown report formatters (`report-formatter.ts`), dual-layer QA HTML/Markdown generators (`qa-report.ts`), and local ZIP archive exporter (`exporter.ts`) supporting `By Folder`, `Flat`, and `By Viewport` layouts with conditional `qa/` bundling.

## [0.2.0] — 2026-12-24
### Pre-release Incremental — Background Orchestration & Toolbar Popup
- Implemented MV3 background service worker (`src/background/index.ts`) coordinating multi-viewport capture batches, recording bridges, read-only sitemap crawls, and native messaging.
- Added toolbar popup (`src/popup/`) for quick captures, viewport presets, settings, and companion app status.

## [0.1.0] — 2026-12-24
### Pre-release Foundation — Scaffold, Data Layer, Parsers & Content Probes
- Initialized project scaffold, strict TypeScript config, Vite multi-pass extension bundler, icon generator, and MV3 manifest.
- Added shared domain types, browser API shim, presets, settings, messages, IndexedDB v3 persistence (`defect-studio-db`), and native messaging client.
- Added filename templating, zero-dependency CRC32 ZIP archiver, tag analytics, sitemap tree builder, and QA checklist parsers (`Markdown`, `CSV`, `JSON`, `Plain Text`).
- Added on-demand content scripts (`meta-probe`, `region-picker`, `scroll-capture`, `live-annotator`, `sitemap-probe`).
