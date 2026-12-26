import './styles/main.css';
import * as THREE from 'three';

import { SoundEngine } from './audio/SoundEngine';
import { XRSessionManager } from './xr/XRSessionManager';
import { SpatialAnchorManager } from './xr/SpatialAnchorManager';
import { RoomUnderstanding } from './xr/RoomUnderstanding';
import { HandGestureTracker } from './xr/HandGestureTracker';
import { AnimeIslandWorld } from './world/AnimeIslandWorld';
import { IntergalacticWarSystem } from './world/IntergalacticWarSystem';
import { BossSystem, type BossCallbacks } from './world/BossSystem';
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
const _targetSunCol = new THREE.Color();

class DestroyXRApp {
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private playerRig = new THREE.Group();
  private camera: THREE.PerspectiveCamera;
  private clock = new THREE.Clock();

  private sound: SoundEngine;
  private xrManager: XRSessionManager;
  private anchors: SpatialAnchorManager;
  private room: RoomUnderstanding;
  private island: AnimeIslandWorld;
  private war: IntergalacticWarSystem;
  private boss: BossSystem;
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
  private lastDiscoveryCheck = 0;
  private lastAnchorCount = -1;
  private xrCageTimeout: number | null = null;
  private currentMode: PowerMode = 'wind-slash';

  // Open-World Game Score & Combo state
  private score = 0;
  private combo = 0;
  private comboTimer = 0;
  private activeDomainId = 'sakura-village';
  private domainCycleIdx = 0;

  // Quest 3 Closed-Fist Quake Charge tracking
  private xrFistChargeTime = 0;
  private xrFistChargingSide: 'left' | 'right' | null = null;
  private xrSnapTurnLatch = false;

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
      260
    );
    this.playerRig.name = 'DestroyXR_PlayerRig';
    this.playerRig.add(this.camera);
    this.scene.add(this.playerRig);

    this.setupLighting();

    // Instantiate core XR + Open-World Game subsystems
    this.sound = new SoundEngine();
    this.xrManager = new XRSessionManager();
    this.anchors = new SpatialAnchorManager(this.scene);
    this.room = new RoomUnderstanding(this.scene);
    this.island = new AnimeIslandWorld(this.scene, (count) => {
      this.ui.setGLBPackStatus(count);
    });
    this.war = new IntergalacticWarSystem(this.scene);
    this.boss = new BossSystem(this.scene);
    this.boss.setArenaPosition(this.island.getBossArenaPosition());

    this.hands = new HandGestureTracker(this.scene);
    this.destruction = new DestructionSystem(this.scene, this.room, this.anchors, this.sound);
    this.portals = new PortalSystem(this.scene, this.anchors, this.sound);
    this.windSlash = new WindSlashSystem(this.scene, this.room, this.destruction, this.sound);
    this.animeVFX = new AnimeVFXSystem(this.scene, this.camera, this.sound);
    this.blackHole = new BlackHoleFinale(this.scene, this.room, this.anchors, this.sound);
    this.voice = new VoiceCommandEngine();
    this.spatialUI = new SpatialDiegeticUI(this.scene);

    // Default to the vibrant 6-Domain Cel-Shaded Open World with Overhead Intergalactic War!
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

    // Open-World Game HUD + 6 Domains + Boss Fight + Strict Hand-Visibility Control
    this.ui = new OnboardingUI({
      onEnterXR: (opts) => void this.launchWebXR(opts),
      onEnterSandbox: (opts) => void this.launchExperience(opts),
      onSelectMode: (mode) => this.handleModeSelect(mode),
      onToggleArena: () => this.toggleArena(),
      onToggleHands: () => {
        this.handControlEnabled = !this.handControlEnabled;
        this.simulator.setHandControlVisible(this.handControlEnabled);
        this.hands.handsGroup.visible = this.handControlEnabled;
        this.notify(
          this.handControlEnabled
            ? 'Hands visible — Hand Mesh & Technique UI active.'
            : 'Hands hidden — Hand Mesh & Hand UI concealed.'
        );
        return this.handControlEnabled;
      },
      onNewIslandOrRestore: () => this.regenerateOrRestore(),
      onFightBoss: () => this.warpToBossArena(),
      onRespawnBoss: () => this.respawnBossFight(),
      onSemanticCommand: (cmd) => this.executeSemanticAction(cmd),
      onToggleVoice: () => this.toggleVoiceListening(),
      onToggleMute: () => {
        const nextMuted = !this.sound.isMuted();
        this.sound.setMuted(nextMuted);
        this.ui.setMuteState(nextMuted);
      },
      onOpenPortalToPlace: (placeId) => this.openPortalToPlace(placeId),
      onWarpToPlace: (placeId) => this.warpToPlace(placeId),
      onImportGLBFile: (file) => void this.importCustomGLBFile(file)
    });

    this.ui.renderPlaces(this.island.getPlaces());
    this.ui.setPortalLinkStatus(this.portals.getStatusLabel());
    this.ui.setScore(0, 0);

    window.addEventListener('resize', this.handleResize);
    void this.initializeCapabilities();
    this.renderer.setAnimationLoop(this.renderLoop);
  }

  private setupLighting(): void {
    const ambient = new THREE.AmbientLight(0xebf4ff, 0.72);
    this.scene.add(ambient);

    const hemi = new THREE.HemisphereLight(0xd9f0ff, 0x3b4a36, 1.15);
    this.scene.add(hemi);

    // Crisp cel-shading anime sunlight key light (dynamically tinted per Domain!)
    this.sunLight = new THREE.DirectionalLight(0xfff4d9, 1.65);
    this.sunLight.position.set(16, 26, 12);
    this.scene.add(this.sunLight);

    // Warm interior studio cove light (for Room Sandbox mode)
    const coveLight = new THREE.PointLight(0xffe1b8, 2.4, 14, 1.3);
    coveLight.position.set(0, 2.7, 0.25);
    this.scene.add(coveLight);
  }

  private addScore(basePoints: number): number {
    this.combo = Math.min(8, this.combo + 1);
    this.comboTimer = 4.6;
    const gained = Math.round(basePoints * (1 + (this.combo - 1) * 0.25));
    this.score += gained;
    this.ui.setScore(this.score, this.combo);
    this.updateRightHandChipText();
    return gained;
  }

  private updateRightHandChipText(): void {
    if (this.arena === 'anime-island' && this.boss.isEngaged() && this.boss.isAlive()) {
      const snap = this.boss.getSnapshot();
      this.spatialUI.setRightHandStatus(`BOSS ${snap.hp}HP · ${this.score}`);
    } else {
      const c = this.combo >= 2 ? ` ×${this.combo}` : '';
      this.spatialUI.setRightHandStatus(`SCORE ${this.score}${c}`);
    }
  }

  private getBossCallbacks(): BossCallbacks {
    return {
      onPartDetached: (mesh, label, velocity, radius, isExplosive) => {
        this.island.spawnDetachedPhysicsBlock(mesh, label, velocity, radius, radius * 0.8, isExplosive);
        this.animeVFX.spawnCartoonFireball(mesh.position, 1.15);
        this.destruction.spawnExplosionRubble(mesh.position, 18, 0xff285a);
        this.sound.playQuakeBoom(mesh.position);
        const pts = this.addScore(450);
        this.notify(`SEVERED ${label}! Grab & hurl it back at KRONOS-IX! (+${pts})`, 3200);
      },
      onMeteorLaunched: (mesh, velocity) => {
        this.island.spawnDetachedPhysicsBlock(
          mesh,
          'Kronos Plasma Meteor (Grab or Slice!)',
          velocity,
          0.92,
          0.92,
          true
        );
        this.sound.playShot(mesh.position);
        this.notify('KRONOS-IX launched a Plasma Meteor — Press G to Force-Grab & hurl it back!', 2800);
      },
      onBeamSweep: (_origin, targetPoint) => {
        this.destruction.spawnBlackSurfaceSpot(
          new THREE.Vector3(targetPoint.x, 0.04, targetPoint.z),
          new THREE.Vector3(0, 1, 0),
          0.95
        );
      },
      onPhaseChange: (phase, message) => {
        this.animeVFX.triggerImpactFrame(0, 0xff2458);
        this.sound.playQuakeBoom(this.boss.arenaCenter);
        this.notify(message, 4200);
        if (phase >= 2) {
          this.war.launchDropPod(this.boss.arenaCenter.clone().add(new THREE.Vector3(-8, 0.2, -6)));
        }
      },
      onBossDefeated: (center) => {
        this.animeVFX.spawnQuakeBurst(center, this.camera, 1.25, true);
        this.animeVFX.spawnCartoonFireball(center.clone().add(new THREE.Vector3(2.5, 1.5, 0)), 1.6);
        this.animeVFX.spawnCartoonFireball(center.clone().add(new THREE.Vector3(-2.5, 0.5, 1.5)), 1.5);
        this.destruction.spawnExplosionRubble(center, 44, 0xff285a);
        this.sound.playQuakeBoom(center);
        const pts = this.addScore(5000);
        this.island.celebratePeople(undefined, 999, 'KRONOS-IX DEFEATED!!');
        this.notify(`VICTORY! KRONOS-IX SHATTERED! +${pts} PTS · Tap "Rematch Boss" anytime!`, 6000);
      },
      onBossStatusChange: (snap) => {
        this.ui.updateBossHud(snap);
        this.updateRightHandChipText();
      }
    };
  }

  private applyArenaVisibility(arena: WorldArena, resetCamera = true): void {
    this.arena = arena;
    const isIsland = arena === 'anime-island';
    this.island.setVisible(isIsland);
    this.war.setVisible(isIsland);
    this.boss.setVisible(isIsland);
    this.room.roomGroup.visible = !isIsland;
    this.anchors.showPulseRings = !isIsland;
    this.sunLight.intensity = isIsland ? 1.75 : 0.65;
    this.spatialUI.setArena(arena);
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
      this.ui.updateBossHud(this.boss.getSnapshot());
      this.notify('Switched to OPEN WORLD — 6 Domains, Intergalactic War & Kronos-IX Boss!');
    }
  }

  private regenerateOrRestore(): void {
    this.sound.unlock();
    const isRoom = this.arena === 'room-ar';
    this.blackHole.reset(isRoom);
    this.destruction.clearAll();
    this.destruction.setBreachesVisible(true);
    this.portals.clearAll();
    this.ui.setPortalLinkStatus(this.portals.getStatusLabel());
    this.windSlash.clearAll();
    this.animeVFX.clearAll();
    this.hands.resetBlackHoleLock();
    this.desktopGrabHolding = false;
    this.ui.setFinaleBannerVisible(false);
    this.ui.setChargeMeter(false, 0);
    this.spatialUI.setFinalePlaqueVisible(false);

    if (!isRoom) {
      const seed = this.island.regenerateIsland();
      this.boss.setArenaPosition(this.island.getBossArenaPosition());
      this.boss.respawn();
      this.ui.updateBossHud(null);
      this.playerRig.position.set(0, 0, 0);
      this.applyArenaVisibility('anime-island', true);
      this.ui.renderPlaces(this.island.getPlaces());
      this.sound.playScanPulse();
      this.notify(`Generated Open World #${seed} — 6 Domains, Intergalactic War & Kronos-IX reset!`);
    } else {
      this.room.restoreRoom();
      this.applyArenaVisibility('room-ar', false);
      this.camera.getWorldPosition(_camPos);
      this.room.triggerScanPulse(1.8, _camPos);
      this.sound.playScanPulse();
      this.notify('Room restored — all walls, window & spatial anchors reset.');
    }
  }

  private warpToBossArena(): void {
    if (this.arena !== 'anime-island') {
      this.toggleArena();
    }
    this.warpToPlace('warfront-crater');
    if (!this.boss.isAlive()) {
      this.boss.respawn();
    } else {
      this.boss.engageBoss();
    }
    this.ui.updateBossHud(this.boss.getSnapshot());
    this.notify(
      '⚔ BOSS FIGHT: KRONOS-IX! Slice Aegis Shields, hurl Plasma Cells (G), or Portal Ambush (2.5× Crit)!',
      4800
    );
  }

  private respawnBossFight(): void {
    this.sound.unlock();
    this.boss.respawn();
    this.ui.updateBossHud(this.boss.getSnapshot());
    this.animeVFX.triggerImpactFrame(0, 0xff285a);
    this.sound.playQuakeBoom(this.boss.arenaCenter);
    this.notify('KRONOS-IX · INTERGALACTIC WAR TITAN REDEPLOYED!', 3400);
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
          this.ui.showLaunchView('WebXR session ended — continue in Open World or re-enter Quest 3.');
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
    this.ui.setHandsVisibleUI(this.handControlEnabled);
    this.ui.updateProgress(this.progress, this.arena);

    if (options.enableCamera) {
      const ok = await this.blackHole.enableLiveCameraScan();
      if (ok) this.notify('360° live camera blend armed for Black Hole Finale.');
    }
    if (options.enableVoice && this.voice.isSupported()) {
      this.startVoiceListening();
    }

    this.notify(
      'Open World live! Intergalactic War overhead — slice buildings, press G to Force-Grab & Throw, or tap ⚔ BOSS!',
      4200
    );
  }

  private handleModeSelect(mode: PowerMode): void {
    const wasSame = this.currentMode === mode;
    this.currentMode = mode;
    this.simulator.setMode(mode);

    if (mode === 'wind-slash') {
      if (wasSame) this.simulator.triggerChoreographedWindSlash();
      else this.notify('Dismantle armed — click to multi-chop buildings, Starfighters & Boss shields.');
    } else if (mode === 'quake') {
      if (wasSame) this.simulator.triggerChoreographedQuake();
      else this.notify('Quake Fist armed — hold F (or click) for Black Flash air-fracture shockwave!');
    } else if (mode === 'grab') {
      this.notify('Force-Grab armed (G) — click any boulder, explosive barrel, building chunk or Boss meteor to lift & hurl!');
    } else if (mode === 'black-hole') {
      if (wasSame) this.igniteBlackHole(this.simulator.getAimPoint(2.6));
      else this.notify('Black Hole 360° armed — click anywhere (or press B) to scan & sink the world.');
    } else if (mode === 'portal') {
      this.notify('Spatial Portal armed — place Portal A & B to warp Domains, pull debris, or deal 2.5× Boss Ambush Crit!');
    } else {
      this.notify('Hollow Pinch armed — shoot down overhead Void Starfighters or blast Kronos-IX Plasma Core!');
    }
  }

  /**
   * Fires the razor-straight Dismantle Wind Slice + Impact Frame — slices buildings,
   * trees, mountains, overhead Void Interceptors, AND severs KRONOS-IX Boss armor!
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

    if (this.arena === 'anime-island') {
      // Check direct Dismantle strike against KRONOS-IX Boss shields/cannons/core!
      const bossHit = this.boss.raycastBoss(origin, dir, 58);
      if (bossHit) {
        const res = this.boss.applyAttack(
          bossHit.point,
          comboBarrage ? 240 : 155,
          'slash',
          this.getBossCallbacks(),
          false
        );
        if (res.hit) {
          this.animeVFX.spawnCartoonFireball(res.hitPoint, 0.85);
          this.simulator.addImpactImpulse(0.55);
          const pts = this.addScore(res.isCrit ? 220 : 140);
          if (!res.partDetached && !res.defeatedNow) {
            this.notify(`Dismantle cleaved ${res.partLabel} for ${res.damage} DMG! (+${pts})`, 2000);
          }
        }
      }

      // Check direct Dismantle slice against swooping Enemy Starfighters & Drones!
      const warHit = this.war.raycastEnemy(origin, dir, 75);
      if (warHit) {
        const hits = this.war.damageEnemiesNear(warHit.position, 2.8, 160);
        for (const h of hits) {
          if (h.destroyed) {
            const pts = this.addScore(300);
            this.animeVFX.spawnCartoonFireball(h.position, 1.15);
            this.notify(`CLEAVED ${h.label} OUT OF THE SKY! (+${pts})`, 2600);
          }
        }
      }
    }

    this.markProgress(
      'windSlashed',
      comboBarrage ? 'Triple Cross-Cleave Multi-Chop Barrage!' : 'Dismantle Straight Slice unleashed!'
    );
  }

  /**
   * Unleashes Closed-Fist Quake Starburst + Black Flash Air-Crack + radial
   * real-physics chaos + hits Boss KRONOS-IX & low-altitude Void Drones!
   */
  private unleashQuakeBurst(origin: THREE.Vector3, dir: THREE.Vector3, power: number): void {
    const bossRay = this.arena === 'anime-island' ? this.boss.raycastBoss(origin, dir, 48) : null;
    const hit = bossRay ? null : this.raycastActiveWorld(origin, dir, 44);

    if (this.arena === 'anime-island' && !hit && !bossRay && dir.y > 0.14) {
      const skyPos = origin.clone().addScaledVector(dir, 14.5);
      this.animeVFX.spawnQuakeBurst(skyPos, this.camera, power, true);
      const count = this.island.fractureSky(dir, null, 'shatter', power, origin);
      const pts = this.addScore(200);
      this.markProgress('surfaceDamaged', `Quake Fist shattered the sky (#${count})! (+${pts})`);
      return;
    }

    const impactPos = bossRay
      ? bossRay.point.clone()
      : hit
        ? hit.point.clone()
        : origin.clone().addScaledVector(dir, this.arena === 'anime-island' ? 11.5 : 2.6);

    this.animeVFX.spawnQuakeBurst(impactPos, this.camera, power, true);
    this.destruction.spawnExplosionRubble(impactPos, Math.round(24 + power * 18), 0xff4e2a);

    if (this.arena === 'anime-island') {
      const groundY = this.island.getGroundHeightAt(impactPos.x, impactPos.z, impactPos.y);
      const groundPos = new THREE.Vector3(impactPos.x, groundY + 0.024, impactPos.z);
      this.destruction.spawnBlackSurfaceSpot(groundPos, new THREE.Vector3(0, 1, 0), 1.15 + power * 0.68);

      const bossRes = this.boss.applyAttack(impactPos, Math.round(250 * power), 'quake', this.getBossCallbacks(), false);
      if (bossRes.hit) {
        const pts = this.addScore(260);
        this.notify(`Quake Fist rocked ${bossRes.partLabel} for ${bossRes.damage} DMG! (+${pts})`, 2200);
      }

      const warHits = this.war.damageEnemiesNear(impactPos, 11.5, 160);
      for (const wh of warHits) {
        if (wh.destroyed) {
          const pts = this.addScore(300);
          this.notify(`Quake shockwave downed ${wh.label}! (+${pts})`, 2400);
        }
      }

      const blasted = this.island.applyRadialExplosion(
        impactPos,
        7.2 + power * 4.5,
        12.0 + power * 5.8,
        (expPos) => this.triggerChainExplosion(expPos)
      );
      if (blasted > 0) this.addScore(Math.min(260, blasted * 25));
      this.markProgress(
        'surfaceDamaged',
        blasted > 0
          ? `Quake Fist shattered ${blasted} structures with real domino physics!`
          : 'Quake Fist Black Flash shockwave!'
      );
    } else if (hit) {
      this.destruction.damageSurface(hit.surface, hit.point, hit.normal, 1.35);
      this.markProgress('surfaceDamaged', `Quake Fist shattered ${hit.surface.label}!`);
    } else {
      this.markProgress('surfaceDamaged', 'Quake Fist air-shatter shockwave!');
    }
  }

  private triggerChainExplosion(pos: THREE.Vector3): void {
    this.animeVFX.spawnCartoonFireball(pos, 1.3);
    this.destruction.spawnExplosionRubble(pos, 26, 0xff5a22);
    const groundY = this.island.getGroundHeightAt(pos.x, pos.z, pos.y);
    this.destruction.spawnBlackSurfaceSpot(new THREE.Vector3(pos.x, groundY + 0.024, pos.z), new THREE.Vector3(0, 1, 0), 1.35);
    this.sound.playQuakeBoom(pos);
    const pts = this.addScore(180);

    // Chain explosions near Kronos-IX or Enemy Drones damage them too!
    this.boss.applyAttack(pos, 240, 'quake', this.getBossCallbacks(), false);
    this.war.damageEnemiesNear(pos, 9.5, 160);
    this.notify(`CHAIN EXPLOSION! Barrel / Plasma Core detonated! (+${pts})`, 2000);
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
    if (this.arena === 'anime-island') {
      if (!this.island.isHoldingBlock('right')) {
        const grabbed = this.island.startGrabBlock(origin, dir, 'right', 32);
        if (grabbed) {
          this.desktopGrabHolding = true;
          this.sound.playPortalOpen(grabbed.mesh.position);
          this.simulator.addImpactImpulse(0.22);
          this.markProgress(
            'surfaceDamaged',
            `Force-Grabbed ${grabbed.surface.label} — click or press G to HURL it!`
          );
        } else {
          this.notify('Aim at a building, barrel, boulder, or Boss meteor and press G to Force-Grab!');
        }
      } else {
        const throwVel = dir.clone().normalize().multiplyScalar(24.5).add(new THREE.Vector3(0, 3.8, 0));
        const thrown = this.island.releaseGrabbedBlock(throwVel, 'right');
        this.desktopGrabHolding = false;
        this.sound.playShot(origin);
        this.simulator.addImpactImpulse(0.42);
        if (thrown) {
          this.notify(`HURLED ${thrown.surface.label} at high velocity!`);
        }
      }
      return;
    }

    // Room AR fallback grab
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
    const hit = this.raycastActiveWorld(origin, dir, 58);
    if (hit) {
      const radius = this.arena === 'anime-island' ? 1.38 : 0.72;
      const portalNormal =
        this.arena === 'anime-island' && Math.abs(hit.normal.y) > 0.72
          ? dir.clone().setY(0).negate().normalize()
          : hit.normal;
      this.portals.spawnPortal(hit.point, portalNormal, radius, true);
      this.ui.setPortalLinkStatus(this.portals.getStatusLabel());
      this.simulator.addImpactImpulse(0.32);
      this.markProgress(
        'portalOpened',
        this.portals.isLinked()
          ? 'Portals A ↔ B Linked! Walk to warp, or shoot through for 2.5× Boss Ambush Crit!'
          : `Portal A anchored on ${hit.surface.label} — click anywhere to place Portal B!`
      );
    } else {
      const pos = origin.clone().addScaledVector(dir.clone().normalize(), 4.2);
      const normal = dir.clone().normalize().negate();
      this.portals.spawnPortal(pos, normal, 1.25, true);
      this.ui.setPortalLinkStatus(this.portals.getStatusLabel());
      this.markProgress(
        'portalOpened',
        this.portals.isLinked()
          ? 'Portals A ↔ B Linked in mid-air — shoot, slice, or walk through!'
          : 'Portal A opened in mid-air — place Portal B to link!'
      );
    }
  }

  private openPortalToPlace(placeId: string): void {
    const place = this.island.getPlaces().find((p) => p.id === placeId);
    if (!place) return;
    this.sound.unlock();
    const activeCam = this.renderer.xr.isPresenting ? this.renderer.xr.getCamera() : this.camera;
    activeCam.getWorldPosition(_camPos);
    _camDir.set(0, 0, -1).applyQuaternion(activeCam.quaternion).setY(0).normalize();
    if (_camDir.lengthSq() < 0.01) _camDir.set(0, 0, -1);

    const entryPos = _camPos.clone().addScaledVector(_camDir, 4.4);
    entryPos.y = this.island.getGroundHeightAt(entryPos.x, entryPos.z, _camPos.y - 1.6) + 1.45;
    const entryNormal = _camDir.clone().negate();

    const destPos = place.portalDest.clone();
    destPos.y = place.elevationY + 1.45;

    this.portals.spawnFastTravelPair(entryPos, entryNormal, destPos, place.portalNormal, place.name);
    this.ui.setPortalLinkStatus(this.portals.getStatusLabel());
    this.markProgress('portalOpened', `Portal Rift opened to ${place.domainCode} · ${place.name} — walk straight through!`);
  }

  private warpToPlace(placeId: string): void {
    const place = this.island.markPlaceDiscovered(placeId);
    if (!place) return;
    this.sound.unlock();
    this.openPortalToPlace(placeId);
    const dest = place.portalDest.clone().addScaledVector(place.portalNormal, 2.8);
    dest.y = place.elevationY;
    this.teleportPlayer(dest, place.portalNormal);
    this.ui.renderPlaces(this.island.getPlaces());
    this.notify(
      `Warped to ${place.domainCode} · ${place.name}! (${this.island.getDiscoveredCount()}/${this.island.getPlaces().length} Domains)`
    );
  }

  private teleportPlayer(worldFootPos: THREE.Vector3, exitForwardDir?: THREE.Vector3): void {
    if (this.renderer.xr.isPresenting) {
      this.playerRig.position.set(worldFootPos.x, worldFootPos.y, worldFootPos.z);
    } else {
      this.simulator.teleportTo(worldFootPos, exitForwardDir);
    }
    this.animeVFX.triggerImpactFrame(0.0, 0x45f0ff);
    this.sound.playPortalOpen(worldFootPos);
  }

  private async importCustomGLBFile(file: File): Promise<void> {
    this.sound.unlock();
    this.notify(`Loading Sketchfab / local model "${file.name}"…`);
    const activeCam = this.renderer.xr.isPresenting ? this.renderer.xr.getCamera() : this.camera;
    activeCam.getWorldPosition(_camPos);
    _camDir.set(0, 0, -1).applyQuaternion(activeCam.quaternion).setY(0).normalize();
    if (_camDir.lengthSq() < 0.01) _camDir.set(0, 0, -1);

    const spawnPos = _camPos.clone().addScaledVector(_camDir, 5.2);
    spawnPos.y = this.island.getGroundHeightAt(spawnPos.x, spawnPos.z, _camPos.y - 1.6);
    const yaw = Math.atan2(-_camDir.x, -_camDir.z);

    const spawned = await this.island.spawnCustomGLBFile(file, spawnPos, yaw);
    if (spawned) {
      this.notify(`Spawned "${spawned.name}" (${spawned.parts} cel-shaded physics parts) right ahead!`);
    } else {
      this.notify(`Could not parse "${file.name}" — please choose a valid .glb or .gltf model.`);
    }
  }

  private executeSemanticAction(action: VoiceIntent | WristActionId): void {
    this.sound.unlock();

    if (action === 'fight-boss') {
      this.warpToBossArena();
      return;
    }

    if (action === 'next-domain') {
      const domains = this.island.getPlaces();
      if (domains.length > 0) {
        this.domainCycleIdx = (this.domainCycleIdx + 1) % domains.length;
        this.warpToPlace(domains[this.domainCycleIdx].id);
      }
      return;
    }

    if (action === 'grab-mode') {
      this.ui.setActiveMode('grab');
      this.handleModeSelect('grab');
      return;
    }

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
          this.war.setVisible(false);
          this.boss.setVisible(false);
        } else if (stage === 'finale') {
          this.destruction.setBreachesVisible(false);
          this.island.setVisible(false);
          this.war.setVisible(false);
          this.boss.setVisible(false);
          this.ui.updateBossHud(null);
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
      this.boss.respawn();
      this.ui.updateBossHud(null);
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

    if (this.comboTimer > 0) {
      this.comboTimer = Math.max(0, this.comboTimer - dt);
      if (this.comboTimer <= 0 && this.combo > 0) {
        this.combo = 0;
        this.ui.setScore(this.score, 0);
        this.updateRightHandChipText();
      }
    }

    if (!this.isInActiveExperience && !isXR) {
      if (this.arena === 'anime-island') {
        this.camera.position.set(
          Math.sin(elapsed * 0.16) * 1.1,
          2.25 + Math.sin(elapsed * 0.35) * 0.12,
          2.6 + Math.cos(elapsed * 0.16) * 0.5
        );
        this.camera.lookAt(0, 3.8, -14.5);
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

    // 2. Track 25-Joint 3D Articulated Hand Meshes & Fire Gestures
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
        if (this.arena === 'anime-island') {
          // Force-Grab nearby block/barrel/meteor if aiming at one (or in Grab mode); otherwise charge Quake Fist!
          const grabbed = this.island.startGrabBlock(handPos, dir, side, this.currentMode === 'grab' ? 28 : 16);
          if (grabbed) {
            this.sound.playPortalOpen(grabbed.mesh.position);
            this.markProgress('surfaceDamaged', `Force-Grabbed ${grabbed.surface.label} — swing & open hand to hurl!`);
            return;
          }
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
        if (this.arena === 'anime-island' && this.island.isHoldingBlock(side)) {
          const aim = this.hands.frameState[side].aimDirection;
          const holdTarget = handPos.clone().addScaledVector(aim, 3.2);
          this.island.moveGrabbedBlock(holdTarget, handPos, side);
          return;
        }
        if (this.xrFistChargingSide === side) {
          this.xrFistChargeTime = Math.min(1.4, this.xrFistChargeTime + dt);
          const ratio = Math.min(1, this.xrFistChargeTime / 0.72);
          this.animeVFX.setQuakeChargeVisual(true, ratio, handPos);
          return;
        }
        this.destruction.moveGrab(handPos, side);
      },
      onGrabRelease: (handPos, vel, side) => {
        if (this.arena === 'anime-island' && this.island.isHoldingBlock(side)) {
          const aim = this.hands.frameState[side].aimDirection;
          const throwVel = vel.clone().multiplyScalar(4.8).addScaledVector(aim, 16.5);
          throwVel.y += 2.6;
          this.island.releaseGrabbedBlock(throwVel, side);
          this.sound.playShot(handPos);
          return;
        }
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

    // Strict Hand-Visibility Gating in XR: hide DOM hand UI when no hand is tracked!
    if (isXR) {
      this.ui.setHandsVisibleUI(this.hands.frameState.hasVisibleHand);
    }

    // 3. Open-World Locomotion (Desktop WASD + Shift Dash, or Quest 3 VR Thumbsticks!)
    const isIslandOpen = this.arena === 'anime-island';

    if (!isXR && this.isInActiveExperience) {
      this.simulator.update(dt, elapsed, this.blackHole.stage === 'finale', (x, z, footY) =>
        this.island.getGroundHeightAt(x, z, footY)
      );
      if (this.desktopGrabHolding) {
        if (isIslandOpen && this.island.isHoldingBlock('right')) {
          const handOrigin = this.camera.position
            .clone()
            .add(new THREE.Vector3(0.24, -0.18, -0.45).applyQuaternion(this.camera.quaternion));
          this.island.moveGrabbedBlock(this.simulator.getAimPoint(4.2), handOrigin, 'right');
        } else {
          this.destruction.moveGrab(this.simulator.getAimPoint(1.15), 'right');
        }
      }

      if (elapsed - this.lastAimUpdate > 0.06) {
        this.lastAimUpdate = elapsed;
        if (this.blackHole.stage === 'finale') {
          this.ui.setTargetReadout('360° COSMIC VOID · ZERO-GRAVITY');
          this.room.updateSurfaceReticle(null, this.currentMode, elapsed);
        } else {
          this.camera.getWorldPosition(_camPos);
          _camDir.set(0, 0, -1).applyQuaternion(this.camera.quaternion).normalize();
          const bossRay = isIslandOpen ? this.boss.raycastBoss(_camPos, _camDir, 72) : null;
          const warRay = isIslandOpen && !bossRay ? this.war.raycastEnemy(_camPos, _camDir, 90) : null;
          const hit = !bossRay && !warRay ? this.raycastActiveWorld(_camPos, _camDir, 62) : null;
          this.room.updateSurfaceReticle(
            this.arena === 'room-ar' ? hit : null,
            this.currentMode,
            elapsed
          );
          if (bossRay) {
            this.ui.setTargetReadout(`⚔ BOSS · ${bossRay.part.label.toUpperCase()}`);
          } else if (warRay) {
            this.ui.setTargetReadout(`✈ SKY WAR · ${warRay.label.toUpperCase()}`);
          } else if (hit) {
            this.ui.setTargetReadout(
              `${hit.surface.semanticType.toUpperCase()} · ${hit.surface.label}`
            );
          } else if (isIslandOpen && _camDir.y > 0.14) {
            this.ui.setTargetReadout('SKY · INTERGALACTIC WAR & SHATTERABLE HEAVENS');
          } else {
            const dom = this.island.getActiveDomainAt(_camPos);
            this.ui.setTargetReadout(
              isIslandOpen && dom ? `${dom.domainCode} · ${dom.name.toUpperCase()}` : 'OPEN SPACE'
            );
          }
        }
      }
    } else if (isXR && this.blackHole.stage === 'idle') {
      if (isIslandOpen) {
        const lx = this.hands.leftStick.x;
        const ly = this.hands.leftStick.y;
        if (Math.abs(lx) > 0.01 || Math.abs(ly) > 0.01) {
          _camDir.set(0, 0, -1).applyQuaternion(activeCam.quaternion).setY(0).normalize();
          _rightVec.set(1, 0, 0).applyQuaternion(activeCam.quaternion).setY(0).normalize();
          const vrSpeed = 6.5 * dt;
          this.playerRig.position.addScaledVector(_camDir, -ly * vrSpeed);
          this.playerRig.position.addScaledVector(_rightVec, lx * vrSpeed);
          const rx = this.playerRig.position.x;
          const rz = this.playerRig.position.z + 12;
          const r = Math.hypot(rx, rz);
          if (r > 58) {
            this.playerRig.position.x = (rx / r) * 58;
            this.playerRig.position.z = (rz / r) * 58 - 12;
          }
          const gy = this.island.getGroundHeightAt(
            this.playerRig.position.x,
            this.playerRig.position.z,
            this.playerRig.position.y
          );
          this.playerRig.position.y = THREE.MathUtils.lerp(this.playerRig.position.y, gy, 0.18);
        }

        const rxTurn = this.hands.rightStick.x;
        if (Math.abs(rxTurn) > 0.65 && !this.xrSnapTurnLatch) {
          this.xrSnapTurnLatch = true;
          this.playerRig.rotation.y -= Math.sign(rxTurn) * (Math.PI / 6);
        } else if (Math.abs(rxTurn) < 0.25) {
          this.xrSnapTurnLatch = false;
        }
      }

      if (this.arena === 'room-ar') {
        const aimHand =
          this.hands.frameState.right.tracked && this.hands.frameState.right.confidenceOk
            ? this.hands.frameState.right
            : this.hands.frameState.left.tracked && this.hands.frameState.left.confidenceOk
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
    } else {
      this.room.updateSurfaceReticle(null, this.currentMode, elapsed);
    }

    // Check Open-World Domain Discovery, Dynamic Domain Atmosphere & Portal Warp!
    if (isIslandOpen && this.isInActiveExperience && this.blackHole.stage === 'idle') {
      activeCam.getWorldPosition(_camPos);

      const warpHit = this.portals.checkPlayerTeleport(_camPos, dt);
      if (warpHit) {
        const destFoot = warpHit.exitPos.clone();
        destFoot.y = this.island.getGroundHeightAt(destFoot.x, destFoot.z, destFoot.y);
        this.teleportPlayer(destFoot, warpHit.exitNormal);
        this.notify(`Portal Warp → ${warpHit.exitLabel}!`);
      }

      if (elapsed - this.lastDiscoveryCheck > 0.35) {
        this.lastDiscoveryCheck = elapsed;
        const newlyFound = this.island.checkPlaceDiscovery(_camPos);
        if (newlyFound) {
          this.ui.renderPlaces(this.island.getPlaces());
          this.sound.playScanPulse();
          const pts = this.addScore(400);
          this.notify(
            `DISCOVERED ${newlyFound.domainCode}: ${newlyFound.name}! (+${pts})`,
            4200
          );
        }

        const currentDom = this.island.getActiveDomainAt(_camPos);
        if (currentDom) {
          _targetSunCol.setHex(currentDom.sunTintHex);
          this.sunLight.color.lerp(_targetSunCol, 0.14);
          if (currentDom.id !== this.activeDomainId) {
            this.activeDomainId = currentDom.id;
            this.notify(`Entered ${currentDom.domainCode} · ${currentDom.name}`, 2400);
          }
        }
      }
    }

    // 4. Step Real Physics, Intergalactic War, Multi-Phase Boss Fight, Portals, VFX & Black Hole!
    const bhPos = this.blackHole.getSingularityPosition();
    const bhPull = this.blackHole.getGravityPullStrength();

    this.island.update(dt, elapsed, bhPos, bhPull, _camPos, {
      onChainExplosion: (pos) => this.triggerChainExplosion(pos),
      onBlockCollision: (pos, speed, _mass, isThrown, hitLabel) => {
        if (speed > 4.2) {
          this.sound.playWallBlast(pos);
          const pts = this.addScore(isThrown ? 95 : 35);
          if (isThrown) {
            this.notify(`PHYSICS SMASH! Slammed into ${hitLabel}! (+${pts})`, 1800);
          }
        }
      },
      onThrownBlockStep: (block) => {
        // Hurled boulder / barrel / Boss meteor hits KRONOS-IX for 2× PHYSICS IMPACT + STAGGER!
        const bossRes = this.boss.applyAttack(
          block.mesh.position,
          block.isExplosive ? 240 : 185,
          'physics-throw',
          this.getBossCallbacks(),
          false
        );
        if (bossRes.hit) {
          this.animeVFX.spawnCartoonFireball(bossRes.hitPoint, 1.3);
          this.animeVFX.triggerImpactFrame(0.2, 0x7ef2ff);
          this.sound.playQuakeBoom(bossRes.hitPoint);
          const pts = this.addScore(360);
          this.notify(
            `2× PHYSICS COUNTER! ${block.surface.label} STAGGERED KRONOS-IX for ${bossRes.damage} DMG! (+${pts})`,
            3000
          );
          return true;
        }
        // Hurled debris swats low-flying Void Starfighters & Drones!
        const warHits = this.war.damageEnemiesNear(block.mesh.position, 2.8, 160);
        if (warHits.length > 0) {
          for (const h of warHits) {
            if (h.destroyed) {
              const pts = this.addScore(380);
              this.animeVFX.spawnCartoonFireball(h.position, 1.2);
              this.notify(`MID-AIR PHYSICS KILL! Swatted ${h.label}! (+${pts})`, 2800);
            }
          }
          return true;
        }
        return false;
      }
    });

    if (isIslandOpen && this.blackHole.stage === 'idle') {
      this.war.update(dt, elapsed, {
        onFighterCrash: (crashPos, label) => {
          this.animeVFX.spawnCartoonFireball(crashPos, 1.45);
          this.destruction.spawnExplosionRubble(crashPos, 24, 0xff5a28);
          this.destruction.spawnBlackSurfaceSpot(
            new THREE.Vector3(crashPos.x, 0.03, crashPos.z),
            new THREE.Vector3(0, 1, 0),
            1.4
          );
          this.sound.playQuakeBoom(crashPos);
          this.island.applyRadialExplosion(crashPos, 6.2, 10.5, (p) => this.triggerChainExplosion(p));
          if (this.island.hasNearbyVillager(crashPos, 18)) {
            this.island.celebratePeople(crashPos, 20, 'YOU SAVED OUR VILLAGE!');
            const bonus = this.addScore(250);
            this.notify(`${label} crashed! VILLAGER RESCUED (+${bonus})!`, 2800);
          }
        },
        onDropPodImpact: (podPos) => {
          this.animeVFX.spawnCartoonFireball(podPos, 1.25);
          this.destruction.spawnBlackSurfaceSpot(
            new THREE.Vector3(podPos.x, 0.03, podPos.z),
            new THREE.Vector3(0, 1, 0),
            1.15
          );
          this.island.applyRadialExplosion(podPos, 4.8, 8.5);
          this.sound.playWallBlast(podPos);
        }
      });

      this.boss.update(dt, elapsed, _camPos, this.getBossCallbacks());
    }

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

    if (isIslandOpen && this.portals.isLinked()) {
      const transferred = this.portals.stepVortexBlockTransfer(this.island.blocks, dt);
      if (transferred > 0) {
        this.addScore(transferred * 60);
        this.notify(
          `Portal Vortex warped ${transferred} sliced object${transferred === 1 ? '' : 's'} out of Portal B!`,
          1800
        );
      }
    }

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
          for (const expPos of outcome.explodedPositions) {
            this.triggerChainExplosion(expPos);
          }
          const pts = this.addScore(Math.max(60, outcome.newPieceCount * 45));
          if (outcome.newPieceCount > 0) {
            this.markProgress(
              'windSlashed',
              `Chopped ${outcome.hitLabel} into ${outcome.newPieceCount} physics pieces! (+${pts})`
            );
          } else {
            this.markProgress('windSlashed', `Dismantle sliced clean through ${surface.label}! (+${pts})`);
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
            const pts = this.addScore(180);
            this.markProgress('windSlashed', `Tore open the sky (#${count})! (+${pts})`);
          }
        : undefined,
      !isIslandOpen,
      (wavePos, width) => {
        const redir = this.portals.checkProjectileRedirect(wavePos, width);
        if (redir) {
          this.notify(`Portal Redirect! Dismantle Slash warped out of ${redir.exitLabel}!`, 2200);
        }
        return redir;
      }
    );

    this.animeVFX.update(dt, elapsed, activeCam, (orb, stepDist) => {
      // Redirect Pinch Blast orbs through Linked Portals at 1.45× speed + 2.5× BOSS AMBUSH CRIT!
      if (orb.portalRedirectCooldown <= 0) {
        const redir = this.portals.checkProjectileRedirect(orb.group.position, 0.55);
        if (redir) {
          this.animeVFX.redirectHollowOrb(orb, redir.exitPos, redir.exitNormal, 1.45);
          this.notify(`Portal Supercharge! Pinch Blast warped out of ${redir.exitLabel} (2.5× Boss Crit)!`, 2400);
          return false;
        }
      }

      const dir = orb.velocity.clone().normalize();

      // 1) Check direct Hollow Pinch hit on KRONOS-IX Boss!
      if (isIslandOpen) {
        const bossRay = this.boss.raycastBoss(orb.group.position, dir, stepDist + 2.4);
        if (bossRay) {
          const bossRes = this.boss.applyAttack(
            bossRay.point,
            195,
            'blast',
            this.getBossCallbacks(),
            orb.supercharged
          );
          if (bossRes.hit) {
            this.animeVFX.spawnPinchDetonation(bossRes.hitPoint, activeCam, orb.power, orb.supercharged);
            this.destruction.spawnExplosionRubble(bossRes.hitPoint, 22, orb.supercharged ? 0xffb838 : 0xff2b6d);
            const pts = this.addScore(bossRes.isPortalAmbush ? 480 : bossRes.isCrit ? 240 : 140);
            if (!bossRes.defeatedNow && !bossRes.partDetached) {
              this.notify(
                bossRes.isPortalAmbush
                  ? `2.5× PORTAL AMBUSH CRIT! ${bossRes.damage} DMG on ${bossRes.partLabel}! (+${pts})`
                  : `Pinch Blast hit ${bossRes.partLabel} for ${bossRes.damage} DMG! (+${pts})`,
                2200
              );
            }
            return true;
          }
        }

        // 2) Check Hollow Pinch hit on overhead Void Starfighters & Skirmisher Drones!
        const warHits = this.war.damageEnemiesNear(orb.group.position, orb.supercharged ? 3.8 : 2.8, 130);
        if (warHits.length > 0) {
          this.animeVFX.spawnPinchDetonation(orb.group.position, activeCam, orb.power, orb.supercharged);
          for (const h of warHits) {
            if (h.destroyed) {
              const pts = this.addScore(300);
              this.notify(`STARFIGHTER DOWN! Shot down ${h.label}! (+${pts})`, 2400);
            }
          }
          return true;
        }
      }

      const hit = this.raycastActiveWorld(orb.group.position, dir, stepDist + 0.5);
      if (!hit) {
        if (isIslandOpen && dir.y > 0.16 && (orb.group.position.y > 12.5 || orb.age > 0.5)) {
          this.animeVFX.spawnPinchDetonation(orb.group.position, activeCam, orb.power, orb.supercharged);
          const count = this.island.fractureSky(dir, null, 'shatter', orb.power, _camPos);
          this.sound.playGlassCrack(orb.group.position);
          const pts = this.addScore(160);
          this.markProgress('surfaceDamaged', `Pinch Blast shattered the sky (#${count})! (+${pts})`);
          return true;
        }
        return false;
      }

      this.destruction.damageSurface(hit.surface, hit.point, hit.normal, orb.supercharged ? 1.55 : 1.25);
      this.animeVFX.spawnPinchDetonation(hit.point, activeCam, orb.power, orb.supercharged);
      this.destruction.spawnExplosionRubble(hit.point, orb.supercharged ? 30 : 22, orb.supercharged ? 0xffb838 : 0xff2b6d);
      if (isIslandOpen) {
        const affected = this.island.applyRadialExplosion(
          hit.point,
          orb.supercharged ? 7.6 : 5.6,
          orb.supercharged ? 13.5 : 10.0,
          (expPos) => this.triggerChainExplosion(expPos)
        );
        if (affected > 0) this.addScore(Math.min(240, affected * 25));
      }
      this.simulator.addImpactImpulse(orb.supercharged ? 0.65 : 0.45);
      this.markProgress(
        'surfaceDamaged',
        orb.supercharged
          ? `Supercharged Portal Pinch Blast obliterated ${hit.surface.label}!`
          : `Pinch Blast detonated on ${hit.surface.label}!`
      );
      return true;
    });

    this.blackHole.update(dt, elapsed, this.renderer, activeCam);

    // 5. Update 3D Spatial Diegetic UI (strictly gated on hand visibility!) & Spatial Audio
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
