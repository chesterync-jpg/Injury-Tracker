# Kinetic3D Workspace Rules

1. **Design-First Approval Gate (3D Model & Style):**
   - Never commit to a final 3D body model or visual shader without first presenting at least 3 distinct monocolor style/model options (with a live browser preview in the light studio theme) and getting explicit user approval.

2. **3D Interaction & Raycasting:**
   - Always use unified `PointerEvents` (`pointerdown`, `pointermove`, `pointerup`) with a generous drag-vs-click threshold (`30px`) so trackpads and mobile touchscreens reliably drop pins.
   - Always climb the 3D object parent hierarchy during raycasting to resolve mesh names and ignore existing injury pins when in "Pin Placement Mode".
   - Ignore hidden or fully transparent muscle meshes during raycasting so users can pin directly onto underlying bones and joints.
   - Always convert world intersection coordinates `(x, y, z)` into the 3D model's **local coordinate space** (`modelGroup.worldToLocal`) so pins stay locked when rotated.

3. **Anatomical Naming & Visual Encoding:**
   - Map clicked mesh names to athlete-friendly English with specific structure (e.g., `Right Bicep — Biceps Brachii`, `Left Clavicle`), always editable in the form.
   - Light studio theme (gallery white / warm gray backdrop).
   - Render all pins by default: `Active` and `Healing` pins colored by severity (`1–10`), `Resolved` pins rendered in muted translucent gray.

4. **Google Drive Privacy & Data Schema:**
   - Use ONLY the `https://www.googleapis.com/auth/drive.file` OAuth scope.
   - Store user data in a dedicated Google Sheet named `Kinetic3D_Injury_Log` inside the user's own Google Drive with two tabs:
     - `Injuries`: `id, date, bodyPart, layer, nature, severity, duration, skillTag, status, remarks, posX, posY, posZ`
     - `CheckIns`: `checkInId, injuryId, date, severity, status, notes`
   - Store multi-select `skillTag` values comma-separated.
   - Never hardcode Client IDs; always read from `import.meta.env.VITE_GOOGLE_CLIENT_ID` (stored in gitignored `.env.local` locally and GitHub Repository Secrets in CI).
   - Cache signed-in Sheet data locally, offer Guest-to-Google pin import on first sign-in, and show a one-tap reconnect prompt on 1-hour OAuth token expiry.

5. **GitHub Pages & PWA Deployment Compatibility:**
   - Target repository: `https://github.com/chesterync-jpg/Injury-Tracker.git` (`https://chesterync-jpg.github.io/Injury-Tracker/`).
   - Configure `vite.config.ts` with production `base: '/Injury-Tracker/'` (and `/` in dev) so all assets (including `.glb` models, Draco decoders, and PWA manifest/icons) load properly on GitHub Pages.
   - Always use `import.meta.env.BASE_URL` when referencing files in `public/`.
