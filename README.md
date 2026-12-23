# Destroy XR — Meta Quest 3 Anime Island & Room AR WebXR Experience

A **Meta Quest 3 WebXR (`immersive-vr` + `immersive-ar`)** anime & spatial destruction experience built with Three.js, TypeScript, custom GLSL shaders, and WebXR Scene Understanding (`hand-tracking`, `plane-detection`, `mesh-detection`, `anchors`). Seamlessly switch with one click between the cel-shaded daytime **Anime Island** (procedural rocky cliffs, crimson Torii gate, blue-roofed Japanese Dojo, and first-person ink-outlined Sorcerer hands) and **My Room (Spatial AR)** passthrough room destruction — fully playable on both **Meta Quest 3** and desktop browsers.

## Live Hosted Experience (HTTPS — Ready for Meta Quest 3 Browser)

Open directly inside **Meta Quest Browser** (or any desktop browser):

- **https://vivchinu.github.io/Destroy-XR-/**

## Features

- **Dual Arenas — 1-Click Switch (`ARENA: ANIME ISLAND` ↔ `ARENA: MY ROOM (AR)`)**
  - **Cel-Shaded Anime Island**: Daytime anime sky with stylized layered clouds, faceted ink-outlined cliffs, crimson Torii gate, Japanese Dojo pavilion, and a **`NEW ISLAND`** procedural seed generator (`N`).
  - **My Room (Spatial AR)**: Meta Quest 3 color passthrough with `plane-detection`, `mesh-detection`, 3D LiDAR scan wave, Spatial Anchor pulse pins, and a desktop 3D Room Sandbox fallback.
- **Anime Powers, Sorcerer Hands & Meta Quest 3 Hand Tracking (25-Joint `XRHand`)**
  - **Dismantle Straight Slice (`/ah/` Two-Hand Middle-Finger Pinch + Flick)**: Pinch thumb + middle finger on **both hands** to charge glowing wind ribbons, then release for a razor-straight cleave blade with a monochrome **Manga Impact Frame** that physically shears 3D mountain tiers, Dojo roofs, and room walls.
  - **Quake Fist (`Closed-Fist Charge` + Starburst)**: Hold a closed fist (or `F` on desktop) to fill the bottom **`CHARGE`** meter, then punch/release to detonate a jagged comic starburst, lightning arcs, and a cel-shaded cartoon fireball with puffy ink-outlined smoke.
  - **Hollow Energy Pinch (Index-Finger Pinch)**: Flick-fire cracking energy orbs that blast cliffs, temple walls, and room surfaces.
  - **Dimensional Portals (Ring-Finger Pinch)**: Open stereoscopic parallax portals anchored to cliffs, dojo walls, or real-world surfaces (with Meta Quest Persistent Anchor support).
  - **Left Palm Face-Up**: Unfurls a 3D interactive **Palm Command Dock** in XR space.
- **Natural Voice Commands & Semantic Room Destruction**
  - Say **"Crack the window"**, **"Destroy my wall"**, **"Destroy my ceiling"**, **"Open portal"**, **"Wind slash"**, **"Wreck everything"**, **"Black hole"**, or **"Restore room"**.
- **Black Hole 360° World Scan & Floating Space Finale**
  - Hold both open palms facing each other (or say **"Black hole"** / press `B`) to sweep a **360° LiDAR scan**, capture a live 360° cubemap snapshot of the island or room, sink the entire 360° world into the singularity, and float inside a 360° cosmic nebula.

## Running Locally & on Meta Quest 3

```bash
npm install
```

### Option A: Desktop Browser Sandbox (HTTP)

```bash
npm run dev
```

Open `http://localhost:5173` in Chrome/Edge/Firefox.
- **Drag** mouse to look 360° · **`WASD`** to walk · **Click** any cliff, Dojo, or wall to fire active power directly along the cursor ray
- Hold & release **`E`** for Straight Dismantle Slice (move mouse horizontally to tilt cut angle) · Hold & release **`F`** for Closed-Fist Quake Charge
- Press **`N`** (`NEW ISLAND`), **`1`** (Crack Window), **`2`** (Destroy Wall), **`3`** (Collapse Ceiling), **`B`** (Black Hole 360° Finale), **`R`** (Restore)

### Option B: Meta Quest 3 over Wi-Fi LAN (HTTPS Required for WebXR)

Meta Quest Browser requires HTTPS for WebXR features on non-localhost origins:

```bash
npm run dev:quest
```

1. Ensure your Quest 3 and computer are on the same Wi-Fi network.
2. Open the printed `https://<your-lan-ip>:5173` URL in **Meta Quest Browser** (accept the local dev certificate once).
3. Run **Settings → Physical Space → Space Setup** on your Quest 3 (or accept the automatic Room Capture prompt inside the session) so real walls, windows, and ceilings lock accurately.

### Option C: Meta Quest 3 via USB-C (`adb reverse`)

```bash
adb reverse tcp:5173 tcp:5173
npm run dev
```

Then open `http://localhost:5173` directly inside **Meta Quest Browser** (localhost is treated as a secure WebXR context without SSL warnings).

## Production Build

```bash
npm run build
```
