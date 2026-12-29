# Kinetic3D Injury Tracker

Interactive 3D anatomical injury and calisthenics recovery tracker rendered in a **Warm Studio Clay** Light Studio aesthetic, synced privately to each athlete's own Google Drive (`Kinetic3D_Injury_Log` Google Sheet) with full Guest/Offline Mode and PWA caching.

## Features
- **3D Warm Studio Clay Anatomy (Male & Female)**: Bundled Draco-compressed Z-Anatomy muscles (714), bones (575), and optional ligaments/joints (349) (`public/models/z-anatomy/`). Switching to **Female** applies a smooth anatomical proportion sculpt (`src/lib/femaleMorph.ts`) directly to the full Z-Anatomy mesh hierarchy — preserving every head, face, neck, shoulder, chest, limb, and skeletal structure with exact bidirectional pin alignment.
- **Miniature `📍` Pushpins & Pin Placement Mode**: Sleek glossy round-headed pushpins anchored by metallic needle tips with mobile touch hitboxes, unified `PointerEvents` (`30px` drag-vs-click threshold), translucent blue preview pushpin, raycasting through hidden/transparent muscles onto bones, and `modelGroup.worldToLocal` coordinate locking.
- **Calendar Day-View**: Pick any day on the calendar (with Active/Healing dot indicators) to view only injuries that were Active or Healing on that specific date, reconstructed from each injury's `CheckIns` timeline.
- **Persistent Private Google Drive Sync**: OAuth 2.0 (`https://www.googleapis.com/auth/drive.file` only) auto-creates a two-tab Google Sheet (`Injuries` + `CheckIns`) in the user's own Drive, with local session/cache persistence, silent background token refresh (`prompt: 'none'` + email hint), tab-focus re-sync, Guest-to-Google import prompt, and one-tap reconnect fallback.
- **Gemini Chat Integration (One-Tap Pins + Sheet Auto-Pinning)**: Tap the **Gemini** button inside the app to copy ready-made custom Gem instructions. Gemini outputs clickable `?add=1` and `?checkin=1` links that auto-locate the matching 3D muscle/bone, fly the camera there, and pre-fill the form or check-in. Rows added directly to `Kinetic3D_Injury_Log` with blank `(posX, posY, posZ)` also auto-pin on load and backfill their 3D coordinates back to the Sheet.
- **Mobile-First PWA**: Collapsible bottom drawer, Add-to-Home-Screen manifest, and Cache-First service worker for instant `.glb` loading at the gym.

## Local Development
1. Copy `.env.example` to `.env.local` and set your Google OAuth Web Client ID:
   ```env
   VITE_GOOGLE_CLIENT_ID=your-client-id.apps.googleusercontent.com
   ```
   *(Optional — Guest Mode works immediately without a Client ID.)*
2. Install dependencies and start the dev server:
   ```bash
   npm install
   npm run dev
   ```

## GitHub Pages Deployment
1. In your GitHub repo (`chesterync-jpg/Injury-Tracker`), go to **Settings → Secrets and variables → Actions** and add repository secret `VITE_GOOGLE_CLIENT_ID`.
2. Go to **Settings → Pages** and set **Source** to **GitHub Actions**.
3. Ensure `https://chesterync-jpg.github.io` and `http://localhost:5173` are listed under **Authorized JavaScript origins** in Google Cloud Console.
4. Push to `main` — the live app deploys automatically to `https://chesterync-jpg.github.io/Injury-Tracker/`.

## 3D Model Attribution
- **Z-Anatomy** — The open source atlas of anatomy (**CC BY-SA 4.0**)
- **BodyParts3D** — The Database Center for Life Science (**CC BY-SA 2.1 Japan**)
