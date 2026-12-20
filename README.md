# Kinetic3D Injury Tracker

Interactive 3D anatomical injury and calisthenics recovery tracker rendered in a **Warm Studio Clay** Light Studio aesthetic, synced privately to each athlete's own Google Drive (`Kinetic3D_Injury_Log` Google Sheet) with full Guest/Offline Mode and PWA caching.

## Features
- **3D Warm Studio Clay Anatomy**: Bundled Draco-compressed Z-Anatomy muscles, skeleton, and optional joints/ligaments (`public/models/z-anatomy/`) with Muscle Opacity slider (`0%–100%`), Bone & Joint toggles, and Left/Right athlete-friendly `bodyPart` auto-detection.
- **Pin Placement Mode**: Unified `PointerEvents` (`30px` drag-vs-click threshold), translucent blue preview dot, raycasting through hidden/transparent muscles onto bones, and `modelGroup.worldToLocal` coordinate locking.
- **Private Google Drive Sync**: OAuth 2.0 (`https://www.googleapis.com/auth/drive.file` only) auto-creates a two-tab Google Sheet (`Injuries` + `CheckIns`) in the user's own Drive, with local caching, Guest-to-Google import prompt, and one-tap session reconnect.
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
