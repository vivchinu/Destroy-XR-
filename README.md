# Destroy XR — Meta Quest 3 WebXR Spatial Destruction Experience

A **Meta Quest 3 WebXR Mixed Reality (`immersive-ar`)** experience built with Three.js, TypeScript, and WebXR Scene Understanding (`hand-tracking`, `plane-detection`, `mesh-detection`, `anchors`). Includes a full interactive **3D Architectural Room Sandbox** so you can also preview and test every feature on desktop browsers.

## Live Hosted Experience (HTTPS — Ready for Meta Quest 3 Browser)

Open directly inside **Meta Quest Browser** (or any desktop browser):

- **https://vivchinu.github.io/Destroy-XR-/**

## Features

- **Meta Quest 3 Hand Tracking (25-Joint `XRHand`) & Spatial Anchors**
  - **Index-Finger Pinch**: Shoot kinetic energy pulses that blast material-specific fractures into walls, windows, ceilings, floors, and furniture.
  - **Fist Grab ("Rack Things Out")**: Rip chunks directly off walls/furniture, grab loose debris or studio props, and hurl them across the room.
  - **Ring-Finger Pinch**: Open stereoscopic parallax **Dimensional Portals** anchored to real-world surfaces (with Meta Quest Persistent Anchor support).
  - **Two-Hand Middle-Finger Pinch + Flick (`/ah/` Wind Cleave Slash)**: Pinch thumb + middle finger on **both hands simultaneously** to charge swirling vacuum wind ribbons between your hands, then flick/release to launch a razor crescent Wind Slash blade that cuts across multiple walls, windows, and ceilings at once.
  - **Left Palm Face-Up**: Unfurls a 3D interactive **Palm Command Dock** in MR space (poke buttons with your right index finger).
- **Natural Voice Commands & Semantic Surface Destruction**
  - Say **"Crack the window"** → spiderweb glass fractures + falling refractive glass shards.
  - Say **"Destroy my wall"** → stereoscopic parallax broken-concrete depth cavities + tumbling rubble.
  - Say **"Destroy my ceiling"** → overhead slab collapse opening into a twilight starfield + cascading plaster debris.
  - Say **"Open portal"**, **"Wind slash"**, **"Wreck everything"**, **"Black hole"**, or **"Restore room"**.
- **Black Hole 360° Room Scan & Floating Space Finale**
  - Hold both open palms facing each other (or say **"Black hole"** / press `B`) to ignite a gravitational singularity with a relativistic accretion disk.
  - Sweeps a **360° LiDAR scan wave** across your room, captures a live 360° panoramic room snapshot (via `CubeCamera` + optional `getUserMedia` camera blend), spirals all debris & portals inward, and **sinks your entire 360° room sphere** into the singularity.
  - Leaves you peacefully **floating inside a 360° cosmic nebula world** surrounded by weightless room echoes — with a one-tap / spoken **"Restore room"** reset.

## Running Locally & on Meta Quest 3

```bash
npm install
```

### Option A: Desktop 3D Room Sandbox (HTTP)

```bash
npm run dev
```

Open `http://localhost:5173` in Chrome/Edge/Firefox.
- **Drag** mouse to look 360° · **`WASD`** to walk · **Click** to fire active power
- Hold & release **`E`** for the Two-Hand Middle-Finger Wind Slash
- Press **`1`** (Crack Window), **`2`** (Destroy Wall), **`3`** (Collapse Ceiling), **`B`** (Black Hole 360° Finale), **`R`** (Restore Room)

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
