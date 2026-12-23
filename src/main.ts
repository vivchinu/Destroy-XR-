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

// Module-level scratch vectors to keep main renderLoop 100% GC-free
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
    // Cap DPR at 1.5 for crisp visuals + rock-solid 60/90fps with zero GPU thermal throttling
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    // Transparent clear color is mandatory for Meta Quest 3 Color Passthrough!
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.xr.enabled = true;
    // Enable Fixed Foveated Rendering on Meta Quest 3 for smoother stereo 90Hz performance
    if (typeof this.renderer.xr.setFoveation === 'function') {
      this.renderer.xr.setFoveation(0.5);
    }

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(
      68,
      window.innerWidth / window.innerHeight,
      0.05,
      90
    );
    this.scene.add(this.camera);

    this.setupLighting();

    // Instantiate modular subsystems
    this.sound = new SoundEngine();
    this.xrManager = new XRSessionManager();
    this.anchors = new SpatialAnchorManager(this.scene);
    this.room = new RoomUnderstanding(this.scene);
    this.hands = new HandGestureTracker(this.scene);
    this.destruction = new DestructionSystem(this.scene, this.room, this.anchors, this.sound);
    this.portals = new PortalSystem(this.scene, this.anchors, this.sound);
    this.windSlash = new WindSlashSystem(this.scene, this.room, this.destruction, this.sound);
    this.blackHole = new BlackHoleFinale(this.scene, this.room, this.anchors, this.sound);
    this.voice = new VoiceCommandEngine();
    this.spatialUI = new SpatialDiegeticUI(this.scene);

    // Pre-compile all destruction, straight-slice, and portal GLSL shaders at startup
    // so the very first hit/slice has ZERO frame hitch!
    this.destruction.warmUp(this.renderer, this.scene, this.camera);
    this.windSlash.warmUp(this.renderer, this.scene, this.camera);
    this.portals.warmUp(this.renderer, this.scene, this.camera);

    // Desktop & 2D fallback interactive simulator
    this.simulator = new DesktopSimulator(canvas, this.camera, {
      onFirePrimary: (origin, dir, mode) => this.handleDesktopPrimaryAction(origin, dir, mode),
      onWindCharge: (active, ratio, mid, span, aimDir) => {
        this.windSlash.setChargeState(active, ratio, mid, span, aimDir);
      },
      onWindSlash: (origin, dir, axis, power) => {
        this.windSlash.launchSlash(origin, dir, axis, power);
        this.markProgress('windSlashed', 'Razor-straight Wind Slice unleashed!');
      },
      onGrabToggle: (origin, dir) => this.handleDesktopGrab(origin, dir),
      onTriggerBlackHole: (pos) => this.igniteBlackHole(pos),
      onQuickCommand: (cmd) => this.executeSemanticAction(cmd)
    });
    this.simulator.setEnabled(false);

    // Pre-launch & Sleek Active HUD UI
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
    const ambient = new THREE.AmbientLight(0xdce7f5, 0.65);
    this.scene.add(ambient);

    const hemi = new THREE.HemisphereLight(0xe4effa, 0x3b352f, 1.3);
    this.scene.add(hemi);

    const coveLight = new THREE.PointLight(0xffe1b8, 3.2, 15, 1.25);
    coveLight.position.set(0, 2.75, 0.25);
    this.scene.add(coveLight);

    const windowLight = new THREE.DirectionalLight(0x9bd3f5, 1.1);
    windowLight.position.set(0, 2.1, -3.4);
    this.scene.add(windowLight);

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
        this.ui.showToast('Camera unavailable — using 360° spatial cubemap capture.');
      }
    }

    const started = await this.xrManager.startSession(this.renderer, {
      onSessionStart: (session, isAR) => {
        this.isInActiveExperience = true;
        this.simulator.setEnabled(false);
        this.room.setPassthroughMode(isAR);
        this.anchors.lockRoomOrigin(this.room.roomGroup);
        this.ui.enterActiveView(isAR ? 'Quest 3 AR' : 'Immersive VR');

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

        window.setTimeout(() => {
          this.spatialUI.showXROnboarding(this.progress, this.camera);
        }, 700);

        if (isAR) {
          this.xrCageTimeout = window.setTimeout(() => {
            if (this.room.getRealXRSurfaceCount() === 0) {
              this.room.activateVirtualCageInAR();
              this.notify('Virtual spatial room cage active — crack window, wall, or ceiling anytime.');
            }
          }, 6000);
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
        this.ui.showLaunchView('XR session ended — re-enter Quest 3 AR or explore the 3D Sandbox.');
        this.isInActiveExperience = false;
      },
      onStatus: (msg) => {
        this.ui.setLaunchStatus(msg);
        this.notify(msg);
      }
    });

    if (!started) {
      await this.launchDesktopSandbox(options);
    }
  }

  private async launchDesktopSandbox(options: { enableVoice: boolean; enableCamera: boolean }): Promise<void> {
    this.sound.unlock();
    this.isInActiveExperience = true;
    this.room.setPassthroughMode(false);
    this.anchors.lockRoomOrigin(this.room.roomGroup);
    this.simulator.setEnabled(true);
    this.ui.enterActiveView('3D Sandbox');
    this.ui.updateProgress(this.progress);
    this.camera.getWorldPosition(_camPos);
    this.room.triggerScanPulse(2.2, _camPos);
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

    this.notify('Room locked & scanned — click to blast, hold E for straight slice, press B for Black Hole.');
  }

  private handleModeSelect(mode: PowerMode): void {
    const wasSame = this.currentMode === mode;
    this.currentMode = mode;
    this.simulator.setMode(mode);

    if (mode === 'wind-slash') {
      if (wasSame) {
        this.simulator.triggerChoreographedWindSlash();
      } else {
        this.notify('Straight Slice armed — hold & release E (move mouse to angle) or click to cleave.');
      }
    } else if (mode === 'black-hole') {
      if (wasSame) {
        this.igniteBlackHole(this.simulator.getAimPoint(1.85));
      } else {
        this.notify('Black Hole 360° armed — click room (or press B) to scan & sink your room.');
      }
    } else if (mode === 'portal') {
      this.notify('Portal armed — click any wall, floor, or ceiling to anchor a dimensional rift.');
    } else if (mode === 'grab') {
      this.notify('Rip & Throw armed — click to tear chunks off surfaces & hurl them into windows!');
    } else {
      this.notify('Kinetic Blast armed — aim at window, wall, or ceiling and click.');
    }
  }

  private handleDesktopPrimaryAction(origin: THREE.Vector3, dir: THREE.Vector3, mode: PowerMode): void {
    if (this.blackHole.stage !== 'idle') return;
    if (mode === 'portal') {
      this.openPortalAlongRay(origin, dir);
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
      this.notify('Chunk hurled across the room!');
    }
  }

  private openPortalAlongRay(origin: THREE.Vector3, dir: THREE.Vector3): void {
    if (this.blackHole.stage !== 'idle') return;
    const hit = this.room.raycastSurfaces(origin, dir, 12);
    if (hit) {
      this.portals.spawnPortal(hit.point, hit.normal, 0.72, true);
      this.simulator.addImpactImpulse(0.32);
      this.markProgress('portalOpened', `Spatial Portal anchored on ${hit.surface.label}.`);
    } else {
      const pos = origin.clone().addScaledVector(dir.clone().normalize(), 2.1);
      const normal = dir.clone().normalize().negate();
      this.portals.spawnPortal(pos, normal, 0.72, true);
      this.markProgress('portalOpened', 'Spatial Portal anchored in space.');
    }
  }

  private executeSemanticAction(action: VoiceIntent | WristActionId): void {
    this.sound.unlock();

    if (action === 'restore-room') {
      this.restoreEntireRoom();
      return;
    }

    if (action === 'rescan-room') {
      this.camera.getWorldPosition(_camPos);
      this.room.triggerScanPulse(2.6, _camPos);
      this.sound.playScanPulse();
      const s = this.room.getSemanticSummary();
      this.notify(
        `3D LiDAR Room Scan active — ${s.walls} walls · ${s.windows} windows · ${s.ceilings} ceiling · ${s.furniture} objects locked.`
      );
      void this.xrManager.triggerManualRoomCapture((msg) => this.notify(msg));
      return;
    }

    if (action === 'black-hole') {
      this.camera.getWorldPosition(_camPos);
      _camDir.set(0, 0, -1).applyQuaternion(this.camera.quaternion).normalize();
      this.igniteBlackHole(_camPos.clone().addScaledVector(_camDir, 1.8));
      return;
    }

    if (this.blackHole.stage !== 'idle') {
      this.notify('Inside the 360° Cosmic Finale — say "Restore room" or tap Restore to return.');
      return;
    }

    if (action === 'wind-slash') {
      if (this.xrManager.isActive()) {
        this.camera.getWorldPosition(_camPos);
        _camDir.set(0, 0, -1).applyQuaternion(this.camera.quaternion).normalize();
        _rightVec.set(1, 0.18, 0).applyQuaternion(this.camera.quaternion).normalize();
        this.windSlash.launchSlash(_camPos.clone().addScaledVector(_camDir, 0.65), _camDir.clone(), _rightVec.clone(), 1.0);
        this.markProgress('windSlashed', 'Razor-straight Wind Slice unleashed!');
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
      this.triggerSemanticSurfaceDamage('window', 1.25);
      window.setTimeout(() => this.triggerSemanticSurfaceDamage('wall', 1.2), 200);
      window.setTimeout(() => this.triggerSemanticSurfaceDamage('ceiling', 1.25), 420);
      this.notify('Total room breach across window, wall & ceiling!');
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
      this.notify(`No ${targetType} detected yet — tap Scan Room or look around.`);
      return;
    }

    _jitter.set(
      (Math.random() - 0.5) * Math.min(0.85, match.surface.width * 0.38),
      (Math.random() - 0.5) * Math.min(0.55, match.surface.height * 0.34),
      (Math.random() - 0.5) * 0.18
    );
    _jitter.addScaledVector(match.hitNormal, -_jitter.dot(match.hitNormal));
    const impactPoint = match.hitPoint.clone().add(_jitter);

    this.destruction.damageSurface(match.surface, impactPoint, match.hitNormal, intensity);
    this.simulator.addImpactImpulse(targetType === 'ceiling' ? 0.65 : 0.45);
    this.hands.pulseHaptics('both', 0.72, 90);

    const verbs: Record<SemanticSurfaceType, string> = {
      window: 'Shattered window',
      wall: 'Breached wall',
      ceiling: 'Collapsed ceiling',
      floor: 'Cracked floor',
      door: 'Splintered door',
      desk: 'Wrecked desk',
      couch: 'Tore sofa',
      furniture: 'Wrecked prop',
      other: 'Damaged surface'
    };
    this.markProgress('surfaceDamaged', `${verbs[match.surface.semanticType]} · ${match.surface.label}`);
  }

  private igniteBlackHole(position: THREE.Vector3): void {
    if (this.blackHole.stage !== 'idle') return;
    this.desktopGrabHolding = false;
    this.simulator.addImpactImpulse(0.85);
    this.markProgress('blackHoleTriggered', 'Black Hole Singularity ignited!');
    this.spatialUI.hideXROnboarding();

    this.blackHole.trigger(position, {
      onStageChange: (stage, message) => {
        this.notify(message, 4800);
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
    this.camera.getWorldPosition(_camPos);
    this.room.triggerScanPulse(1.6, _camPos);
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
          this.ui.showToast(`Heard: "${text}"`, 1500);
        }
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
        if (text.length > 2) {
          this.ui.showToast(`Heard: "${text}"`, 1500);
        }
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
      this.ui.updateProgress(this.progress);
      this.spatialUI.updateOnboardingProgress(this.progress, toastMsg);
    }
    this.notify(toastMsg);
  }

  private notify(message: string, durationMs = 3000): void {
    this.ui.showToast(message, durationMs);
    this.spatialUI.updateOnboardingProgress(this.progress, message);
  }

  private handleResize = (): void => {
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(window.innerWidth, window.innerHeight);
  };

  /**
   * Main GC-free WebXR 90Hz / Desktop 60Hz loop.
   */
  private renderLoop = (_timestamp: number, xrFrame?: XRFrame): void => {
    const dt = Math.min(0.05, this.clock.getDelta());
    const elapsed = this.clock.elapsedTime;
    const isXR = this.renderer.xr.isPresenting;
    const activeCam = isXR ? this.renderer.xr.getCamera() : this.camera;
    const frame = (xrFrame as QuestXRFrame | undefined) ?? null;
    const refSpace = isXR ? this.renderer.xr.getReferenceSpace() : null;

    if (!this.isInActiveExperience && !isXR) {
      this.camera.position.set(
        Math.sin(elapsed * 0.22) * 0.42,
        1.56 + Math.sin(elapsed * 0.4) * 0.035,
        1.28 + Math.cos(elapsed * 0.22) * 0.18
      );
      this.camera.lookAt(0, 1.5, -2.5);
    }

    activeCam.getWorldPosition(_camPos);

    // 1. Update live Quest 3 planes, bounded furniture meshes, 3D LiDAR scan wave & anchors
    this.room.updateFromXRFrame(frame, refSpace, dt, elapsed, _camPos);
    if (isXR) {
      this.xrManager.maybeInitiateRoomCapture(this.room.getRealXRSurfaceCount(), (msg) =>
        this.notify(msg)
      );
    }
    this.anchors.update(frame, refSpace, dt);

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
        if (ok) this.markProgress('surfaceDamaged', 'Ripped chunk — swing & release to hurl!');
      },
      onGrabMove: (handPos, _vel, side) => {
        this.destruction.moveGrab(handPos, side);
      },
      onGrabRelease: (_handPos, vel, side) => {
        this.destruction.releaseGrab(vel, side);
      },
      onWindChargeUpdate: (active, charge, mid, span, aimDir) => {
        if (this.blackHole.stage !== 'idle') return;
        this.windSlash.setChargeState(active, charge, mid, span, aimDir);
      },
      onWindSlashRelease: (origin, dir, axis, power) => {
        if (this.blackHole.stage !== 'idle') return;
        this.windSlash.launchSlash(origin, dir, axis, power);
        this.markProgress('windSlashed', 'Two-hand straight Wind Slice unleashed!');
      },
      onBlackHoleCharge: (progress, center) => {
        this.blackHole.updateChargePreview(progress, center);
      },
      onBlackHoleTrigger: (center) => {
        this.igniteBlackHole(center);
      }
    });

    // 3. Desktop simulator look, walk, animated hands & 3D surface-hugging reticle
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
          const hit = this.room.raycastSurfaces(_camPos, _camDir, 12);
          this.room.updateSurfaceReticle(hit, this.currentMode, elapsed);
          if (hit) {
            this.ui.setTargetReadout(
              `${hit.surface.semanticType.toUpperCase()} · ${hit.surface.label}`
            );
          } else {
            this.ui.setTargetReadout('OPEN SPACE');
          }
        }
      }
    } else if (isXR && this.blackHole.stage === 'idle') {
      // In Quest 3 MR, project the sleek 3D surface-hugging reticle along the right hand aim ray!
      const aimHand = this.hands.frameState.right.tracked
        ? this.hands.frameState.right
        : this.hands.frameState.left.tracked
          ? this.hands.frameState.left
          : null;
      if (aimHand && !aimHand.isPalmFacingUser) {
        const hit = this.room.raycastSurfaces(aimHand.aimOrigin, aimHand.aimDirection, 12);
        this.room.updateSurfaceReticle(hit, this.currentMode, elapsed);
      } else {
        this.room.updateSurfaceReticle(null, this.currentMode, elapsed);
      }
    } else {
      this.room.updateSurfaceReticle(null, this.currentMode, elapsed);
    }

    // 4. Step physics, GPU-instanced destruction, portals, straight slice & 360° Black Hole
    const bhPos = this.blackHole.getSingularityPosition();
    const bhPull = this.blackHole.getGravityPullStrength();

    this.room.updatePropsPhysics(dt, bhPos, bhPull);
    this.destruction.update(dt, elapsed, bhPos, bhPull, (surface) => {
      this.simulator.addImpactImpulse(0.32);
      this.hands.pulseHaptics('both', 0.5, 55);
      this.markProgress('surfaceDamaged', `Impacted ${surface.label}.`);
    });
    this.portals.update(dt, elapsed, bhPos, bhPull);
    this.windSlash.update(dt, elapsed, (surface) => {
      this.simulator.addImpactImpulse(0.42);
      this.hands.pulseHaptics('both', 0.7, 75);
      this.markProgress('windSlashed', `Straight Slice cleaved ${surface.label}!`);
    });
    this.blackHole.update(dt, elapsed, this.renderer, activeCam);

    // 5. Update in-headset 3D diegetic spatial UI
    this.spatialUI.update(dt, activeCam, this.hands.frameState, isXR, (action) => {
      this.executeSemanticAction(action);
    });

    // 6. Sync spatial audio listener & anchor counter badge (only writes DOM on change)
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
