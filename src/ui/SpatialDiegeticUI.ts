import * as THREE from 'three';
import type { GestureFrame, OnboardingProgress } from '../types/xr';

export type WristActionId =
  | 'crack-window'
  | 'destroy-wall'
  | 'destroy-ceiling'
  | 'open-portal'
  | 'wind-slash'
  | 'black-hole'
  | 'rescan-room'
  | 'restore-room';

interface WristButtonDef {
  id: WristActionId;
  label: string;
  accent: string;
  col: number;
  row: number;
}

const WRIST_BUTTONS: WristButtonDef[] = [
  { id: 'crack-window', label: 'Crack Window', accent: '#7ce5ff', col: 0, row: 0 },
  { id: 'destroy-wall', label: 'Destroy Wall', accent: '#f0a24f', col: 1, row: 0 },
  { id: 'destroy-ceiling', label: 'Collapse Ceiling', accent: '#f2c16b', col: 0, row: 1 },
  { id: 'open-portal', label: 'Open Portal', accent: '#4ee6c0', col: 1, row: 1 },
  { id: 'wind-slash', label: 'Wind Slash', accent: '#75f6ff', col: 0, row: 2 },
  { id: 'black-hole', label: 'Black Hole 360°', accent: '#ff7d3b', col: 1, row: 2 },
  { id: 'rescan-room', label: 'Scan Room', accent: '#b7c7d9', col: 0, row: 3 },
  { id: 'restore-room', label: 'Restore Room', accent: '#c9d4df', col: 1, row: 3 }
];

/**
 * In-Headset 3D Spatial Diegetic UI for Meta Quest 3 WebXR sessions:
 * 1) Guided 3D Onboarding Checklist card floating comfortably in front of the user
 *    that ticks off each mechanic live as you perform it
 * 2) Left-Palm 3D Wrist Command Dock that unfurls when you turn your left palm
 *    toward your face and responds to right-hand index pokes
 * 3) Serene 3D Cosmic Finale Plaque shown while floating inside 360° space
 */
export class SpatialDiegeticUI {
  public readonly uiGroup = new THREE.Group();

  // Floating 3D Onboarding Checklist panel (visible in XR until dismissed or completed)
  private onboardingMesh: THREE.Mesh;
  private onboardingCanvas: HTMLCanvasElement;
  private onboardingTex: THREE.CanvasTexture;
  private onboardingVisible = false;
  private onboardingAutoHideTimer = 0;

  // Left-Palm 3D Wrist Command Dock
  private wristGroup = new THREE.Group();
  private wristCanvas: HTMLCanvasElement;
  private wristTex: THREE.CanvasTexture;
  private wristPanelMesh: THREE.Mesh;
  private wristHoveredId: WristActionId | null = null;
  private wristClickCooldown = 0;

  // Floating 3D Status Toast & Cosmic Finale Plaque
  private finaleMesh: THREE.Mesh;
  private finaleCanvas: HTMLCanvasElement;
  private finaleTex: THREE.CanvasTexture;

  private lastToastText = '';

  constructor(scene: THREE.Scene) {
    this.uiGroup.name = 'DestroyXR_SpatialUI';
    scene.add(this.uiGroup);

    // 1. Guided 3D Onboarding Card
    this.onboardingCanvas = document.createElement('canvas');
    this.onboardingCanvas.width = 768;
    this.onboardingCanvas.height = 512;
    this.onboardingTex = new THREE.CanvasTexture(this.onboardingCanvas);
    this.onboardingTex.colorSpace = THREE.SRGBColorSpace;

    this.onboardingMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(0.76, 0.51),
      new THREE.MeshBasicMaterial({
        map: this.onboardingTex,
        transparent: true,
        depthWrite: false
      })
    );
    this.onboardingMesh.visible = false;
    this.uiGroup.add(this.onboardingMesh);

    // 2. Left-Palm Wrist Command Dock (28cm x 24cm floating beside left palm)
    this.wristCanvas = document.createElement('canvas');
    this.wristCanvas.width = 640;
    this.wristCanvas.height = 540;
    this.wristTex = new THREE.CanvasTexture(this.wristCanvas);
    this.wristTex.colorSpace = THREE.SRGBColorSpace;

    this.wristPanelMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(0.28, 0.236),
      new THREE.MeshBasicMaterial({
        map: this.wristTex,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide
      })
    );
    this.wristGroup.add(this.wristPanelMesh);
    this.wristGroup.visible = false;
    this.uiGroup.add(this.wristGroup);

    // 3. Cosmic 360° Space Finale Plaque
    this.finaleCanvas = document.createElement('canvas');
    this.finaleCanvas.width = 896;
    this.finaleCanvas.height = 256;
    this.finaleTex = new THREE.CanvasTexture(this.finaleCanvas);
    this.finaleTex.colorSpace = THREE.SRGBColorSpace;

    this.finaleMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(1.18, 0.34),
      new THREE.MeshBasicMaterial({
        map: this.finaleTex,
        transparent: true,
        depthWrite: false
      })
    );
    this.finaleMesh.visible = false;
    this.uiGroup.add(this.finaleMesh);

    this.drawWristPanel();
    this.drawFinalePlaque();
  }

  public showXROnboarding(progress: OnboardingProgress, camera: THREE.Camera): void {
    this.onboardingVisible = true;
    this.onboardingAutoHideTimer = 0;
    this.redrawOnboarding(progress, 'Look around & try each gesture or voice command');

    // Place card comfortably 1.35m in front of user at eye height
    const pos = new THREE.Vector3();
    const fwd = new THREE.Vector3(0, 0, -1);
    camera.getWorldPosition(pos);
    fwd.applyQuaternion(camera.quaternion);
    fwd.y = 0;
    if (fwd.lengthSq() < 0.001) fwd.set(0, 0, -1);
    fwd.normalize();

    this.onboardingMesh.position.copy(pos).addScaledVector(fwd, 1.38);
    this.onboardingMesh.position.y = Math.max(1.25, pos.y - 0.06);
    this.onboardingMesh.lookAt(pos);
    this.onboardingMesh.visible = true;
  }

  public hideXROnboarding(): void {
    this.onboardingVisible = false;
    this.onboardingMesh.visible = false;
  }

  public updateOnboardingProgress(progress: OnboardingProgress, statusLine?: string): void {
    if (statusLine) this.lastToastText = statusLine;
    if (!this.onboardingVisible) return;
    this.redrawOnboarding(progress, this.lastToastText);

    const allDone =
      progress.roomLocked &&
      progress.surfaceDamaged &&
      progress.portalOpened &&
      progress.windSlashed;
    if (allDone && this.onboardingAutoHideTimer === 0) {
      this.onboardingAutoHideTimer = 4.5;
    }
  }

  public setFinalePlaqueVisible(visible: boolean, camera?: THREE.Camera): void {
    this.finaleMesh.visible = visible;
    if (visible && camera) {
      const pos = new THREE.Vector3();
      const fwd = new THREE.Vector3(0, 0, -1);
      camera.getWorldPosition(pos);
      fwd.applyQuaternion(camera.quaternion);
      fwd.y = 0;
      if (fwd.lengthSq() < 0.001) fwd.set(0, 0, -1);
      fwd.normalize();
      this.finaleMesh.position.copy(pos).addScaledVector(fwd, 2.2);
      this.finaleMesh.position.y = pos.y + 0.22;
      this.finaleMesh.lookAt(pos);
    }
  }

  /**
   * Updates the 3D Left-Palm Wrist Command Dock (tracking palm pose + right index poke)
   * and auto-fades completed onboarding cards.
   */
  public update(
    dt: number,
    camera: THREE.Camera,
    gestures: GestureFrame,
    isXRSession: boolean,
    onWristAction: (action: WristActionId) => void
  ): void {
    if (this.wristClickCooldown > 0) {
      this.wristClickCooldown = Math.max(0, this.wristClickCooldown - dt);
    }

    if (this.onboardingVisible && this.onboardingAutoHideTimer > 0) {
      this.onboardingAutoHideTimer -= dt;
      if (this.onboardingAutoHideTimer <= 0) {
        this.hideXROnboarding();
      }
    }

    // Gently keep finale plaque facing user
    if (this.finaleMesh.visible) {
      const camPos = new THREE.Vector3();
      camera.getWorldPosition(camPos);
      this.finaleMesh.lookAt(camPos);
    }

    if (!isXRSession) {
      this.wristGroup.visible = false;
      return;
    }

    // Show Wrist Command Dock whenever left palm faces user and not charging wind slash
    const showWrist =
      gestures.left.tracked &&
      gestures.left.isPalmFacingUser &&
      !gestures.twoHandMiddlePinch &&
      !gestures.twoHandBlackHolePose;

    this.wristGroup.visible = showWrist;
    if (!showWrist) {
      if (this.wristHoveredId !== null) {
        this.wristHoveredId = null;
        this.drawWristPanel();
      }
      return;
    }

    const headPos = new THREE.Vector3();
    camera.getWorldPosition(headPos);
    const panelPos = gestures.left.palmPos
      .clone()
      .addScaledVector(gestures.left.palmNormal, 0.08)
      .add(new THREE.Vector3(0, 0.14, 0));

    this.wristGroup.position.lerp(panelPos, 0.35);
    this.wristGroup.lookAt(headPos);

    // Check right-hand index-tip poke against the 3D Wrist Command Dock!
    let hovered: WristActionId | null = null;
    if (gestures.right.tracked) {
      const localTip = this.wristPanelMesh.worldToLocal(gestures.right.indexTip.clone());
      const halfW = 0.14;
      const halfH = 0.118;
      if (Math.abs(localTip.x) <= halfW && Math.abs(localTip.y) <= halfH && Math.abs(localTip.z) < 0.065) {
        const u = (localTip.x + halfW) / (halfW * 2); // 0..1 left-right
        const v = 1 - (localTip.y + halfH) / (halfH * 2); // 0..1 top-bottom
        if (v > 0.16) {
          const col = u < 0.5 ? 0 : 1;
          const row = Math.min(3, Math.max(0, Math.floor(((v - 0.16) / 0.84) * 4)));
          const match = WRIST_BUTTONS.find((b) => b.col === col && b.row === row);
          if (match) {
            hovered = match.id;
            if (Math.abs(localTip.z) < 0.028 && this.wristClickCooldown <= 0) {
              this.wristClickCooldown = 0.7;
              onWristAction(match.id);
            }
          }
        }
      }
    }

    if (hovered !== this.wristHoveredId) {
      this.wristHoveredId = hovered;
      this.drawWristPanel();
    }
  }

  private redrawOnboarding(progress: OnboardingProgress, statusLine: string): void {
    const ctx = this.onboardingCanvas.getContext('2d')!;
    const w = this.onboardingCanvas.width;
    const h = this.onboardingCanvas.height;

    ctx.clearRect(0, 0, w, h);

    // Sleek dark obsidian spatial card
    ctx.fillStyle = 'rgba(14, 18, 24, 0.90)';
    this.roundRect(ctx, 12, 12, w - 24, h - 24, 24);
    ctx.fill();
    ctx.strokeStyle = 'rgba(220, 232, 242, 0.22)';
    ctx.lineWidth = 2;
    ctx.stroke();

    // Header
    ctx.fillStyle = '#f2a950';
    ctx.font = '600 18px system-ui, -apple-system, sans-serif';
    ctx.fillText('DESTROY XR · SPATIAL ONBOARDING', 44, 62);

    ctx.fillStyle = '#eef3f8';
    ctx.font = '700 32px system-ui, -apple-system, sans-serif';
    ctx.fillText('Your Room Is Live', 44, 104);

    // Step rows
    const rows: Array<{ done: boolean; title: string; hint: string }> = [
      {
        done: progress.roomLocked,
        title: '1. Spatial Room Lock',
        hint: 'Quest planes & anchors active — turn left palm up anytime for Wrist Dock'
      },
      {
        done: progress.surfaceDamaged,
        title: '2. Shatter & Wreck Surfaces',
        hint: 'Index-Pinch to shoot · Fist to rip/throw · Say "Crack the window" / "Destroy my wall"'
      },
      {
        done: progress.portalOpened,
        title: '3. Open a Spatial Portal',
        hint: 'Ring-Finger Pinch on any wall or say "Open portal"'
      },
      {
        done: progress.windSlashed,
        title: '4. Two-Hand Middle-Finger Wind Slash',
        hint: 'Pinch Thumb + Middle Finger on BOTH hands, then flick to cleave!'
      },
      {
        done: progress.blackHoleTriggered,
        title: '5. Black Hole 360° Space Finale',
        hint: 'Face both open palms together or say "Black hole" to sink your room'
      }
    ];

    let y = 152;
    for (const r of rows) {
      // Status badge circle
      ctx.beginPath();
      ctx.arc(58, y + 10, 12, 0, Math.PI * 2);
      ctx.fillStyle = r.done ? '#47d9b8' : 'rgba(255,255,255,0.12)';
      ctx.fill();
      if (r.done) {
        ctx.strokeStyle = '#0c1218';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(52, y + 10);
        ctx.lineTo(56, y + 15);
        ctx.lineTo(65, y + 5);
        ctx.stroke();
      }

      ctx.fillStyle = r.done ? '#98f5df' : '#eef3f8';
      ctx.font = '600 22px system-ui, -apple-system, sans-serif';
      ctx.fillText(r.title, 86, y + 14);

      ctx.fillStyle = '#9aa8b8';
      ctx.font = '400 17px system-ui, -apple-system, sans-serif';
      ctx.fillText(r.hint, 86, y + 38);
      y += 62;
    }

    // Bottom live status bar
    ctx.fillStyle = 'rgba(255, 255, 255, 0.06)';
    this.roundRect(ctx, 36, h - 68, w - 72, 42, 10);
    ctx.fill();
    ctx.fillStyle = '#80e5f5';
    ctx.font = '500 17px monospace';
    ctx.fillText(statusLine.slice(0, 62), 52, h - 41);

    this.onboardingTex.needsUpdate = true;
  }

  private drawWristPanel(): void {
    const ctx = this.wristCanvas.getContext('2d')!;
    const w = this.wristCanvas.width;
    const h = this.wristCanvas.height;

    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(13, 17, 23, 0.92)';
    this.roundRect(ctx, 8, 8, w - 16, h - 16, 24);
    ctx.fill();
    ctx.strokeStyle = 'rgba(215, 228, 240, 0.24)';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = '#f2a950';
    ctx.font = '700 22px system-ui, -apple-system, sans-serif';
    ctx.fillText('PALM COMMAND DOCK · POKE TO TRIGGER', 28, 52);

    const padX = 24;
    const topY = 82;
    const gap = 14;
    const btnW = (w - padX * 2 - gap) / 2;
    const btnH = (h - topY - 26 - gap * 3) / 4;

    for (const btn of WRIST_BUTTONS) {
      const bx = padX + btn.col * (btnW + gap);
      const by = topY + btn.row * (btnH + gap);
      const isHover = this.wristHoveredId === btn.id;

      ctx.fillStyle = isHover ? 'rgba(255, 255, 255, 0.16)' : 'rgba(255, 255, 255, 0.06)';
      this.roundRect(ctx, bx, by, btnW, btnH, 14);
      ctx.fill();

      ctx.fillStyle = btn.accent;
      this.roundRect(ctx, bx, by + 12, 6, btnH - 24, 3);
      ctx.fill();

      ctx.fillStyle = '#f2f6fa';
      ctx.font = '600 24px system-ui, -apple-system, sans-serif';
      ctx.fillText(btn.label, bx + 22, by + btnH / 2 + 8);
    }

    this.wristTex.needsUpdate = true;
  }

  private drawFinalePlaque(): void {
    const ctx = this.finaleCanvas.getContext('2d')!;
    const w = this.finaleCanvas.width;
    const h = this.finaleCanvas.height;

    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(8, 13, 22, 0.78)';
    this.roundRect(ctx, 16, 16, w - 32, h - 32, 26);
    ctx.fill();
    ctx.strokeStyle = 'rgba(130, 225, 245, 0.35)';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.fillStyle = '#7ce5ff';
    ctx.font = '600 22px monospace';
    ctx.fillText('360° ROOM CAPTURED · REALITY DISSOLVED', w / 2, 82);

    ctx.fillStyle = '#f5f8fc';
    ctx.font = '700 44px system-ui, -apple-system, sans-serif';
    ctx.fillText('Floating Inside 360° Space', w / 2, 142);

    ctx.fillStyle = '#b4c5d6';
    ctx.font = '400 22px system-ui, -apple-system, sans-serif';
    ctx.fillText('Look 360° around · Say "Restore Room" or use Restore to return', w / 2, 194);
    ctx.textAlign = 'left';

    this.finaleTex.needsUpdate = true;
  }

  private roundRect(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    r: number
  ): void {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }
}
