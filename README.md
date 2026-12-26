# Destroy XR — Meta Quest 3 Open-World Game, Boss Fight & Room AR WebXR

A **Meta Quest 3 WebXR (`immersive-vr` + `immersive-ar`)** open-world physics destruction game and spatial AR experience built with Three.js, TypeScript, custom GLSL shaders, real bundled CC0 `.glb` models, and WebXR Scene Understanding (`hand-tracking`, `plane-detection`, `mesh-detection`, `anchors`). Explore 6 distinct cel-shaded Domains beneath a live **Intergalactic War**, wield real-physics **Force-Grab & Throw** and recursive multi-chop slicing, interact with articulated villagers, battle the multi-phase **KRONOS-IX · Intergalactic War Titan** Boss, or switch anytime to **My Room (Spatial AR)** passthrough room destruction.

## Live Hosted Experience (HTTPS — Ready for Meta Quest 3 Browser)

Open directly inside **Meta Quest Browser** (or any desktop browser):

- **https://vivchinu.github.io/Destroy-XR-/**

## Key Features

- **Open-World Game Loop & 6 Playable Domains (`DOMAINS 1/6`, `SCORE` & Combo Multiplier)**
  - **Domain I · Sakura Shrine Village**, **Domain II · Whispering Sakura Forest**, **Domain III · Harbor Dock & Sailboat Cove**, **Domain IV · Twin Dragon Mountain Peaks**, **Domain V · Intergalactic Warfront & Obsidian Crater (⚔ Boss Arena)**, and **Domain VI · Celestial Sky-Ruins Sanctuary** floating high in the clouds.
  - Dynamic per-Domain lighting tint, live Score & up to `×8` Combo Multiplier, Domain discovery rewards, and 14 bundled CC0-1.0 stylized `.glb` models (Quaternius CC0) plus a **`+ Drop Sketchfab .GLB`** live model importer.
- **Real Interactive Destruction Physics & Telekinetic Force-Grab (`G` / Fist Grab)**
  - **Structural Domino Collapse**: Slicing, blasting, or ripping out bottom floors, trunks, or pillars topples upper floors, roofs, bridges, and cliff tiers realistically.
  - **Rigid-Body Momentum Collisions**: Flying sliced chunks and hurled objects physically smash into intact buildings, trigger chain-reaction explosions on barrels/plasma cells, swat low-flying enemy drones, and deal **2× Physics Impact + Stagger** to the Boss!
  - **Telekinetic Force-Grab & Throw**: Lift any building chunk, boulder, explosive keg, downed starfighter hull, severed Boss armor plate, or Boss Plasma Meteor with a glowing tether beam and hurl it at high velocity.
- **3D Articulated Hand Mesh, Better Quest 3 Tracking & Strict Hand-Visibility UI Gating**
  - **Full 3D Cel-Shaded Hand Mesh**: Overlays GPU-instanced tapered 3D finger phalanges, sculpted knuckles, manga ink outlines, palm mesh, white cuff, and dark-navy Sorcerer forearm sleeve live onto all 25 WebXR `XRHand` joints (plus stylized Sorcerer gloves on Touch Plus controllers).
  - **Stabilized Tracking**: EMA joint & velocity smoothing, anatomical pose sanity filtering, pinch hysteresis, and 3-frame entry debounce.
  - **Strict Hand-Visibility UI Gating**: When your hand is not shown/tracked (or when `HANDS: OFF` is toggled), **zero hand meshes and zero hand UI** (Left-Palm 3D Command Dock, Right-Hand Status Chip, and Hand Technique Dock) appear; they show smoothly only when your hand is visible.
- **Live Overhead Intergalactic War**
  - Two colossal orbiting Capital Motherships (**Allied Solar Cruiser "Valkyrie"** vs. **Obsidian Void Dreadnought "Oblivion"**) trading cyan and crimson turbolaser salvos across the sky, 14 dogfighting Starfighters & low-altitude Void Skirmisher Drones you can shoot down or slice out of the sky (awarding **Villager Rescue** bonuses!), plus periodic flaming Orbital Drop-Pods.
- **Multi-Phase Boss Fight: `KRONOS-IX · INTERGALACTIC WAR TITAN` (`⚔ BOSS`)**
  - Towering cel-shaded war-mech in **Domain V** featuring 3 escalating phases (Sweeping Orbital Beam, Counterable Plasma Meteors & Drop-Pods, Star-Shatter Overdrive), sliceable orbiting **Aegis Shield Plates** & **Shoulder Cannons** that detach into grab-able physics debris, a **1.5× Plasma Reactor Core** weak point, **2.5× Portal Ambush Crits**, native `<progress>` Boss Health Bar HUD, and instant **Rematch Boss** replay.
- **More Realistic Articulated Interactive People**
  - 14 realistically proportioned articulated humans (torso, shoulders, swinging arms/hands, striding legs/boots, sculpted head/hair/headgear, and expressive calm/panicked anime faces) who turn and wave when you approach, react dynamically with non-overlapping floating speech bubbles, flee nearby chaos, and celebrate when you rescue them or defeat KRONOS-IX.
- **Purposeful Linked Spatial Portals (`A ↔ B`) & Black Hole 360° Space Finale**
  - Walk through linked portals to warp across Domains & up to the Floating Sky-Ruins, fire attacks through portals for **1.45× speed & 2.5× Boss Ambush Crits**, pull sliced debris through Portal A out of Portal B, or trigger the **Black Hole 360° Space Finale** (`B` / opposing palms).

## Running Locally & on Meta Quest 3

```bash
npm install
```

### Option A: Desktop Browser Sandbox (HTTP)

```bash
npm run dev
```

Open `http://localhost:5173` in Chrome/Edge/Firefox.
- **Drag** to look 360° · **`WASD`** + **`Shift`** Dash to explore all 6 Domains · **Click** to use active technique
- Press **`G`** (or select **Force-Grab**) to lift & hurl boulders, barrels, building chunks, or Boss meteors
- Hold & release **`E`** for Triple Cross-Cleave Dismantle · Hold & release **`F`** for Quake Fist · Tap **`⚔ BOSS`** to warp straight into the **KRONOS-IX** Boss Fight!
- Press **`N`** (`NEW WORLD`), **`B`** (Black Hole 360° Finale), **`R`** (Restore), or toggle **`HANDS: ON/OFF`**

### Option B: Meta Quest 3 over Wi-Fi LAN (HTTPS Required for WebXR)

```bash
npm run dev:quest
```

### Option C: Meta Quest 3 via USB-C (`adb reverse`)

```bash
adb reverse tcp:5173 tcp:5173
npm run dev
```

## Production Build

```bash
npm run build
```
