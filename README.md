<p align="center">
  <img src="docs/images/hero-banner.svg" alt="Defect Studio — Privacy-First Safari Web Extension for Visual QA" width="100%" />
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Manifest-V3-6366f1?style=flat-square" alt="Manifest V3" />
  <img src="https://img.shields.io/badge/Safari-macOS%2013%2B-0f172a?style=flat-square&amp;logo=safari" alt="Safari macOS 13+" />
  <img src="https://img.shields.io/badge/TypeScript-5.7-3178c6?style=flat-square&amp;logo=typescript&amp;logoColor=white" alt="TypeScript" />
  <img src="https://img.shields.io/badge/Runtime%20Deps-0-10b981?style=flat-square" alt="Zero Runtime Dependencies" />
  <img src="https://img.shields.io/badge/Version-3.1.2-6366f1?style=flat-square" alt="Version 3.1.2" />
  <img src="https://img.shields.io/badge/License-MIT-94a3b8?style=flat-square" alt="MIT License" />
</p>

**Defect Studio** is a privacy-first, 100% local **Safari Web Extension (MV3)** and **native macOS companion app** designed for capturing multi-viewport screenshots, recording Safari-native MP4 videos with live on-page annotations, mapping accessible site pages safely, organizing project evidence with folders and tags, and producing **Defect Reports**, **Guidance Walkthroughs**, or **dual-layer QA / Regression Reports**.

---

## Goal & Why Defect Studio Exists

QA reviews, bug triage, and UI guidance often break down across scattered tools: one app for screenshots, another for video, a spreadsheet for regression checks, and a cloud SaaS link that shouldn't hold staging URLs or customer PII.

Defect Studio consolidates the entire evidence pipeline inside **one local Safari tab** with:
- **Zero cloud uploads or external telemetry** — every capture, video, annotation, sitemap crawl, and QA guide stays in local IndexedDB.
- **Zero external runtime dependencies** — built purely with TypeScript, Vite, and native browser/macOS APIs (including a custom CRC32 ZIP archiver).
- **Non-blocking flexibility** — capture a single screenshot in seconds or run a full multi-viewport sitemap crawl and structured QA regression pass when needed.

---

## Capabilities Overview

| Capability | What It Does |
| --- | --- |
| **Multi-Viewport & Capture Modes** | Capture visible viewport, dragged region / DOM element, stitched full-page scroll captures, and responsive arrays across desktop, tablet, and mobile presets. |
| **Safari-Native MP4 Recording** | Record screens, windows, or tabs via `getDisplayMedia()` + `MediaRecorder` (`video/mp4`) inside the Studio tab so closing the popup never stops recording. Includes live on-page drawing (`Alt+D`) and timestamped post-recording notes. |
| **Non-Destructive Vector Annotator** | Select, arrow, rectangle, ellipse, freehand pen, highlighter, numbered callout pins, text pills, pixel blur/redaction, and crop — backed by undo/redo and side-by-side viewport comparison sheets. |
| **Corner Stamps & Filenames** | Render Page Title, query-stripped URL, Viewport Size, and Timestamp as a floating **Overlay Pill** or an **Outside Margin Bar** (0px covered), with custom filename templates using 11 tokens. |
| **Projects, Folders & Tag Analytics** | Project-based sessions with editable title & description, export folders, searchable tag chips, cross-project **Projects & Tags** analytics, and 3 ZIP layouts (`By Folder`, `Flat`, `By Viewport`). |
| **Read-Only Sitemap QA Crawl** | Discover pages via `sitemap.xml` or safe DOM link traversal, filter destructive routes (`logout`, `delete`, `checkout`, etc.), capture multi-resolution QA screenshots, and inspect an interactive visual tree with status indicators. |
| **Optional Hybrid B+C QA Guide** | Import checklists (`Markdown`, `CSV`, `JSON`, `Plain Text`), seed from a sitemap crawl, or compile reports directly from collected evidence without a template. Triage with `J`/`K` + `1`–`4`, attach inline comments/captures, and export dual-layer Overview + Supplemental Markdown/HTML. |
| **Native macOS Companion App** | Hardened Xcode macOS wrapper (`ENABLE_APP_SANDBOX`, `ENABLE_HARDENED_RUNTIME`) exposing an allowlisted `nativeMessaging` bridge (`ping`, `open_host_app`). |

---

## Visual Walkthrough

### 1. Unified 5-Tab Studio Workspace

Everything happens in one responsive light/dark Studio tab with five focused workflows: **Annotate**, **Record Screen**, **Projects & Tags**, **Sitemap**, and **QA Guide**.

![Defect Studio 5-tab workspace tour](docs/images/studio-workspace-tour.svg)

---

### 2. Corner Metadata Stamping & Filename Templating

Stamp essential context directly onto captures—either as a floating pill inside any corner or an appended margin bar that leaves every pixel of the page untouched—and standardize exported filenames across your team.

![Corner stamp modes and filename tokens](docs/images/corner-stamp-modes.svg)

---

### 3. Optional Hybrid B+C QA / Regression Guide

The **QA Guide** workbench is strictly optional—skipping it never blocks capturing, recording, annotating, sitemap crawling, or exporting ZIP archives. Projects with no checklist can still generate a dual-layer report in one click via **Compile Report from Project**.

![Optional Hybrid B+C QA Guide workflow](docs/images/qa-workbench-workflow.svg)

- **Layer 1 (`QA_OVERVIEW.md`)**: Overall verdict, counts strip (`OK`, `Open`, `Issue`, `N/A`), flagged items, and a scannable table.
- **Layer 2 (`QA_DETAILED.md` & `QA_REPORT.html`)**: Inline comments, expected behavior, URLs, annotation callouts, video timestamp notes, and self-contained print-ready HTML previews **plus** explicit relative `File / ZIP path` labels.
- **Ungrouped Quick Capture**: Capturing evidence straight from a QA task automatically links it by asset ID without duplicating blobs or forcing it into a folder.

---

### 4. Zero-Dependency ZIP Export Layouts

Exports run completely locally using Defect Studio's built-in CRC32 stored ZIP archiver (`src/shared/zip.ts`). Conditional `qa/` artifacts are bundled only when the project contains saved QA Guides.

![ZIP export archive layouts](docs/images/zip-export-structure.svg)

---

## Architecture & Data Flow

### System Architecture

```mermaid
flowchart LR
    subgraph Safari["Safari Active Tab"]
        CS["On-Demand Content Scripts<br/>(meta-probe, region-picker,<br/>scroll-capture, live-annotator,<br/>sitemap-probe)"]
    end

    subgraph Ext["Defect Studio MV3 Extension"]
        BG["Background Service Worker<br/>(src/background/index.ts)"]
        POP["Toolbar Popup<br/>(popup.html)"]
        ST["5-Tab Studio Workbench<br/>(studio.html)"]
        IDB[("IndexedDB v3<br/>(defect-studio-db)")]
        CFG[("extension.storage.local<br/>(settings & active project)")]
    end

    subgraph Mac["macOS Host Companion App"]
        APP["Defect Studio.app<br/>(AppDelegate / ViewController)"]
        NM["SafariWebExtensionHandler.swift<br/>(allowlisted: ping, open_host_app)"]
    end

    POP <-->|"Runtime Messages"| BG
    ST <-->|"Runtime Messages"| BG
    BG -->|"scripting.executeScript"| CS
    CS -->|"Probe / Crop / Sitemap Results"| BG
    ST <--> IDB
    BG <--> IDB
    POP <--> CFG
    ST <--> CFG
    BG <-->|"nativeMessaging"| NM
    NM -->|"NSWorkspace.openApplication"| APP
```

---

### Multi-Viewport Capture & Live-Annotated Recording Flow

```mermaid
sequenceDiagram
    actor User
    participant Popup as Toolbar Popup / Shortcut
    participant BG as Background Service Worker
    participant Page as Active Safari Tab
    participant Studio as Studio Tab (studio.html)
    participant DB as IndexedDB v3

    User->>Popup: Trigger Multi-Viewport Capture or Recording
    alt Multi-Viewport Screenshot Array
        Popup->>BG: Start capture preset batch
        loop Each Selected Viewport Size
            BG->>Page: Resize window & inject meta-probe
            Page-->>BG: Title, clean URL, DPR & viewport size
            BG->>BG: captureVisibleTab()
            BG->>DB: Save CaptureAsset + PNG Blob
        end
        BG-->>Studio: Broadcast SESSION_UPDATED
    else Live-Annotated MP4 Recording
        User->>Studio: Start Screen / Tab Recording
        Studio->>Page: Inject live-annotator (Alt+D draw / interact)
        Studio->>Studio: getDisplayMedia() + MediaRecorder (video/mp4)
        User->>Page: Interact & draw live callouts during walkthrough
        User->>Studio: Stop Recording
        Studio->>DB: Save CaptureAsset + MP4 Blob + timestamp notes
    end
```

---

### Read-Only Sitemap Discovery & QA Crawl Pipeline

```mermaid
flowchart TD
    A["Start Sitemap Crawl<br/>(origin + max pages + selected viewports)"] --> B["Check sitemap.xml & inject sitemap-probe"]
    B --> C["Normalize same-origin URLs<br/>(strip hashes & trailing slashes)"]
    C --> D{"Safe read-only link?"}
    D -->|"Static asset or destructive token<br/>(logout, delete, checkout, pay-now)"| E["Skip & log safety finding"]
    D -->|"Allowed HTTP/HTTPS page"| F["Navigate tab read-only (no form submits)"]
    F --> G["Collect status, title, errors & console/DOM notes"]
    G --> H{"Capture viewports selected?"}
    H -->|"Yes"| I["Capture screenshots per preset<br/>& link assetIds to SitemapNode"]
    H -->|"No"| J["Record node metadata only"]
    I --> K["Persist SitemapRun in IndexedDB"]
    J --> K
    K --> L["Render visual tree with status & screenshot cues<br/>(optional: seed tasks into QA Guide)"]
```

---

### Local IndexedDB v3 Data Model (`defect-studio-db`)

```mermaid
erDiagram
    CAPTURE_SESSION ||--o{ CAPTURE_ASSET : "contains"
    CAPTURE_SESSION ||--o{ SITEMAP_RUN : "tracks"
    CAPTURE_SESSION ||--o{ QA_GUIDE : "optionally owns"
    CAPTURE_ASSET ||--|| BLOB : "image / video binary"
    SITEMAP_RUN }o..o{ CAPTURE_ASSET : "references assetIds"
    QA_GUIDE }o..o{ CAPTURE_ASSET : "links assetIds (no copy)"

    CAPTURE_SESSION {
        string id PK
        string name
        string description
        array folders
        object report
        array assetOrder
        number createdAt
        number updatedAt
    }

    CAPTURE_ASSET {
        string id PK
        string sessionId FK
        string kind "image | video"
        string url
        string title
        string folderId
        array tags
        array annotations
        array videoNotes
        object stampOverride
    }

    BLOB {
        string key PK
        binary data "PNG / MP4"
    }

    SITEMAP_RUN {
        string id PK
        string sessionId FK
        string rootUrl
        array nodes
        number createdAt
    }

    QA_GUIDE {
        string id PK
        string sessionId FK
        string title
        string source "import | sitemap | synthesized"
        array items
        number updatedAt
    }
```

---

## Quick Start & Installation

### Option 1: Load in Safari (No Xcode Required)

1. Install dev dependencies, generate icons, and build the unpacked extension:
   ```bash
   npm install
   npm run icons
   npm run build
   ```
2. Open **Safari → Settings → Advanced** and enable **Show features for web developers**.
3. Open **Safari → Settings → Developer** and click **Add Temporary Extension…**.
4. Select the generated `dist/` folder (`safari-defect-studio/dist`).
5. Click the **Defect Studio** icon in Safari's toolbar and grant site access when prompted.

> **Note:** Safari clears temporary extensions when you quit Safari or after 24 hours. Simply re-add `dist/` when restarting Safari.

### Option 2: Build the Native macOS Companion App (Xcode)

This repository already includes a hardened macOS Xcode wrapper under `xcode/Defect Studio/`.

```bash
npm install
npm run build:xcode
```

Because local builds use ad-hoc code signing, enable **Safari → Develop → Allow Unsigned Extensions** to run the compiled app extension in Safari.

> **Tip:** Avoid re-running `./scripts/convert-to-xcode.sh` unless you intend to regenerate `xcode/` from scratch—it will overwrite manual hardening changes in `SafariWebExtensionHandler.swift` and `project.xcproj`.

### macOS Screen Recording Permission

Screen and tab recording relies on macOS native screen capture permissions:
1. Open **System Settings → Privacy & Security → Screen & System Audio Recording**.
2. Enable **Safari** and restart Safari if prompted.
3. Safari always shows its native Screen / Window / Tab picker before recording begins.

---

## Keyboard Shortcuts

### Extension Commands
| Shortcut | Action |
| --- | --- |
| `Alt+Shift+S` | Capture visible viewport |
| `Alt+Shift+R` | Capture region or DOM element |
| `Alt+Shift+D` | Open Defect Studio |

### Studio Annotator
| Shortcut | Action |
| --- | --- |
| `V` / `A` / `R` / `E` | Select · Arrow · Rectangle · Ellipse |
| `P` / `H` / `N` / `T` | Pen · Highlighter · Numbered Callout · Text Pill |
| `B` / `C` | Blur / Redact · Crop |
| `Cmd/Ctrl+Z` / `Cmd/Ctrl+Shift+Z` | Undo · Redo |
| `Delete` / `Backspace` | Delete selected annotation |

### Live On-Page Recording Annotator
| Shortcut | Action |
| --- | --- |
| `Alt+D` | Toggle **Interact / Draw** mode while recording |
| `Alt+Z` | Undo last live stroke |
| `Alt+C` | Clear live canvas |

### Scoped QA Guide Triage
| Shortcut | Action |
| --- | --- |
| `J` / `↓` and `K` / `↑` | Move to next / previous task in the queue |
| `1` / `2` / `3` / `4` | Set status: `OK` · `Open Question` · `Issue` · `N/A` |

---

## Project Structure

```text
safari-defect-studio/
├── docs/images/              # Custom SVG walkthroughs & visual diagrams
├── public/                   # MV3 manifest.json & generated extension icons
├── scripts/                  # Vite multi-pass bundler, icon generator & Xcode converter
├── src/
│   ├── background/           # MV3 service worker (capture, crawl, native bridge)
│   ├── content/              # On-demand probes, region picker, scroll & live annotator
│   ├── popup/                # Toolbar popup UI & quick-capture controls
│   ├── shared/               # Types, DB v3, settings, filename, ZIP, tags, sitemap & QA parsers
│   └── studio/               # 5-tab Studio workbench, canvas engine, recorder & exporters
├── tests/                    # Vitest unit & dist/ build-output verification suite
└── xcode/Defect Studio/      # Hardened macOS host app & SafariWebExtensionHandler.swift
```

## Development & Testing

```bash
npm run dev          # Watch src/ and public/ and rebuild dist/
npm run typecheck    # TypeScript strict check (tsc --noEmit)
npm test             # Run Vitest suite (10 files, 41 tests)
npm run build        # Emit unpacked MV3 extension to dist/
npm run build:xcode  # Build dist/ + compile native macOS Xcode Debug app
```

---

## Privacy & Security Guarantees

- **100% Local Persistence**: Captures, MP4 recordings, annotations, sitemap trees, and QA Guides are stored exclusively inside your browser's local IndexedDB (`defect-studio-db`) and `storage.local`.
- **Read-Only Sitemap Guardrails**: Crawls skip static binaries and destructive routes (`logout`, `signout`, `delete`, `remove`, `destroy`, `unsubscribe`, `deactivate`, `cancel-order`, `checkout`, `purchase`, `pay-now`) and never submit forms.
- **Minimal Native Bridge**: `SafariWebExtensionHandler.swift` validates request shape/ID length and allowlists only two actions: `ping` and `open_host_app`.
- **Safe HTML Reports**: All user-provided strings interpolated into exported `QA_REPORT.html` documents are HTML-escaped.
- **Zero External Runtime Dependencies**: Nothing from npm ships in the extension bundle.

---

## Versioning Policy

Defect Studio follows a clear capability-driven versioning scheme tracked in [CHANGELOG.md](CHANGELOG.md):
- **Major (`X.0.0`)** — Major additions in extension capabilities (`v1.0.0`, `v2.0.0`, `v3.0.0`).
- **Incremental (`X.Y.0`)** — Extensions of existing workflows (`v0.2.0`, `v3.1.0`).
- **Minor / Patch (`X.Y.Z`)** — Bug fixes, hardening, test suites, and documentation releases (`v3.1.1`, `v3.1.2`).

---

## License

Released under the [MIT License](LICENSE). See [CHANGELOG.md](CHANGELOG.md) for version history.
