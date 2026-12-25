# Destroy XR — Meta Quest 3 Open-World Anime & Room AR WebXR Experience

A **Meta Quest 3 WebXR (`immersive-vr` + `immersive-ar`)** open-world anime & spatial destruction experience built with Three.js, TypeScript, custom GLSL shaders, real bundled CC0 stylized `.glb` models, and WebXR Scene Understanding (`hand-tracking`, `plane-detection`, `mesh-detection`, `anchors`). Explore 6 discoverable cel-shaded Places across a 160m archipelago, drop in free Sketchfab `.glb` models, use purposeful linked Spatial Portals, or switch with one click to **My Room (Spatial AR)** passthrough room destruction.

## Live Hosted Experience (HTTPS — Ready for Meta Quest 3 Browser)

Open directly inside **Meta Quest Browser** (or any desktop browser):

- **https://vivchinu.github.io/Destroy-XR-/**

## Features

- **160m Stylized Open World & 6 Discoverable Places (`PLACES 1/6`)**
  - **Sakura Shrine Village**, **Whispering Sakura Forest**, **Harbor Dock & Sailboat Cove**, **Twin Dragon Mountain Peaks**, **Obsidian Duel & Training Grounds**, and the elevated **Floating Sky-Ruins Sanctuary** high in the clouds.
  - **14 Free CC0 Stylized `.GLB` Models + Live Sketchfab `.GLB` Importer**: Bundles 14 verified CC0-1.0 stylized models (Quaternius CC0 — cottage, gazebo, market stand, wishing well, wooden cart, bonfire, explosive barrels, crates, dock pier, sailboats, trees, katana, and armored guardian), automatically cel-shaded and multi-chop sliceable, plus a **`+ Drop Sketchfab .GLB`** importer in the `PLACES` menu.
  - **Expressive Stylized Anime People & Interactive Chaos**: 14 roaming villagers, Ronin, sailors, monks, and duelists with calm-to-panicked anime faces, chain-reaction explosive barrels & campfires, sliceable Sakura/Pine trees, and a **shatterable daytime sky dome**.
- **Purposeful Linked Spatial Portals (`Portal A · CYAN` ↔ `Portal B · AMBER`)**
  1. **Walk-Through Open-World Teleportation**: Place linked portals anywhere—or open a Fast-Travel Rift from `PLACES`—and step straight through to warp across regions or up onto the **Floating Sky-Ruins Sanctuary**.
  2. **1.45× Supercharged Combat Redirection**: Fire **Pinch Blasts** or **Dismantle Wind Slashes** into Portal A to launch them supercharged out of Portal B.
  3. **Vortex Debris & Object Transfer**: Loose sliced building chunks, barrels, crates, and warriors pulled into Portal A launch out of Portal B.
- **Overhauled Anime Powers & Meta Quest 3 Hand Tracking**
  - **Recursive Multi-Chop Dismantle (`/ah/` Two-Hand Middle-Finger Pinch + Flick)**: Ring-free stylized GLSL wind-shear charge ribbons, real 3D triangle-plane multi-chop slicing (`MeshSlicer`), and a charged **Triple Cross-Cleave Barrage**.
  - **Quake Fist (`Closed-Fist Charge`)**: 3D shattered Air-Glass Fracture Dome + dual crimson-and-black "Black Flash" lightning arcs + multi-tone cel-shaded cartoon fireball & billowing smoke.
  - **Hollow Pinch Blast (`Index-Finger Pinch`)**: Fingertip 4-point star-snap flash, swirling GLSL twin-polarity plasma core orb with energy tail & crackling arcs, cel-shaded plasma shock dome detonation, and clean pitch-black surface blast spots (zero wireframe/rebar mesh).
  - **Black Hole 360° World Scan & Floating Space Finale**: Hold both open palms facing each other (or press `B`) to 360°-scan and sink the entire world into cosmic space.

## Running Locally & on Meta Quest 3

```bash
npm install
```

### Option A: Desktop Browser Sandbox (HTTP)

```bash
npm run dev
```

Open `http://localhost:5173` in Chrome/Edge/Firefox.
- **Drag** mouse to look 360° · **`WASD`** to explore (hold **`Shift`** for Anime Dash!) · **Click** to slice/blast/open portals directly along the cursor ray
- Open **`PLACES`** in the top bar to discover landmarks, open Fast-Travel Portals, warp to the Floating Sky-Ruins Sanctuary, or drop in a free Sketchfab `.glb`
- Hold & release **`E`** for Triple Cross-Cleave Dismantle · Hold & release **`F`** for Quake Fist · Press **`N`** (`NEW ISLAND`), **`B`** (Black Hole 360° Finale), **`R`** (Restore)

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
