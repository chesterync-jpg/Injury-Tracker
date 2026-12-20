# Kinetic3D Injury Tracker — Agreed Design Specification

## Repository & Deployment
- **GitHub Repository**: `https://github.com/chesterync-jpg/Injury-Tracker.git`
- **Live GitHub Pages URL**: `https://chesterync-jpg.github.io/Injury-Tracker/`
- **Authorized JS Origins (Google Cloud OAuth)**:
  - `http://localhost:5173`
  - `https://chesterync-jpg.github.io`

## Tech Stack
- **Frontend**: Vite + React + TypeScript + Tailwind CSS
- **3D Engine**: Direct Three.js (`GLTFLoader`, `DRACOLoader`, `OrbitControls`, unified `PointerEvents`)
- **PWA**: Web App Manifest + Service Worker caching the app shell and `.glb` anatomy model for fast gym launches
- **Auth & Storage**: Google Identity Services (GIS OAuth 2.0, `https://www.googleapis.com/auth/drive.file` only) + Google Drive API v3 + Google Sheets API v4 + `localStorage` Guest/Offline mode

## Visual Theme & Phase 1 Approval Gate
- **UI Theme**: Light studio theme (gallery white / warm neutral backdrop, clinical/editorial look).
- **Phase 1 Gate**: Research open-source CC0/CC-BY anatomical `.glb` candidates (Z-Anatomy, BodyParts3D, Sketchfab, etc.) and preview 3 monocolor options live in the browser before building the full app:
  - **Option A — Warm Studio Clay**: Matte alabaster/terracotta tone (`#e2cfc4`) with soft studio rim lighting; muscles fade to reveal lighter ivory bones.
  - **Option B — Architectural Slate / Marble**: Cool neutral light-gray (`#cbd5e1`) with high-contrast shading to accentuate muscle striations and joint landmarks.
  - **Option C — Translucent Ghost-Muscle + Solid Bone**: Frosted-glass monocolor muscle layer over a crisp matte-white/ivory skeleton so deep joint injuries remain visible.

## 3D Interaction & Anatomy Layers
- **Anatomy Layers Panel**: Muscle Opacity slider (`0%–100%`) + Bone Visibility toggle.
- **Pin Placement Mode**: Blue translucent preview dot on hover; unified `PointerEvents` with `30px` drag-vs-click threshold; ignores existing pins and hidden/fully transparent muscle meshes; stores pin position via `modelGroup.worldToLocal`.
- **`bodyPart` Auto-Detection**: Maps mesh names to athlete-friendly English + specific structure (e.g., `Right Bicep — Biceps Brachii`, `Left Clavicle`), always editable.
- **Pin Visuals**: All pins visible by default — `Active` & `Healing` colored by severity (`1–10`), `Resolved` rendered muted translucent gray.

## Data Schema (`Kinetic3D_Injury_Log` Google Sheet)
### Tab 1: `Injuries`
`id | date | bodyPart | layer | nature | severity | duration | skillTag | status | remarks | posX | posY | posZ`
- `severity` and `status` always stay synced to the latest check-in.
- `skillTag`: Multi-select presets (`Planche`, `Front Lever`, `Muscle-Up`, `Handstand`, `Iron Cross`, `Weighted Pull-Up`, `Dips`, `Back Lever`, `Human Flag`, `Rings`) + custom tags, stored comma-separated.
- `nature`: Presets (`Tendonitis`, `Strain`, `Sprain`, `Impingement`, `Tear`, `Soreness`, `Joint Pain`, `Nerve`) + custom entry.

### Tab 2: `CheckIns`
`checkInId | injuryId | date | severity | status | notes`
- Tracks timestamped recovery updates per injury pin.

## UI Scope (Minimalist & Mobile-First)
- Desktop sidebar + mobile collapsible bottom drawer.
- Filterable Injury List (filter by `status`, `layer`, `skillTag`) + per-pin `CheckIns` recovery timeline. No extra analytics charts or readiness dashboards.
- Guest Mode (`localStorage`) + signed-in local Sheet cache + Guest-to-Google import prompt on first sign-in + one-tap reconnect prompt on 1-hour OAuth token expiry.
