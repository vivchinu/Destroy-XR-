import './styles/main.css';
import * as THREE from 'three';

import { SoundEngine } from './audio/SoundEngine';
import { XRSessionManager } from './xr/XRSessionManager';
import { SpatialAnchorManager } from './xr/SpatialAnchorManager';
import { RoomUnderstanding } from './xr/RoomUnderstanding';
import { HandGestureTracker } from './xr/HandGestureTracker';
import { DestructionSystem } from './effects/DestructionSystem';
import { PortalSystem } from './effects/PortalSystem';
import { WindSlashSystem } from './effects/WindSlashSystem';
import { BlackHoleFinale } from './effects/BlackHoleFinale';
import { VoiceCommandEngine, type VoiceIntent } from './ui/VoiceCommandEngine';
import { SpatialDiegeticUI, type WristActionId } from './ui/SpatialDiegeticUI';
import { OnboardingUI } from './ui/OnboardingUI';
import { DesktopSimulator } from './sim/DesktopSimulator';
import type { OnboardingProgress, PowerMode, QuestXRFrame, SemanticSurfaceType } from './types/xr';

class DestroyXRApp {
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private clock = new THREE.Clock();

  private sound: SoundEngine;
  private xrManager: XRSessionManager;
  private anchors: SpatialAnchorManager;
  private room: RoomUnderstanding;
  private hands: HandGestureTracker;
  private destruction: DestructionSystem;
  private portals: PortalSystem;
  private windSlash: WindSlashSystem;
  private blackHole: BlackHoleFinale;
  private voice: VoiceCommandEngine;
  private spatialUI: SpatialDiegeticUI;
  private ui: OnboardingUI;
  private simulator: DesktopSimulator;

  private isInActiveExperience = false;
  private desktopGrabHolding = false;
  private lastAimUpdate = 0;
  private lastAnchorCount = -1;
  private xrCageTimeout: number | null = null;
  private currentMode: PowerMode = 'shoot';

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
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    // Transparent clear color is mandatory for Meta Quest 3 Color Passthrough!
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.xr.enabled = true;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(
      68,
      window.innerWidth / window.innerHeight,
      0.05,
      90
    );
    // Add camera to scene so camera-attached desktop simulator hands render
    this.scene.add(this.camera);

    this.setupLighting();

    // Instantiate modular subsystems
    this.sound = new SoundEngine();
    this.xrManager = new XRSessionManager();
    this.anchors = new SpatialAnchorManager();
    this.room = new RoomUnderstanding(this.scene);
    this.hands = new HandGestureTracker(this.scene);
    this.destruction = new DestructionSystem(this.scene, this.room, this.anchors, this.sound);
    this.portals = new PortalSystem(this.scene, this.anchors, this.sound);
    this.windSlash = new WindSlashSystem(this.scene, this.room, this.destruction, this.sound);
    this.blackHole = new BlackHoleFinale(this.scene, this.room, this.anchors, this.sound);
    this.voice = new VoiceCommandEngine();
    this.spatialUI = new SpatialDiegeticUI(this.scene);

    // Desktop & 2D fallback interactive simulator
    this.simulator = new DesktopSimulator(canvas, this.camera, {
      onFirePrimary: (origin, dir, mode) => this.handleDesktopPrimaryAction(origin, dir, mode),
      onWindCharge: (active, ratio, mid, span) => {
        this.windSlash.setChargeState(active, ratio, mid, span);
      },
      onWindSlash: (origin, dir, axis, power) => {
        this.windSlash.launchSlash(origin, dir, axis, power);
        this.markProgress('windSlashed', 'Wind Cleave unleashed! (/ah/ vacuum slash)');
      },
      onGrabToggle: (origin, dir) => this.handleDesktopGrab(origin, dir),
      onTriggerBlackHole: (pos) => this.igniteBlackHole(pos),
      onQuickCommand: (cmd) => this.executeSemanticAction(cmd)
    });
    // Keep desktop controls paused while launch studio card is open
    this.simulator.setEnabled(false);

    // Pre-launch & HUD Onboarding UI
    this.ui = new OnboardingUI({
      onEnterXR: (opts) => void this.launchMixedReality(opts),
      onEnterSandbox: (opts) => void this.launchDesktopSandbox(opts),
      onSelectMode: (mode) => this.handleModeSelect(mode),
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
    const ambient = new THREE.AmbientLight(0xd8e4f2, 0.55);
    this.scene.add(ambient);

    const hemi = new THREE.HemisphereLight(0xe4effa, 0x3b352f, 1.35);
    this.scene.add(hemi);

    // Warm architectural ceiling cove key light
    const coveLight = new THREE.PointLight(0xffe1b8, 3.2, 15, 1.25);
    coveLight.position.set(0, 2.75, 0.25);
    this.scene.add(coveLight);

    // Cool twilight fill streaming from the panoramic front window
    const windowLight = new THREE.DirectionalLight(0x9bd3f5, 1.15);
    windowLight.position.set(0, 2.1, -3.4);
    this.scene.add(windowLight);

    // Subtle warm lamp rim accent near desk
    const deskLampLight = new THREE.PointLight(0xffad5c, 1.35, 5.5, 1.6);
    deskLampLight.position.set(0.3, 1.25, -1.9);
    this.scene.add(deskLampLight);
  }

  private async initializeCapabilities(): Promise<void> {
    const caps = await this.xrManager.probeCapabilities();
    this.ui.applyCapabilities(caps);
  }

  private async launchMixedReality(options: { enableVoice: boolean; enableCamera: boolean }): Promise<void> {
    this.sound.unlock();

    if (options.enableCamera) {
      const ok = await this.blackHole.enableLiveCameraScan();
      if (!ok) {
        this.ui.showToast('Camera stream unavailable — 360° spatial cubemap capture will be used.');
      }
    }

    const started = await this.xrManager.startSession(this.renderer, {
      onSessionStart: (session, isAR) => {
        this.isInActiveExperience = true;
        this.simulator.setEnabled(false);
        this.room.setPassthroughMode(isAR);
        this.ui.enterActiveView(isAR ? 'Meta Quest 3 AR' : 'Immersive VR');

        // Restore any persisted spatial portals from prior Quest 3 sessions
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

        // Show floating 3D in-headset guided onboarding checklist
        window.setTimeout(() => {
          this.spatialUI.showXROnboarding(this.progress, this.camera);
        }, 700);

        // If user has not run Quest Room Setup after 6s, provide invisible calibrated room cage
        if (isAR) {
          this.xrCageTimeout = window.setTimeout(() => {
            if (this.room.getRealXRSurfaceCount() === 0) {
              this.room.activateVirtualCageInAR();
              this.notify('Virtual spatial room cage active — crack window, wall, or ceiling anytime.');
            }
          }, 6200);
        }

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
        this.ui.showLaunchView('XR session ended — you can re-enter Quest 3 AR or continue in 3D Sandbox.');
        this.isInActiveExperience = false;
      },
      onStatus: (msg) => {
        this.ui.setLaunchStatus(msg);
        this.notify(msg);
      }
    });

    // Seamless fallback if clicked on a non-headset browser
    if (!started) {
      await this.launchDesktopSandbox(options);
    }
  }

  private async launchDesktopSandbox(options: { enableVoice: boolean; enableCamera: boolean }): Promise<void> {
    this.sound.unlock();
    this.isInActiveExperience = true;
    this.room.setPassthroughMode(false);
    this.simulator.setEnabled(true);
    this.ui.enterActiveView('3D Room Sandbox');
    this.ui.updateProgress(this.progress);
    this.room.triggerScanPulse(1.6);
    this.sound.playScanPulse();

    if (options.enableCamera) {
      const ok = await this.blackHole.enableLiveCameraScan();
      if (ok) {
        this.notify('360° live camera blend armed for the Black Hole Finale.');
      }
    }

    if (options.enableVoice && this.voice.isSupported()) {
      this.startVoiceListening();
    }

    this.notify('Room locked. Click to shoot, drag to look 360°, hold E for Wind Slash, or press B for Black Hole.');
  }

  private handleModeSelect(mode: PowerMode): void {
    const wasSame = this.currentMode === mode;
    this.currentMode = mode;
    this.simulator.setMode(mode);

    if (mode === 'wind-slash') {
      if (wasSame) {
        this.simulator.triggerChoreographedWindSlash();
      } else {
        this.notify('Wind Slash armed — click room or hold & release E (two-hand middle-finger pinch in Quest 3).');
      }
    } else if (mode === 'black-hole') {
      if (wasSame) {
        this.igniteBlackHole(this.simulator.getAimPoint(1.85));
      } else {
        this.notify('Black Hole 360° armed — click anywhere in the room (or press B) to open the singularity.');
      }
    } else if (mode === 'portal') {
      this.notify('Spatial Portal armed — click any wall, floor, or ceiling to anchor a dimensional portal.');
    } else if (mode === 'grab') {
      this.notify('Rip & Throw armed — click to tear chunks off surfaces & fling props across the room.');
    } else {
      this.notify('Kinetic Pulse armed — aim at windows, walls, or ceiling and click to blast.');
    }
  }

  private handleDesktopPrimaryAction(origin: THREE.Vector3, dir: THREE.Vector3, mode: PowerMode): void {
    if (this.blackHole.stage !== 'idle') return;
    if (mode === 'portal') {
      this.openPortalAlongRay(origin, dir);
      return;
    }
    this.destruction.fireProjectile(origin, dir);
  }

  private handleDesktopGrab(origin: THREE.Vector3, dir: THREE.Vector3): void {
    if (this.blackHole.stage !== 'idle') return;
    if (!this.desktopGrabHolding) {
      const grabbed = this.destruction.startGrab(origin, dir, 'right');
      if (grabbed) {
        this.desktopGrabHolding = true;
        this.markProgress('surfaceDamaged', 'Ripped chunk loose — click again to hurl it!');
      }
    } else {
      const throwVel = dir.clone().multiplyScalar(5.8).add(new THREE.Vector3(0, 1.2, 0));
      this.destruction.releaseGrab(throwVel, 'right');
      this.desktopGrabHolding = false;
      this.notify('Chunk hurled across the room!');
    }
  }

  private openPortalAlongRay(origin: THREE.Vector3, dir: THREE.Vector3): void {
    if (this.blackHole.stage !== 'idle') return;
    const hit = this.room.raycastSurfaces(origin, dir, 12);
    if (hit) {
      this.portals.spawnPortal(hit.point, hit.normal, 0.72, true);
      this.markProgress('portalOpened', `Spatial Portal anchored on ${hit.surface.label}.`);
    } else {
      const pos = origin.clone().addScaledVector(dir.clone().normalize(), 2.1);
      const normal = dir.clone().normalize().negate();
      this.portals.spawnPortal(pos, normal, 0.72, true);
      this.markProgress('portalOpened', 'Spatial Portal anchored in mid-air.');
    }
  }

  /**
   * Executes semantic room commands from Voice ("crack the window",
   * "destroy my wall", "destroy my ceiling", "black hole"), the 3D Left-Palm
   * Wrist Dock, or the bottom desktop HUD buttons.
   */
  private executeSemanticAction(action: VoiceIntent | WristActionId): void {
    this.sound.unlock();

    if (action === 'restore-room') {
      this.restoreEntireRoom();
      return;
    }

    if (action === 'rescan-room') {
      this.room.triggerScanPulse(2.6);
      this.sound.playScanPulse();
      void this.xrManager.triggerManualRoomCapture((msg) => this.notify(msg));
      return;
    }

    if (action === 'black-hole') {
      const pos = new THREE.Vector3();
      const fwd = new THREE.Vector3(0, 0, -1);
      this.camera.getWorldPosition(pos);
      fwd.applyQuaternion(this.camera.quaternion).normalize();
      this.igniteBlackHole(pos.addScaledVector(fwd, 1.8));
      return;
    }

    if (this.blackHole.stage !== 'idle') {
      this.notify('You are inside the 360° Cosmic Finale — say "Restore room" to return first.');
      return;
    }

    if (action === 'wind-slash') {
      if (this.xrManager.isActive()) {
        const pos = new THREE.Vector3();
        const fwd = new THREE.Vector3(0, 0, -1);
        const right = new THREE.Vector3(1, 0.25, 0);
        this.camera.getWorldPosition(pos);
        fwd.applyQuaternion(this.camera.quaternion).normalize();
        right.applyQuaternion(this.camera.quaternion).normalize();
        this.windSlash.launchSlash(pos.addScaledVector(fwd, 0.65), fwd, right, 1.0);
        this.markProgress('windSlashed', 'Wind Cleave Slash unleashed!');
      } else {
        this.simulator.triggerChoreographedWindSlash();
      }
      return;
    }

    if (action === 'open-portal') {
      const pos = new THREE.Vector3();
      const fwd = new THREE.Vector3(0, 0, -1);
      this.camera.getWorldPosition(pos);
      fwd.applyQuaternion(this.camera.quaternion).normalize();
      this.openPortalAlongRay(pos, fwd);
      return;
    }

    if (action === 'wreck-room') {
      this.triggerSemanticSurfaceDamage('window', 1.25);
      window.setTimeout(() => this.triggerSemanticSurfaceDamage('wall', 1.2), 220);
      window.setTimeout(() => this.triggerSemanticSurfaceDamage('ceiling', 1.25), 480);
      this.notify('Total room breach triggered across window, wall & ceiling!');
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
    const match = this.room.findSurfaceByIntent(targetType, this.camera);
    if (!match) {
      this.notify(`No ${targetType} surface detected yet — scan your room or look around.`);
      return;
    }

    // Offset slightly on repeat strikes so multiple cracks/holes spread dramatically across the surface
    const jitter = new THREE.Vector3(
      (Math.random() - 0.5) * Math.min(0.9, match.surface.width * 0.4),
      (Math.random() - 0.5) * Math.min(0.6, match.surface.height * 0.35),
      (Math.random() - 0.5) * 0.2
    );
    // Keep offset projected onto the surface tangent plane
    jitter.addScaledVector(match.hitNormal, -jitter.dot(match.hitNormal));
    const impactPoint = match.hitPoint.clone().add(jitter);

    this.destruction.damageSurface(match.surface, impactPoint, match.hitNormal, intensity);

    const verbs: Record<SemanticSurfaceType, string> = {
      window: 'Cracked the window',
      wall: 'Breached the wall',
      ceiling: 'Collapsed the ceiling',
      floor: 'Shattered the floor',
      door: 'Splintered the door',
      desk: 'Wrecked the desk',
      couch: 'Tore the couch',
      furniture: 'Wrecked room object',
      other: 'Damaged surface'
    };
    this.markProgress('surfaceDamaged', `${verbs[match.surface.semanticType]} (${match.surface.label}).`);
  }

  private igniteBlackHole(position: THREE.Vector3): void {
    if (this.blackHole.stage !== 'idle') return;
    this.desktopGrabHolding = false;
    this.markProgress('blackHoleTriggered', 'Black Hole Singularity ignited!');
    this.spatialUI.hideXROnboarding();

    this.blackHole.trigger(position, {
      onStageChange: (stage, message) => {
        this.notify(message, 5200);
        if (stage === 'collapsing') {
          this.destruction.setBreachesVisible(false);
        } else if (stage === 'finale') {
          this.destruction.setBreachesVisible(false);
          this.ui.setFinaleBannerVisible(!this.xrManager.isActive());
          this.spatialUI.setFinalePlaqueVisible(this.xrManager.isActive(), this.camera);
        }
      }
    });
  }

  private restoreEntireRoom(): void {
    this.blackHole.reset();
    this.destruction.clearAll();
    this.destruction.setBreachesVisible(true);
    this.portals.clearAll();
    this.windSlash.clearAll();
    this.room.restoreRoom();
    this.hands.resetBlackHoleLock();
    this.desktopGrabHolding = false;
    this.ui.setFinaleBannerVisible(false);
    this.spatialUI.setFinalePlaqueVisible(false);
    this.room.triggerScanPulse(1.5);
    this.sound.playScanPulse();
    this.notify('Room restored — all surfaces & spatial anchors reset.');
  }

  private startVoiceListening(): void {
    this.voice.start({
      onCommand: (intent, transcript) => {
        this.notify(`Voice: "${transcript}"`);
        this.executeSemanticAction(intent);
      },
      onTranscript: (text) => {
        if (text.length > 2) {
          this.ui.showToast(`Heard: "${text}"`, 1600);
        }
      },
      onStateChange: (listening, statusText) => {
        this.ui.setVoiceState(listening);
        if (statusText) this.ui.showToast(statusText, 2400);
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
        if (text.length > 2) {
          this.ui.showToast(`Heard: "${text}"`, 1600);
        }
      },
      onStateChange: (listening, statusText) => {
        this.ui.setVoiceState(listening);
        if (statusText) this.ui.showToast(statusText, 2400);
      }
    });
  }

  private markProgress(key: keyof OnboardingProgress, toastMsg: string): void {
    if (!this.progress[key]) {
      this.progress[key] = true;
      this.ui.updateProgress(this.progress);
      this.spatialUI.updateOnboardingProgress(this.progress, toastMsg);
    }
    this.notify(toastMsg);
  }

  private notify(message: string, durationMs = 3400): void {
    this.ui.showToast(message, durationMs);
    this.spatialUI.updateOnboardingProgress(this.progress, message);
  }

  private handleResize = (): void => {
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(window.innerWidth, window.innerHeight);
  };

  /**
   * Main stereo WebXR / 60fps desktop animation loop.
   */
  private renderLoop = (_timestamp: number, xrFrame?: XRFrame): void => {
    const dt = Math.min(0.05, this.clock.getDelta());
    const elapsed = this.clock.elapsedTime;
    const isXR = this.renderer.xr.isPresenting;
    const activeCam = isXR ? this.renderer.xr.getCamera() : this.camera;
    const frame = (xrFrame as QuestXRFrame | undefined) ?? null;
    const refSpace = isXR ? this.renderer.xr.getReferenceSpace() : null;

    // Gentle idle orbital breathing on pre-launch screen so the 3D room feels alive immediately
    if (!this.isInActiveExperience && !isXR) {
      this.camera.position.set(
        Math.sin(elapsed * 0.22) * 0.45,
        1.56 + Math.sin(elapsed * 0.4) * 0.04,
        1.28 + Math.cos(elapsed * 0.22) * 0.2
      );
      this.camera.lookAt(0, 1.5, -2.5);
    }

    // 1. Update live Meta Quest 3 planes, meshes, room capture prompt & spatial anchors
    this.room.updateFromXRFrame(frame, refSpace, dt);
    if (isXR) {
      this.xrManager.maybeInitiateRoomCapture(this.room.getRealXRSurfaceCount(), (msg) =>
        this.notify(msg)
      );
      this.anchors.update(frame, refSpace);
    }

    // 2. Track 25-joint Meta Quest 3 hands & fire gestures
    this.hands.update(frame, refSpace, activeCam, dt, {
      onIndexShoot: (origin, dir) => {
        if (this.blackHole.stage !== 'idle') return;
        this.destruction.fireProjectile(origin, dir);
      },
      onPortalPinch: (origin, dir) => {
        this.openPortalAlongRay(origin, dir);
      },
      onGrabStart: (handPos, dir, side) => {
        if (this.blackHole.stage !== 'idle') return;
        const ok = this.destruction.startGrab(handPos, dir, side);
        if (ok) this.markProgress('surfaceDamaged', 'Grabbed debris — swing & open hand to hurl!');
      },
      onGrabMove: (handPos, _vel, side) => {
        this.destruction.moveGrab(handPos, side);
      },
      onGrabRelease: (_handPos, vel, side) => {
        this.destruction.releaseGrab(vel, side);
      },
      onWindChargeUpdate: (active, charge, mid, span) => {
        if (this.blackHole.stage !== 'idle') return;
        this.windSlash.setChargeState(active, charge, mid, span);
      },
      onWindSlashRelease: (origin, dir, axis, power) => {
        if (this.blackHole.stage !== 'idle') return;
        this.windSlash.launchSlash(origin, dir, axis, power);
        this.markProgress('windSlashed', 'Two-hand middle-finger Wind Cleave unleashed!');
      },
      onBlackHoleCharge: (progress, center) => {
        this.blackHole.updateChargePreview(progress, center);
      },
      onBlackHoleTrigger: (center) => {
        this.igniteBlackHole(center);
      }
    });

    // 3. Desktop simulator look, walk, and animated hands
    if (!isXR && this.isInActiveExperience) {
      this.simulator.update(dt, elapsed, this.blackHole.stage === 'finale');
      if (this.desktopGrabHolding) {
        this.destruction.moveGrab(this.simulator.getAimPoint(1.15), 'right');
      }

      // Periodically update aimed semantic target readout on reticle (12Hz)
      if (elapsed - this.lastAimUpdate > 0.08) {
        this.lastAimUpdate = elapsed;
        if (this.blackHole.stage === 'finale') {
          this.ui.setTargetReadout('360° COSMIC VOID · ZERO-GRAVITY');
        } else {
          const origin = new THREE.Vector3();
          const dir = new THREE.Vector3(0, 0, -1);
          this.camera.getWorldPosition(origin);
          dir.applyQuaternion(this.camera.quaternion).normalize();
          const hit = this.room.raycastSurfaces(origin, dir, 12);
          if (hit) {
            this.ui.setTargetReadout(
              `${hit.surface.semanticType.toUpperCase()} · ${hit.surface.label}`
            );
          } else {
            this.ui.setTargetReadout('OPEN SPACE');
          }
        }
      }
    }

    // 4. Step physics, destruction, portals, wind slash, and Black Hole 360° Finale
    const bhPos = this.blackHole.getSingularityPosition();
    const bhPull = this.blackHole.getGravityPullStrength();

    this.room.updatePropsPhysics(dt, bhPos, bhPull);
    this.destruction.update(dt, elapsed, bhPos, bhPull, (surface) => {
      this.markProgress('surfaceDamaged', `Impacted ${surface.label}.`);
    });
    this.portals.update(dt, elapsed, bhPos, bhPull);
    this.windSlash.update(dt, elapsed, (surface) => {
      this.markProgress('windSlashed', `Wind Cleave sliced ${surface.label}!`);
    });
    this.blackHole.update(dt, elapsed, this.renderer, activeCam);

    // 5. Update 3D spatial diegetic UI (in-headset onboarding card & left-palm wrist dock)
    this.spatialUI.update(dt, activeCam, this.hands.frameState, isXR, (action) => {
      this.executeSemanticAction(action);
    });

    // 6. Sync spatial audio listener & anchor counter badge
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
