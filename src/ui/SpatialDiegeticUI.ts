import * as THREE from 'three';
import type { GestureFrame, OnboardingProgress, WorldArena } from '../types/xr';

export type WristActionId =
  | 'crack-window'
  | 'destroy-wall'
  | 'destroy-ceiling'
  | 'open-portal'
  | 'wind-slash'
  | 'black-hole'
  | 'rescan-room'
  | 'restore-room'
  | 'fight-boss'
  | 'next-domain'
  | 'grab-mode'
  | 'wreck-room';

interface WristButtonDef {
  id: WristActionId;
  label: string;
  accent: string;
  col: number;
  row: number;
}

const ROOM_WRIST_BUTTONS: WristButtonDef[] = [
  { id: 'crack-window', label: 'Crack Window', accent: '#7ce5ff', col: 0, row: 0 },
  { id: 'destroy-wall', label: 'Destroy Wall', accent: '#f0a24f', col: 1, row: 0 },
  { id: 'destroy-ceiling', label: 'Collapse Ceiling', accent: '#f2c16b', col: 0, row: 1 },
  { id: 'open-portal', label: 'Open Portal', accent: '#4ee6c0', col: 1, row: 1 },
  { id: 'wind-slash', label: 'Wind Slash', accent: '#75f6ff', col: 0, row: 2 },
  { id: 'black-hole', label: 'Black Hole 360°', accent: '#ff7d3b', col: 1, row: 2 },
  { id: 'rescan-room', label: 'Scan Room', accent: '#b7c7d9', col: 0, row: 3 },
  { id: 'restore-room', label: 'Restore Room', accent: '#c9d4df', col: 1, row: 3 }
];

const OPEN_WORLD_WRIST_BUTTONS: WristButtonDef[] = [
  { id: 'fight-boss', label: '⚔ Boss Arena', accent: '#ff3b6b', col: 0, row: 0 },
  { id: 'next-domain', label: 'Next Domain', accent: '#7ce5ff', col: 1, row: 0 },
  { id: 'wind-slash', label: 'Dismantle', accent: '#ff2c55', col: 0, row: 1 },
  { id: 'wreck-room', label: 'Quake Fist', accent: '#f2a950', col: 1, row: 1 },
  { id: 'grab-mode', label: 'Force-Grab', accent: '#a882ff', col: 0, row: 2 },
  { id: 'open-portal', label: 'Open Portal', accent: '#4ee6c0', col: 1, row: 2 },
  { id: 'black-hole', label: 'Black Hole', accent: '#ff7d3b', col: 0, row: 3 },
  { id: 'restore-room', label: 'New Island', accent: '#dce6f2', col: 1, row: 3 }
];

const _headPos = new THREE.Vector3();
const _panelTarget = new THREE.Vector3();
const _chipPos = new THREE.Vector3();

/**
 * In-Headset 3D Spatial Diegetic UI for Meta Quest 3 WebXR sessions:
 * 1) Strict Hand-Visibility Gating: The Left-Palm 3D Command Dock & Right-Hand
 *    HUD Chip NEVER appear when your hands are hidden or untracked — they appear
 *    smoothly ONLY when your real hand is confidently visible in front of you!
 * 2) Guided 3D Onboarding Checklist card (auto-hides cleanly)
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

  // Left-Palm 3D Wrist Command Dock (strictly gated on left hand visibility!)
  private wristGroup = new THREE.Group();
  private wristCanvas: HTMLCanvasElement;
  private wristTex: THREE.CanvasTexture;
  private wristPanelMesh: THREE.Mesh;
  private wristHoveredId: WristActionId | null = null;
  private wristClickCooldown = 0;
  private wristWasVisible = false;
  private currentArena: WorldArena = 'anime-island';

  // Right-Hand Diegetic Status Chip (strictly gated on right hand visibility!)
  private rightChipMesh: THREE.Mesh;
  private rightChipCanvas: HTMLCanvasElement;
  private rightChipTex: THREE.CanvasTexture;
  private rightChipLastText = '';

  // Floating 3D Cosmic Finale Plaque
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

    // 3. Right-Hand Floating Status Chip (14cm x 4.6cm — ONLY visible when right hand is shown!)
    this.rightChipCanvas = document.createElement('canvas');
    this.rightChipCanvas.width = 384;
    this.rightChipCanvas.height = 112;
    this.rightChipTex = new THREE.CanvasTexture(this.rightChipCanvas);
    this.rightChipTex.colorSpace = THREE.SRGBColorSpace;

    this.rightChipMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(0.145, 0.044),
      new THREE.MeshBasicMaterial({
        map: this.rightChipTex,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide
      })
    );
    this.rightChipMesh.visible = false;
    this.uiGroup.add(this.rightChipMesh);

    // 4. Cosmic 360° Space Finale Plaque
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
    this.drawRightHandChip('SCORE 0 · READY');
    this.drawFinalePlaque();
  }

  public setArena(arena: WorldArena): void {
    if (this.currentArena === arena) return;
    this.currentArena = arena;
    this.wristHoveredId = null;
    this.drawWristPanel();
  }

  public setRightHandStatus(statusText: string): void {
    if (statusText === this.rightChipLastText) return;
    this.rightChipLastText = statusText;
    this.drawRightHandChip(statusText);
  }

  public showXROnboarding(progress: OnboardingProgress, camera: THREE.Camera): void {
    this.onboardingVisible = true;
    this.onboardingAutoHideTimer = 0;
    this.redrawOnboarding(progress, 'Show your left palm anytime for the 3D Hand Command Dock');

    const pos = new THREE.Vector3();
    const fwd = new THREE.Vector3(0, 0, -1);
    camera.getWorldPosition(pos);
    fwd.applyQuaternion(camera.quaternion);
    fwd.y = 0;
    if (fwd.lengthSq() < 0.001) fwd.set(0, 0, -1);
    fwd.normalize();

    this.onboardingMesh.position.copy(pos).addScaledVector(fwd, 1.42);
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
   * Updates all in-headset 3D Hand UI with STRICT visibility gating:
   * - If your hand is NOT visible/tracked, ZERO hand UI renders.
   * - When your left palm is visible & turned toward you, the 3D Wrist Dock appears.
   * - When your right hand is visible, a crisp wrist status chip follows it cleanly.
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

    camera.getWorldPosition(_headPos);

    if (this.finaleMesh.visible) {
      this.finaleMesh.lookAt(_headPos);
    }

    // Strict Gate: outside XR OR when no hand is visible, hide ALL hand UI immediately!
    if (!isXRSession || !gestures.hasVisibleHand) {
      this.wristGroup.visible = false;
      this.wristWasVisible = false;
      this.rightChipMesh.visible = false;
      if (this.wristHoveredId !== null) {
        this.wristHoveredId = null;
        this.drawWristPanel();
      }
      return;
    }

    // 1. Right-Hand Floating Status Chip (ONLY visible when right hand is tracked & confident!)
    const showRightChip =
      gestures.right.tracked &&
      gestures.right.confidenceOk &&
      !gestures.twoHandMiddlePinch &&
      !gestures.twoHandBlackHolePose;
    this.rightChipMesh.visible = showRightChip;
    if (showRightChip) {
      _chipPos.copy(gestures.right.wristPos).add(new THREE.Vector3(0, 0.085, 0));
      this.rightChipMesh.position.lerp(_chipPos, 0.45);
      this.rightChipMesh.lookAt(_headPos);
    }

    // 2. Left-Palm Wrist Command Dock (ONLY visible when left hand is tracked, confident & facing user!)
    const showWrist =
      gestures.left.tracked &&
      gestures.left.confidenceOk &&
      gestures.left.isPalmFacingUser &&
      !gestures.twoHandMiddlePinch &&
      !gestures.twoHandBlackHolePose;

    this.wristGroup.visible = showWrist;
    if (!showWrist) {
      this.wristWasVisible = false;
      if (this.wristHoveredId !== null) {
        this.wristHoveredId = null;
        this.drawWristPanel();
      }
      return;
    }

    _panelTarget
      .copy(gestures.left.palmPos)
      .addScaledVector(gestures.left.palmNormal, 0.085)
      .add(new THREE.Vector3(0, 0.14, 0));

    // Snap immediately on first visible frame so panel never flies across the screen
    if (!this.wristWasVisible) {
      this.wristGroup.position.copy(_panelTarget);
      this.wristWasVisible = true;
    } else {
      this.wristGroup.position.lerp(_panelTarget, 0.38);
    }
    this.wristGroup.lookAt(_headPos);

    // Check right-hand index-tip poke against the 3D Wrist Command Dock!
    const buttons = this.getActiveButtons();
    let hovered: WristActionId | null = null;
    if (gestures.right.tracked && gestures.right.confidenceOk) {
      const localTip = this.wristPanelMesh.worldToLocal(gestures.right.indexTip.clone());
      const halfW = 0.14;
      const halfH = 0.118;
      if (Math.abs(localTip.x) <= halfW && Math.abs(localTip.y) <= halfH && Math.abs(localTip.z) < 0.065) {
        const u = (localTip.x + halfW) / (halfW * 2);
        const v = 1 - (localTip.y + halfH) / (halfH * 2);
        if (v > 0.16) {
          const col = u < 0.5 ? 0 : 1;
          const row = Math.min(3, Math.max(0, Math.floor(((v - 0.16) / 0.84) * 4)));
          const match = buttons.find((b) => b.col === col && b.row === row);
          if (match) {
            hovered = match.id;
            if (Math.abs(localTip.z) < 0.028 && this.wristClickCooldown <= 0) {
              this.wristClickCooldown = 0.65;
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

  private getActiveButtons(): WristButtonDef[] {
    return this.currentArena === 'anime-island' ? OPEN_WORLD_WRIST_BUTTONS : ROOM_WRIST_BUTTONS;
  }

  private redrawOnboarding(progress: OnboardingProgress, statusLine: string): void {
    const ctx = this.onboardingCanvas.getContext('2d')!;
    const w = this.onboardingCanvas.width;
    const h = this.onboardingCanvas.height;

    ctx.clearRect(0, 0, w, h);

    ctx.fillStyle = 'rgba(14, 18, 24, 0.90)';
    this.roundRect(ctx, 12, 12, w - 24, h - 24, 24);
    ctx.fill();
    ctx.strokeStyle = 'rgba(220, 232, 242, 0.22)';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = '#ff3b6b';
    ctx.font = '700 18px system-ui, -apple-system, sans-serif';
    ctx.fillText('DESTROY XR · OPEN-WORLD & ROOM AR', 44, 62);

    ctx.fillStyle = '#eef3f8';
    ctx.font = '700 32px system-ui, -apple-system, sans-serif';
    ctx.fillText('Raise Your Hands to Begin', 44, 104);

    const rows: Array<{ done: boolean; title: string; hint: string }> = [
      {
        done: progress.roomLocked,
        title: '1. 3D Hand Mesh & Palm Dock',
        hint: 'Show your left palm to summon the 3D Dock (auto-hides when hands drop)'
      },
      {
        done: progress.windSlashed,
        title: '2. Straight Dismantle & Multi-Chop',
        hint: 'Pinch Thumb + Middle Finger on BOTH hands, then flick to slice!'
      },
      {
        done: progress.surfaceDamaged,
        title: '3. Physics Force-Grab, Quake & Boss Fight',
        hint: 'Fist to grab/hurl debris or charge Quake · Index-Pinch to blast Kronos-IX!'
      },
      {
        done: progress.portalOpened,
        title: '4. Purposeful Linked Portals',
        hint: 'Ring-Finger Pinch to open Portals — walk, shoot, or ambush the Boss!'
      },
      {
        done: progress.blackHoleTriggered,
        title: '5. Black Hole 360° Space Finale',
        hint: 'Face both open palms together or say "Black hole"'
      }
    ];

    let y = 152;
    for (const r of rows) {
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
    ctx.fillStyle = 'rgba(13, 17, 23, 0.93)';
    this.roundRect(ctx, 8, 8, w - 16, h - 16, 24);
    ctx.fill();
    ctx.strokeStyle = 'rgba(215, 228, 240, 0.26)';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = this.currentArena === 'anime-island' ? '#ff3b6b' : '#f2a950';
    ctx.font = '700 22px system-ui, -apple-system, sans-serif';
    ctx.fillText(
      this.currentArena === 'anime-island'
        ? 'OPEN-WORLD PALM DOCK · POKE'
        : 'ROOM AR PALM DOCK · POKE',
      28,
      52
    );

    const buttons = this.getActiveButtons();
    const padX = 24;
    const topY = 82;
    const gap = 14;
    const btnW = (w - padX * 2 - gap) / 2;
    const btnH = (h - topY - 26 - gap * 3) / 4;

    for (const btn of buttons) {
      const bx = padX + btn.col * (btnW + gap);
      const by = topY + btn.row * (btnH + gap);
      const isHover = this.wristHoveredId === btn.id;

      ctx.fillStyle = isHover ? 'rgba(255, 255, 255, 0.18)' : 'rgba(255, 255, 255, 0.065)';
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

  private drawRightHandChip(text: string): void {
    const ctx = this.rightChipCanvas.getContext('2d')!;
    const w = this.rightChipCanvas.width;
    const h = this.rightChipCanvas.height;

    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(12, 16, 24, 0.90)';
    this.roundRect(ctx, 8, 12, w - 16, h - 24, 18);
    ctx.fill();
    ctx.strokeStyle = 'rgba(124, 229, 255, 0.55)';
    ctx.lineWidth = 3;
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.fillStyle = '#eef6ff';
    ctx.font = '700 26px monospace';
    ctx.fillText(text.slice(0, 24), w / 2, h / 2 + 9);
    ctx.textAlign = 'left';

    this.rightChipTex.needsUpdate = true;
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
    ctx.fillText('360° WORLD CAPTURED · REALITY DISSOLVED', w / 2, 82);

    ctx.fillStyle = '#f5f8fc';
    ctx.font = '700 44px system-ui, -apple-system, sans-serif';
    ctx.fillText('Floating Inside 360° Space', w / 2, 142);

    ctx.fillStyle = '#b4c5d6';
    ctx.font = '400 22px system-ui, -apple-system, sans-serif';
    ctx.fillText('Look 360° around · Say "Restore Room" or use Palm Dock to return', w / 2, 194);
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
