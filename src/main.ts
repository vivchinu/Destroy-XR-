import './styles/main.css';
import * as THREE from 'three';

import { SoundEngine } from './audio/SoundEngine';
import { XRSessionManager } from './xr/XRSessionManager';
import { SpatialAnchorManager } from './xr/SpatialAnchorManager';
import { RoomUnderstanding } from './xr/RoomUnderstanding';
import { HandGestureTracker } from './xr/HandGestureTracker';
import { AnimeIslandWorld } from './world/AnimeIslandWorld';
import { DestructionSystem } from './effects/DestructionSystem';
import { PortalSystem } from './effects/PortalSystem';
import { WindSlashSystem } from './effects/WindSlashSystem';
import { AnimeVFXSystem } from './effects/AnimeVFXSystem';
import { BlackHoleFinale } from './effects/BlackHoleFinale';
import { VoiceCommandEngine, type VoiceIntent } from './ui/VoiceCommandEngine';
import { SpatialDiegeticUI, type WristActionId } from './ui/SpatialDiegeticUI';
import { OnboardingUI } from './ui/OnboardingUI';
import { DesktopSimulator } from './sim/DesktopSimulator';
import type { OnboardingProgress, PowerMode, QuestXRFrame, RoomSurface, SemanticSurfaceType, WorldArena } from './types/xr';

const _camPos = new THREE.Vector3();
const _camDir = new THREE.Vector3();
const _rightVec = new THREE.Vector3();
const _jitter = new THREE.Vector3();

class DestroyXRApp {
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private clock = new THREE.Clock();

  private sound: SoundEngine;
  private xrManager: XRSessionManager;
  private anchors: SpatialAnchorManager;
  private room: RoomUnderstanding;
  private island: AnimeIslandWorld;
  private hands: HandGestureTracker;
  private destruction: DestructionSystem;
  private portals: PortalSystem;
  private windSlash: WindSlashSystem;
  private animeVFX: AnimeVFXSystem;
  private blackHole: BlackHoleFinale;
  private voice: VoiceCommandEngine;
  private spatialUI: SpatialDiegeticUI;
  private ui: OnboardingUI;
  private simulator: DesktopSimulator;

  private arena: WorldArena = 'anime-island';
  private isInActiveExperience = false;
  private handControlEnabled = true;
  private desktopGrabHolding = false;
  private lastAimUpdate = 0;
  private lastAnchorCount = -1;
  private xrCageTimeout: number | null = null;
  private currentMode: PowerMode = 'wind-slash';

  // Quest 3 Closed-Fist Quake Charge tracking (in Anime Island VR & AR!)
  private xrFistChargeTime = 0;
  private xrFistChargingSide: 'left' | 'right' | null = null;

  private sunLight!: THREE.DirectionalLight;

  private progress: OnboardingProgress = {
    roomLocked: true,
    surfaceDamaged: false,
    portalOpened: false,
    windSlashed: false,
    blackHoleTriggered: false
  };

  constructor() {
    const canvas = document.getElementById('xr-canvas') as HTMLCanvasElement;

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance'
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    // Transparent clear color stays mandatory for Meta Quest 3 Color Passthrough!
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.xr.enabled = true;
    if (typeof this.renderer.xr.setFoveation === 'function') {
      this.renderer.xr.setFoveation(0.5);
    }

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(
      68,
      window.innerWidth / window.innerHeight,
      0.05,
      120
    );
    this.scene.add(this.camera);

    this.setupLighting();

    // Instantiate core XR + dual-arena subsystems
    this.sound = new SoundEngine();
    this.xrManager = new XRSessionManager();
    this.anchors = new SpatialAnchorManager(this.scene);
    this.room = new RoomUnderstanding(this.scene);
    this.island = new AnimeIslandWorld(this.scene);
    this.hands = new HandGestureTracker(this.scene);
    this.destruction = new DestructionSystem(this.scene, this.room, this.anchors, this.sound);
    this.portals = new PortalSystem(this.scene, this.anchors, this.sound);
    this.windSlash = new WindSlashSystem(this.scene, this.room, this.destruction, this.sound);
    this.animeVFX = new AnimeVFXSystem(this.scene, this.camera, this.sound);
    this.blackHole = new BlackHoleFinale(this.scene, this.room, this.anchors, this.sound);
    this.voice = new VoiceCommandEngine();
    this.spatialUI = new SpatialDiegeticUI(this.scene);

    // Default to the vibrant Cel-Shaded Anime Island!
    this.applyArenaVisibility('anime-island');

    // Pre-compile all custom GLSL shaders on boot -> ZERO first-hit stutter!
    this.destruction.warmUp(this.renderer, this.scene, this.camera);
    this.windSlash.warmUp(this.renderer, this.scene, this.camera);
    this.portals.warmUp(this.renderer, this.scene, this.camera);
    this.animeVFX.warmUp(this.renderer, this.scene, this.camera);

    // Desktop & Quest-2D Anime Sorcerer Hand Simulator
    this.simulator = new DesktopSimulator(canvas, this.camera, {
      onFirePrimary: (origin, dir, mode) => this.handleDesktopPrimaryAction(origin, dir, mode),
      onWindCharge: (active, ratio, mid, span, aimDir) => {
        this.windSlash.setChargeState(active, ratio, mid, span, aimDir);
        this.ui.setChargeMeter(active, ratio, 'DISMANTLE');
      },
      onWindSlash: (origin, dir, axis, power) => {
        this.launchAnimeDismantle(origin, dir, axis, power);
      },
      onQuakeCharge: (active, ratio, pos) => {
        this.animeVFX.setQuakeChargeVisual(active, ratio, pos);
        this.ui.setChargeMeter(active, ratio, 'CHARGE');
      },
      onQuakeRelease: (origin, dir, power) => {
        this.unleashQuakeBurst(origin, dir, power);
      },
      onGrabToggle: (origin, dir) => this.handleDesktopGrab(origin, dir),
      onTriggerBlackHole: (pos) => this.igniteBlackHole(pos),
      onQuickCommand: (cmd) => {
        if (cmd === 'new-island') {
          this.regenerateOrRestore();
        } else {
          this.executeSemanticAction(cmd);
        }
      }
    });
    this.simulator.setEnabled(false);

    // Reel-Inspired Minimalist Anime HUD
    this.ui = new OnboardingUI({
      onEnterXR: (opts) => void this.launchWebXR(opts),
      onEnterSandbox: (opts) => void this.launchExperience(opts),
      onSelectMode: (mode) => this.handleModeSelect(mode),
      onToggleArena: () => this.toggleArena(),
      onToggleHands: () => {
        this.handControlEnabled = !this.handControlEnabled;
        this.simulator.setHandControlVisible(this.handControlEnabled);
        this.hands.handsGroup.visible = this.handControlEnabled;
        this.notify(this.handControlEnabled ? 'Hand Control enabled.' : 'Hand Control hidden.');
        return this.handControlEnabled;
      },
      onNewIslandOrRestore: () => this.regenerateOrRestore(),
      onSemanticCommand: (cmd) => this.executeSemanticAction(cmd),
      onToggleVoice: () => this.toggleVoiceListening(),
      onToggleMute: () => {
        const nextMuted = !this.sound.isMuted();
        this.sound.setMuted(nextMuted);
        this.ui.setMuteState(nextMuted);
      }
    });

    window.addEventListener('resize', this.handleResize);
    void this.initializeCapabilities();
    this.renderer.setAnimationLoop(this.renderLoop);
  }

  private setupLighting(): void {
    const ambient = new THREE.AmbientLight(0xebf4ff, 0.72);
    this.scene.add(ambient);

    const hemi = new THREE.HemisphereLight(0xd9f0ff, 0x3b4a36, 1.15);
    this.scene.add(hemi);

    // Crisp cel-shading anime sunlight key light
    this.sunLight = new THREE.DirectionalLight(0xfff4d9, 1.65);
    this.sunLight.position.set(16, 26, 12);
    this.scene.add(this.sunLight);

    // Warm interior studio cove light (for Room Sandbox mode)
    const coveLight = new THREE.PointLight(0xffe1b8, 2.4, 14, 1.3);
    coveLight.position.set(0, 2.7, 0.25);
    this.scene.add(coveLight);
  }

  private applyArenaVisibility(arena: WorldArena, resetCamera = true): void {
    this.arena = arena;
    const isIsland = arena === 'anime-island';
    this.island.setVisible(isIsland);
    this.room.roomGroup.visible = !isIsland;
    this.anchors.showPulseRings = !isIsland;
    this.sunLight.intensity = isIsland ? 1.75 : 0.65;
    if (this.simulator && resetCamera) {
      this.simulator.setOpenIslandMode(isIsland);
    }
  }

  private toggleArena(): void {
    if (this.blackHole.stage !== 'idle') {
      this.restoreEntireWorld();
    }
    const next: WorldArena = this.arena === 'anime-island' ? 'room-ar' : 'anime-island';
    this.destruction.clearAll();
    this.portals.clearAll();
    this.windSlash.clearAll();
    this.animeVFX.clearAll();
    this.applyArenaVisibility(next, true);
    this.ui.setArenaUI(next);
    this.ui.updateProgress(this.progress, next);

    if (next === 'room-ar') {
      this.camera.getWorldPosition(_camPos);
      this.room.triggerScanPulse(2.0, _camPos);
      this.sound.playScanPulse();
      this.notify('Switched to MY ROOM (Spatial AR) — crack windows, walls, or ceiling!');
    } else {
      this.notify('Switched to ANIME ISLAND — slice cliffs & Japanese Dojo!');
    }
  }

  private regenerateOrRestore(): void {
    this.sound.unlock();
    const isRoom = this.arena === 'room-ar';
    this.blackHole.reset(isRoom);
    this.destruction.clearAll();
    this.destruction.setBreachesVisible(true);
    this.portals.clearAll();
    this.windSlash.clearAll();
    this.animeVFX.clearAll();
    this.hands.resetBlackHoleLock();
    this.desktopGrabHolding = false;
    this.ui.setFinaleBannerVisible(false);
    this.ui.setChargeMeter(false, 0);
    this.spatialUI.setFinalePlaqueVisible(false);

    if (!isRoom) {
      const seed = this.island.regenerateIsland();
      this.applyArenaVisibility('anime-island', false);
      this.sound.playScanPulse();
      this.notify(`Generated New Anime Island #${seed} — cliffs, dojo & valley refreshed!`);
    } else {
      this.room.restoreRoom();
      this.applyArenaVisibility('room-ar', false);
      this.camera.getWorldPosition(_camPos);
      this.room.triggerScanPulse(1.8, _camPos);
      this.sound.playScanPulse();
      this.notify('Room restored — all walls, window & spatial anchors reset.');
    }
  }

  private raycastActiveWorld = (
    origin: THREE.Vector3,
    direction: THREE.Vector3,
    maxDist = 44
  ): { surface: RoomSurface; point: THREE.Vector3; normal: THREE.Vector3; distance: number } | null => {
    if (this.arena === 'anime-island') {
      return this.island.raycastSurfaces(origin, direction, maxDist);
    }
    return this.room.raycastSurfaces(origin, direction, Math.min(maxDist, 16));
  };

  private async initializeCapabilities(): Promise<void> {
    const caps = await this.xrManager.probeCapabilities();
    this.ui.applyCapabilities(caps);
  }

  private async launchWebXR(options: { enableVoice: boolean; enableCamera: boolean }): Promise<void> {
    this.sound.unlock();

    if (options.enableCamera) {
      const ok = await this.blackHole.enableLiveCameraScan();
      if (!ok) {
        this.ui.showToast('Camera unavailable — using 360° spatial cubemap capture.');
      }
    }

    const preferredMode = this.arena === 'anime-island' ? 'immersive-vr' : 'immersive-ar';
    const started = await this.xrManager.startSession(
      this.renderer,
      {
        onSessionStart: (session, isAR) => {
          this.isInActiveExperience = true;
          this.simulator.setEnabled(false);

          if (isAR) {
            this.applyArenaVisibility('room-ar');
            this.room.setPassthroughMode(true);
            this.anchors.lockRoomOrigin(this.room.roomGroup);
          } else {
            this.applyArenaVisibility('anime-island');
            this.room.setPassthroughMode(false);
          }
          this.ui.enterActiveView(this.arena);

          if (isAR) {
            void this.anchors.restoreSavedAnchors(session, (kind, anchor) => {
              if (kind === 'portal') {
                const portalObj = this.portals.spawnPortal(
                  new THREE.Vector3(0, 1.4, -2),
                  new THREE.Vector3(0, 0, 1),
                  0.68,
                  false
                );
                this.anchors.attachRestoredAnchor(portalObj, 'portal', anchor);
              }
            });

            this.xrCageTimeout = window.setTimeout(() => {
              if (this.room.getRealXRSurfaceCount() === 0) {
                this.room.activateVirtualCageInAR();
                this.notify('Virtual spatial room cage active — slice walls, window, or ceiling!');
              }
            }, 6000);
          }

          window.setTimeout(() => {
            this.spatialUI.showXROnboarding(this.progress, this.camera);
          }, 700);

          if (options.enableVoice) {
            this.startVoiceListening();
          }
        },
        onSessionEnd: () => {
          if (this.xrCageTimeout !== null) {
            window.clearTimeout(this.xrCageTimeout);
            this.xrCageTimeout = null;
          }
          this.spatialUI.hideXROnboarding();
          this.room.setPassthroughMode(false);
          this.simulator.setEnabled(this.isInActiveExperience);
          this.ui.showLaunchView('WebXR session ended — continue on Anime Island or re-enter Quest 3.');
          this.isInActiveExperience = false;
        },
        onStatus: (msg) => {
          this.ui.setLaunchStatus(msg);
          this.notify(msg);
        }
      },
      preferredMode
    );

    if (!started) {
      await this.launchExperience(options);
    }
  }

  private async launchExperience(options: { enableVoice: boolean; enableCamera: boolean }): Promise<void> {
    this.sound.unlock();
    this.isInActiveExperience = true;
    this.applyArenaVisibility(this.arena);
    this.anchors.lockRoomOrigin(this.arena === 'anime-island' ? this.island.islandGroup : this.room.roomGroup);
    this.simulator.setEnabled(true);
    this.simulator.setMode(this.currentMode);
    this.ui.enterActiveView(this.arena);
    this.ui.setActiveMode(this.currentMode);
    this.ui.updateProgress(this.progress, this.arena);

    if (options.enableCamera) {
      const ok = await this.blackHole.enableLiveCameraScan();
      if (ok) this.notify('360° live camera blend armed for Black Hole Finale.');
    }
    if (options.enableVoice && this.voice.isSupported()) {
      this.startVoiceListening();
    }

    this.notify('Anime Island live! Click or hold E for Straight Dismantle Slice · Hold F for Quake Fist!');
  }

  private handleModeSelect(mode: PowerMode): void {
    const wasSame = this.currentMode === mode;
    this.currentMode = mode;
    this.simulator.setMode(mode);

    if (mode === 'wind-slash') {
      if (wasSame) this.simulator.triggerChoreographedWindSlash();
      else this.notify('Dismantle armed — click to slice or hold E & tilt mouse for custom straight cuts.');
    } else if (mode === 'quake') {
      if (wasSame) this.simulator.triggerChoreographedQuake();
      else this.notify('Quake Fist armed — hold F (or click) to charge & unleash Manga Starburst!');
    } else if (mode === 'black-hole') {
      if (wasSame) this.igniteBlackHole(this.simulator.getAimPoint(2.6));
      else this.notify('Black Hole 360° armed — click anywhere (or press B) to scan & sink the world.');
    } else if (mode === 'portal') {
      this.notify('Spatial Portal armed — click any cliff, dojo wall, or room surface.');
    } else {
      this.notify('Hollow Pinch armed — click to launch cracking energy orbs into cliffs & walls!');
    }
  }

  /**
   * Fires the razor-straight Dismantle Wind Slice + single-beat Monochrome Manga Impact Frame!
   * Holding a strong charge (power >= 0.84) unleashes a 3-slash Cross-Cleave Multi-Chop Barrage!
   */
  private launchAnimeDismantle(
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    bladeAxis: THREE.Vector3,
    power: number
  ): void {
    const comboBarrage = power >= 0.84;
    this.windSlash.launchSlash(origin, dir, bladeAxis, power, comboBarrage);
    const slashAngle = Math.atan2(bladeAxis.y, bladeAxis.x);
    this.animeVFX.triggerImpactFrame(slashAngle, comboBarrage ? 0xff1e56 : 0xff245c);
    this.markProgress(
      'windSlashed',
      comboBarrage ? 'Triple Cross-Cleave Multi-Chop Barrage!' : 'Dismantle Straight Slice unleashed!'
    );
  }

  /**
   * Unleashes Closed-Fist Quake Starburst + Cel-Shaded Cartoon Fireball + radial
   * village/mountain chaos + clean pitch-black ground scorch spot (or shatters the sky!).
   */
  private unleashQuakeBurst(origin: THREE.Vector3, dir: THREE.Vector3, power: number): void {
    const hit = this.raycastActiveWorld(origin, dir, 42);

    // Shooting/punching upward into the open sky -> SHATTER THE SKY DOME!
    if (this.arena === 'anime-island' && !hit && dir.y > 0.14) {
      const skyPos = origin.clone().addScaledVector(dir, 14.5);
      this.animeVFX.spawnQuakeBurst(skyPos, this.camera, power, true);
      const count = this.island.fractureSky(dir, null, 'shatter', power, origin);
      this.markProgress('surfaceDamaged', `Quake Fist shattered the sky (#${count}) — sky shards raining down!`);
      return;
    }

    const impactPos = hit
      ? hit.point.clone()
      : origin.clone().addScaledVector(dir, this.arena === 'anime-island' ? 11.5 : 2.6);

    this.animeVFX.spawnQuakeBurst(impactPos, this.camera, power, true);
    this.destruction.spawnExplosionRubble(impactPos, Math.round(24 + power * 18), 0xff4e2a);

    if (this.arena === 'anime-island') {
      // Leave a clean pitch-black charred blast spot on the ground below the impact (ZERO mesh!)
      const groundPos = new THREE.Vector3(impactPos.x, 0.024, impactPos.z);
      this.destruction.spawnBlackSurfaceSpot(groundPos, new THREE.Vector3(0, 1, 0), 1.05 + power * 0.65);

      const blasted = this.island.applyRadialExplosion(impactPos, 6.2 + power * 4.5, 10.5 + power * 5.5);
      this.markProgress(
        'surfaceDamaged',
        blasted > 0 ? `Quake Fist blasted ${blasted} village & mountain pieces!` : 'Quake Fist shockwave scorched the valley!'
      );
    } else if (hit) {
      this.destruction.damageSurface(hit.surface, hit.point, hit.normal, 1.35);
      this.markProgress('surfaceDamaged', `Quake Fist shattered ${hit.surface.label}!`);
    } else {
      this.markProgress('surfaceDamaged', 'Quake Fist air-shatter shockwave!');
    }
  }

  private handleDesktopPrimaryAction(origin: THREE.Vector3, dir: THREE.Vector3, mode: PowerMode): void {
    if (this.blackHole.stage !== 'idle') return;
    if (mode === 'portal') {
      this.openPortalAlongRay(origin, dir);
      return;
    }
    if (mode === 'shoot') {
      this.animeVFX.launchHollowOrb(origin, dir, 1.0);
      this.simulator.addImpactImpulse(0.32);
      return;
    }
    this.destruction.fireProjectile(origin, dir);
    this.simulator.addImpactImpulse(0.24);
  }

  private handleDesktopGrab(origin: THREE.Vector3, dir: THREE.Vector3): void {
    if (this.blackHole.stage !== 'idle') return;
    if (!this.desktopGrabHolding) {
      const grabbed = this.destruction.startGrab(origin, dir, 'right');
      if (grabbed) {
        this.desktopGrabHolding = true;
        this.simulator.addImpactImpulse(0.22);
        this.markProgress('surfaceDamaged', 'Ripped chunk loose — click again to hurl it!');
      }
    } else {
      const throwVel = dir.clone().multiplyScalar(6.5).add(new THREE.Vector3(0, 1.2, 0));
      this.destruction.releaseGrab(throwVel, 'right');
      this.desktopGrabHolding = false;
      this.notify('Chunk hurled!');
    }
  }

  private openPortalAlongRay(origin: THREE.Vector3, dir: THREE.Vector3): void {
    if (this.blackHole.stage !== 'idle') return;
    const hit = this.raycastActiveWorld(origin, dir, 36);
    if (hit) {
      const radius = this.arena === 'anime-island' ? 1.45 : 0.72;
      this.portals.spawnPortal(hit.point, hit.normal, radius, true);
      this.simulator.addImpactImpulse(0.32);
      this.markProgress('portalOpened', `Spatial Portal anchored on ${hit.surface.label}.`);
    } else {
      const pos = origin.clone().addScaledVector(dir.clone().normalize(), 3.2);
      const normal = dir.clone().normalize().negate();
      this.portals.spawnPortal(pos, normal, 0.9, true);
      this.markProgress('portalOpened', 'Spatial Portal anchored in mid-air.');
    }
  }

  private executeSemanticAction(action: VoiceIntent | WristActionId): void {
    this.sound.unlock();

    if (action === 'restore-room') {
      this.restoreEntireWorld();
      return;
    }

    if (action === 'rescan-room') {
      this.camera.getWorldPosition(_camPos);
      this.room.triggerScanPulse(2.6, _camPos);
      this.sound.playScanPulse();
      const s = this.room.getSemanticSummary();
      this.notify(
        `3D LiDAR Room Scan — ${s.walls} walls · ${s.windows} windows · ${s.ceilings} ceiling locked.`
      );
      void this.xrManager.triggerManualRoomCapture((msg) => this.notify(msg));
      return;
    }

    if (action === 'black-hole') {
      this.camera.getWorldPosition(_camPos);
      _camDir.set(0, 0, -1).applyQuaternion(this.camera.quaternion).normalize();
      this.igniteBlackHole(_camPos.clone().addScaledVector(_camDir, this.arena === 'anime-island' ? 4.2 : 1.8));
      return;
    }

    if (this.blackHole.stage !== 'idle') {
      this.notify('Inside the 360° Cosmic Finale — say "Restore room" or tap Restore.');
      return;
    }

    if (action === 'wind-slash') {
      if (this.xrManager.isActive()) {
        this.camera.getWorldPosition(_camPos);
        _camDir.set(0, 0, -1).applyQuaternion(this.camera.quaternion).normalize();
        _rightVec.set(1, 0.22, 0).applyQuaternion(this.camera.quaternion).normalize();
        this.launchAnimeDismantle(_camPos.clone().addScaledVector(_camDir, 0.65), _camDir.clone(), _rightVec.clone(), 1.0);
      } else {
        this.simulator.triggerChoreographedWindSlash();
      }
      return;
    }

    if (action === 'open-portal') {
      this.camera.getWorldPosition(_camPos);
      _camDir.set(0, 0, -1).applyQuaternion(this.camera.quaternion).normalize();
      this.openPortalAlongRay(_camPos.clone(), _camDir.clone());
      return;
    }

    if (action === 'wreck-room') {
      this.camera.getWorldPosition(_camPos);
      _camDir.set(0, 0, -1).applyQuaternion(this.camera.quaternion).normalize();
      this.unleashQuakeBurst(_camPos.clone(), _camDir.clone(), 1.0);
      return;
    }

    const map: Partial<Record<VoiceIntent | WristActionId, SemanticSurfaceType>> = {
      'crack-window': 'window',
      'destroy-wall': 'wall',
      'destroy-ceiling': 'ceiling',
      'destroy-floor': 'floor'
    };
    const targetType = map[action];
    if (targetType) {
      this.triggerSemanticSurfaceDamage(targetType, 1.15);
    }
  }

  private triggerSemanticSurfaceDamage(targetType: SemanticSurfaceType, intensity: number): void {
    const match =
      this.arena === 'anime-island'
        ? this.island.findSurfaceByIntent(targetType, this.camera)
        : this.room.findSurfaceByIntent(targetType, this.camera);
    if (!match) {
      this.notify(`No ${targetType} surface detected yet.`);
      return;
    }

    _jitter.set(
      (Math.random() - 0.5) * Math.min(0.85, match.surface.width * 0.35),
      (Math.random() - 0.5) * Math.min(0.55, match.surface.height * 0.3),
      (Math.random() - 0.5) * 0.18
    );
    _jitter.addScaledVector(match.hitNormal, -_jitter.dot(match.hitNormal));
    const impactPoint = match.hitPoint.clone().add(_jitter);

    this.destruction.damageSurface(match.surface, impactPoint, match.hitNormal, intensity);
    if (this.arena === 'anime-island') {
      this.island.applyRadialExplosion(impactPoint, 3.5, 6.5);
    }
    this.simulator.addImpactImpulse(0.45);
    this.hands.pulseHaptics('both', 0.72, 90);
    this.markProgress('surfaceDamaged', `Shattered ${match.surface.label}!`);
  }

  private igniteBlackHole(position: THREE.Vector3): void {
    if (this.blackHole.stage !== 'idle') return;
    this.desktopGrabHolding = false;
    this.ui.setChargeMeter(false, 0);
    this.simulator.addImpactImpulse(0.85);
    this.markProgress('blackHoleTriggered', 'Black Hole 360° Singularity ignited!');
    this.spatialUI.hideXROnboarding();

    this.blackHole.trigger(position, {
      onStageChange: (stage, message) => {
        this.notify(message, 4800);
        if (stage === 'collapsing') {
          this.destruction.setBreachesVisible(false);
          this.island.setVisible(false);
        } else if (stage === 'finale') {
          this.destruction.setBreachesVisible(false);
          this.island.setVisible(false);
          this.ui.setFinaleBannerVisible(!this.xrManager.isActive());
          this.spatialUI.setFinalePlaqueVisible(this.xrManager.isActive(), this.camera);
        }
      }
    });
  }

  private restoreEntireWorld(): void {
    const isRoom = this.arena === 'room-ar';
    this.blackHole.reset(isRoom);
    this.destruction.clearAll();
    this.destruction.setBreachesVisible(true);
    this.portals.clearAll();
    this.windSlash.clearAll();
    this.animeVFX.clearAll();
    this.hands.resetBlackHoleLock();
    this.desktopGrabHolding = false;
    this.ui.setFinaleBannerVisible(false);
    this.ui.setChargeMeter(false, 0);
    this.spatialUI.setFinalePlaqueVisible(false);

    if (!isRoom) {
      this.island.restoreIsland();
      this.applyArenaVisibility('anime-island', false);
    } else {
      this.room.restoreRoom();
      this.applyArenaVisibility('room-ar', false);
      this.camera.getWorldPosition(_camPos);
      this.room.triggerScanPulse(1.6, _camPos);
    }
    this.sound.playScanPulse();
    this.notify('World restored!');
  }

  private startVoiceListening(): void {
    this.voice.start({
      onCommand: (intent, transcript) => {
        this.notify(`Voice: "${transcript}"`);
        this.executeSemanticAction(intent);
      },
      onTranscript: (text) => {
        if (text.length > 2) this.ui.showToast(`Heard: "${text}"`, 1400);
      },
      onStateChange: (listening, statusText) => {
        this.ui.setVoiceState(listening);
        if (statusText) this.ui.showToast(statusText, 2200);
      }
    });
  }

  private toggleVoiceListening(): void {
    this.sound.unlock();
    this.voice.toggle({
      onCommand: (intent, transcript) => {
        this.notify(`Voice: "${transcript}"`);
        this.executeSemanticAction(intent);
      },
      onTranscript: (text) => {
        if (text.length > 2) this.ui.showToast(`Heard: "${text}"`, 1400);
      },
      onStateChange: (listening, statusText) => {
        this.ui.setVoiceState(listening);
        if (statusText) this.ui.showToast(statusText, 2200);
      }
    });
  }

  private markProgress(key: keyof OnboardingProgress, toastMsg: string): void {
    if (!this.progress[key]) {
      this.progress[key] = true;
      this.ui.updateProgress(this.progress, this.arena);
      this.spatialUI.updateOnboardingProgress(this.progress, toastMsg);
    }
    this.notify(toastMsg);
  }

  private notify(message: string, durationMs = 2800): void {
    this.ui.showToast(message, durationMs);
    this.spatialUI.updateOnboardingProgress(this.progress, message);
  }

  private handleResize = (): void => {
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(window.innerWidth, window.innerHeight);
  };

  private renderLoop = (_timestamp: number, xrFrame?: XRFrame): void => {
    const dt = Math.min(0.05, this.clock.getDelta());
    const elapsed = this.clock.elapsedTime;
    const isXR = this.renderer.xr.isPresenting;
    const activeCam = isXR ? this.renderer.xr.getCamera() : this.camera;
    const frame = (xrFrame as QuestXRFrame | undefined) ?? null;
    const refSpace = isXR ? this.renderer.xr.getReferenceSpace() : null;

    if (!this.isInActiveExperience && !isXR) {
      if (this.arena === 'anime-island') {
        this.camera.position.set(
          Math.sin(elapsed * 0.16) * 1.1,
          2.1 + Math.sin(elapsed * 0.35) * 0.12,
          2.6 + Math.cos(elapsed * 0.16) * 0.5
        );
        this.camera.lookAt(0, 2.4, -12.5);
      } else {
        this.camera.position.set(
          Math.sin(elapsed * 0.22) * 0.42,
          1.56 + Math.sin(elapsed * 0.4) * 0.035,
          1.28 + Math.cos(elapsed * 0.22) * 0.18
        );
        this.camera.lookAt(0, 1.5, -2.5);
      }
    }

    activeCam.getWorldPosition(_camPos);

    // 1. Update Room Scan, Quest planes, meshes & Spatial Anchors
    this.room.updateFromXRFrame(frame, refSpace, dt, elapsed, _camPos);
    if (isXR && this.arena === 'room-ar') {
      this.xrManager.maybeInitiateRoomCapture(this.room.getRealXRSurfaceCount(), (msg) =>
        this.notify(msg)
      );
    }
    this.anchors.update(frame, refSpace, dt);

    // 2. Track 25-joint Meta Quest 3 hands & fire Anime + Room gestures
    this.hands.update(frame, refSpace, activeCam, dt, {
      onIndexShoot: (origin, dir) => {
        if (this.blackHole.stage !== 'idle') return;
        this.animeVFX.launchHollowOrb(origin, dir, 1.0);
      },
      onPortalPinch: (origin, dir) => {
        this.openPortalAlongRay(origin, dir);
      },
      onGrabStart: (handPos, dir, side) => {
        if (this.blackHole.stage !== 'idle') return;
        // On Anime Island, closing your fist charges Whitebeard Quake Fist!
        if (this.arena === 'anime-island') {
          this.xrFistChargingSide = side;
          this.xrFistChargeTime = 0;
          return;
        }
        const ok = this.destruction.startGrab(handPos, dir, side);
        if (ok) {
          this.markProgress('surfaceDamaged', 'Ripped chunk — swing & release to hurl!');
        } else {
          this.xrFistChargingSide = side;
          this.xrFistChargeTime = 0;
        }
      },
      onGrabMove: (handPos, _vel, side) => {
        if (this.xrFistChargingSide === side) {
          this.xrFistChargeTime = Math.min(1.4, this.xrFistChargeTime + dt);
          const ratio = Math.min(1, this.xrFistChargeTime / 0.72);
          this.animeVFX.setQuakeChargeVisual(true, ratio, handPos);
          return;
        }
        this.destruction.moveGrab(handPos, side);
      },
      onGrabRelease: (handPos, vel, side) => {
        if (this.xrFistChargingSide === side) {
          const power = Math.min(1, Math.max(0.5, this.xrFistChargeTime / 0.72));
          this.animeVFX.setQuakeChargeVisual(false, 0, handPos);
          this.xrFistChargingSide = null;
          if (this.xrFistChargeTime >= 0.25) {
            const punchDir =
              vel.lengthSq() > 0.35
                ? vel.clone().normalize()
                : this.hands.frameState[side].aimDirection.clone();
            this.unleashQuakeBurst(handPos, punchDir, power);
          }
          this.xrFistChargeTime = 0;
          return;
        }
        this.destruction.releaseGrab(vel, side);
      },
      onWindChargeUpdate: (active, charge, mid, span, aimDir) => {
        if (this.blackHole.stage !== 'idle') return;
        this.windSlash.setChargeState(active, charge, mid, span, aimDir);
      },
      onWindSlashRelease: (origin, dir, axis, power) => {
        if (this.blackHole.stage !== 'idle') return;
        this.launchAnimeDismantle(origin, dir, axis, power);
      },
      onBlackHoleCharge: (progress, center) => {
        this.blackHole.updateChargePreview(progress, center);
      },
      onBlackHoleTrigger: (center) => {
        this.igniteBlackHole(center);
      }
    });

    // 3. Desktop simulator look, walk, anime Sorcerer arms & 3D surface reticle
    if (!isXR && this.isInActiveExperience) {
      this.simulator.update(dt, elapsed, this.blackHole.stage === 'finale');
      if (this.desktopGrabHolding) {
        this.destruction.moveGrab(this.simulator.getAimPoint(1.15), 'right');
      }

      if (elapsed - this.lastAimUpdate > 0.06) {
        this.lastAimUpdate = elapsed;
        if (this.blackHole.stage === 'finale') {
          this.ui.setTargetReadout('360° COSMIC VOID · ZERO-GRAVITY');
          this.room.updateSurfaceReticle(null, this.currentMode, elapsed);
        } else {
          this.camera.getWorldPosition(_camPos);
          _camDir.set(0, 0, -1).applyQuaternion(this.camera.quaternion).normalize();
          const hit = this.raycastActiveWorld(_camPos, _camDir, 48);
          // Hide geometric surface ring reticle on Anime Island for a clean, ring-free view!
          this.room.updateSurfaceReticle(
            this.arena === 'room-ar' ? hit : null,
            this.currentMode,
            elapsed
          );
          if (hit) {
            this.ui.setTargetReadout(
              `${hit.surface.semanticType.toUpperCase()} · ${hit.surface.label}`
            );
          } else if (this.arena === 'anime-island' && _camDir.y > 0.14) {
            this.ui.setTargetReadout('SKY · SHATTERABLE HEAVENS');
          } else {
            this.ui.setTargetReadout(this.arena === 'anime-island' ? 'ANIME VALLEY' : 'OPEN SPACE');
          }
        }
      }
    } else if (isXR && this.blackHole.stage === 'idle' && this.arena === 'room-ar') {
      const aimHand = this.hands.frameState.right.tracked
        ? this.hands.frameState.right
        : this.hands.frameState.left.tracked
          ? this.hands.frameState.left
          : null;
      if (aimHand && !aimHand.isPalmFacingUser) {
        const hit = this.raycastActiveWorld(aimHand.aimOrigin, aimHand.aimDirection, 38);
        this.room.updateSurfaceReticle(hit, this.currentMode, elapsed);
      } else {
        this.room.updateSurfaceReticle(null, this.currentMode, elapsed);
      }
    } else {
      this.room.updateSurfaceReticle(null, this.currentMode, elapsed);
    }

    // 4. Step physics, Multi-Chop Anime Island slicing, GPU-instanced destruction, Anime VFX & Black Hole
    const bhPos = this.blackHole.getSingularityPosition();
    const bhPull = this.blackHole.getGravityPullStrength();
    const isIslandOpen = this.arena === 'anime-island';

    this.island.update(dt, elapsed, bhPos, bhPull);
    this.room.updatePropsPhysics(dt, bhPos, bhPull);
    this.destruction.update(
      dt,
      elapsed,
      bhPos,
      bhPull,
      (surface) => {
        this.simulator.addImpactImpulse(0.32);
        this.hands.pulseHaptics('both', 0.5, 55);
        this.markProgress('surfaceDamaged', `Impacted ${surface.label}.`);
      },
      isIslandOpen,
      this.raycastActiveWorld
    );
    this.portals.update(dt, elapsed, bhPos, bhPull);
    this.windSlash.update(
      dt,
      elapsed,
      (surface, hitPoint, dir, bladeAxis, cutPlaneNormal, bladeWidth) => {
        if (isIslandOpen) {
          const outcome = this.island.sliceAlongWorldPlane(
            surface,
            hitPoint,
            dir,
            cutPlaneNormal,
            bladeAxis,
            bladeWidth
          );
          if (outcome.newPieceCount > 0) {
            this.markProgress(
              'windSlashed',
              `Chopped ${outcome.hitLabel} into ${outcome.newPieceCount} pieces — slice again to dice!`
            );
          } else {
            this.markProgress('windSlashed', `Dismantle sliced clean through ${surface.label}!`);
          }
        } else {
          this.markProgress('windSlashed', `Dismantle sliced clean through ${surface.label}!`);
        }
        this.simulator.addImpactImpulse(0.42);
        this.hands.pulseHaptics('both', 0.78, 80);
      },
      this.raycastActiveWorld,
      isIslandOpen
        ? (dir, bladeAxis, power) => {
            const count = this.island.fractureSky(dir, bladeAxis, 'slash', power, _camPos);
            this.animeVFX.triggerImpactFrame(Math.atan2(bladeAxis.y, bladeAxis.x), 0x52e5ff);
            this.sound.playGlassCrack(_camPos.clone().addScaledVector(dir, 6));
            this.markProgress('windSlashed', `Tore open the sky (#${count}) — sky shards raining down!`);
          }
        : undefined,
      !isIslandOpen
    );
    this.animeVFX.update(dt, elapsed, activeCam, (orb, stepDist) => {
      const dir = orb.velocity.clone().normalize();
      const hit = this.raycastActiveWorld(orb.group.position, dir, stepDist + 0.45);
      if (!hit) {
        // Hollow Orb shot high into the open sky -> SHATTER THE SKY DOME!
        if (isIslandOpen && dir.y > 0.16 && (orb.group.position.y > 11.5 || orb.age > 0.45)) {
          this.animeVFX.spawnCartoonFireball(orb.group.position, 0.95);
          const count = this.island.fractureSky(dir, null, 'shatter', orb.power, _camPos);
          this.sound.playGlassCrack(orb.group.position);
          this.markProgress('surfaceDamaged', `Hollow Orb shattered the sky (#${count})!`);
          return true;
        }
        return false;
      }

      this.destruction.damageSurface(hit.surface, hit.point, hit.normal, 1.25);
      this.animeVFX.spawnCartoonFireball(hit.point, 0.85);
      this.destruction.spawnExplosionRubble(hit.point, 20, 0xff3b5c);
      if (isIslandOpen) {
        this.island.applyRadialExplosion(hit.point, 5.2, 9.5);
      }
      this.simulator.addImpactImpulse(0.42);
      this.markProgress('surfaceDamaged', `Hollow Orb blasted ${hit.surface.label}!`);
      return true;
    });
    this.blackHole.update(dt, elapsed, this.renderer, activeCam);

    // 5. Update 3D spatial diegetic UI & audio listener
    this.spatialUI.update(dt, activeCam, this.hands.frameState, isXR, (action) => {
      this.executeSemanticAction(action);
    });
    this.sound.updateListener(activeCam);

    const anchorCount = this.anchors.getAnchorCount();
    if (anchorCount !== this.lastAnchorCount) {
      this.lastAnchorCount = anchorCount;
      this.ui.setAnchorCount(anchorCount);
    }

    this.renderer.render(this.scene, this.camera);
  };
}

new DestroyXRApp();
