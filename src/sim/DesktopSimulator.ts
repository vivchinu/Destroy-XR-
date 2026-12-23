import * as THREE from 'three';
import type { PowerMode } from '../types/xr';

export interface DesktopSimCallbacks {
  onFirePrimary: (origin: THREE.Vector3, direction: THREE.Vector3, mode: PowerMode) => void;
  onWindCharge: (active: boolean, ratio: number, midpoint: THREE.Vector3, span: THREE.Vector3) => void;
  onWindSlash: (origin: THREE.Vector3, direction: THREE.Vector3, bladeAxis: THREE.Vector3, power: number) => void;
  onGrabToggle: (origin: THREE.Vector3, direction: THREE.Vector3) => void;
  onTriggerBlackHole: (position: THREE.Vector3) => void;
  onQuickCommand: (cmd: 'crack-window' | 'destroy-wall' | 'destroy-ceiling' | 'restore-room') => void;
}

/**
 * Interactive First-Person Desktop & Quest-2D Room Simulator:
 * Lets users preview and test every Meta Quest 3 gesture, semantic destruction,
 * spatial portal, two-hand middle-finger pinch Wind Slash, and the 360° Black
 * Hole Space Finale smoothly with mouse & keyboard.
 */
export class DesktopSimulator {
  public readonly handsRig = new THREE.Group();
  private leftHand: THREE.Group;
  private rightHand: THREE.Group;

  private yaw = 0;
  private pitch = 0.04;
  private isDragging = false;
  private dragMoved = false;
  private lastPointerX = 0;
  private lastPointerY = 0;

  private keys = new Set<string>();
  private activeMode: PowerMode = 'shoot';
  private enabled = true;

  // Animated gesture states for foreground procedural 3D hands
  private shootRecoil = 0;
  private windCharging = false;
  private windChargeTime = 0;
  private windSlashAnim = 0;
  private windSlashTilt = 0.28;

  private callbacks: DesktopSimCallbacks;

  constructor(
    private readonly domElement: HTMLElement,
    private readonly camera: THREE.PerspectiveCamera,
    callbacks: DesktopSimCallbacks
  ) {
    this.callbacks = callbacks;
    this.camera.position.set(0, 1.56, 1.25);

    // Attach sleek translucent procedural 3D hands to camera space so desktop users
    // see the index-pinch recoil & two-hand middle-finger pinch wind-slash animation!
    this.leftHand = this.createProceduralHandMesh(0x7be0f5, -1);
    this.rightHand = this.createProceduralHandMesh(0xf2a950, 1);
    this.handsRig.add(this.leftHand, this.rightHand);
    this.camera.add(this.handsRig);

    this.bindEvents();
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    this.handsRig.visible = enabled;
  }

  public setMode(mode: PowerMode): void {
    this.activeMode = mode;
    if (mode !== 'wind-slash' && this.windCharging) {
      this.releaseWindSlash(false);
    }
  }

  public getMode(): PowerMode {
    return this.activeMode;
  }

  /**
   * Builds a clean stylized articulated translucent 3D hand silhouette (palm +
   * 5 fingers with glowing thumb & middle-finger pinch indicators).
   */
  private createProceduralHandMesh(accentColor: number, sideSign: -1 | 1): THREE.Group {
    const g = new THREE.Group();
    const palmMat = new THREE.MeshStandardMaterial({
      color: accentColor,
      emissive: accentColor,
      emissiveIntensity: 0.22,
      transparent: true,
      opacity: 0.52,
      roughness: 0.35
    });
    const tipMat = new THREE.MeshBasicMaterial({
      color: 0xbefaff,
      transparent: true,
      opacity: 0.85
    });

    const palm = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.028, 0.1), palmMat);
    g.add(palm);

    const fingerOffsets = [
      { x: -0.042 * sideSign, z: -0.02, len: 0.055, isMiddle: false, isThumb: true },
      { x: -0.028 * sideSign, z: -0.075, len: 0.072, isMiddle: false, isThumb: false },
      { x: -0.008 * sideSign, z: -0.082, len: 0.082, isMiddle: true, isThumb: false },
      { x: 0.014 * sideSign, z: -0.074, len: 0.074, isMiddle: false, isThumb: false },
      { x: 0.034 * sideSign, z: -0.062, len: 0.058, isMiddle: false, isThumb: false }
    ];

    fingerOffsets.forEach((f) => {
      const fMesh = new THREE.Mesh(
        new THREE.CapsuleGeometry(0.0085, f.len, 4, 8),
        f.isMiddle || f.isThumb ? tipMat : palmMat
      );
      fMesh.rotation.x = Math.PI / 2;
      if (f.isThumb) fMesh.rotation.z = sideSign * 0.6;
      fMesh.position.set(f.x, 0, f.z);
      g.add(fMesh);
    });

    g.position.set(sideSign * 0.28, -0.24, -0.44);
    return g;
  }

  private bindEvents(): void {
    this.domElement.addEventListener('pointerdown', (e) => {
      if (!this.enabled || e.button !== 0) return;
      this.isDragging = true;
      this.dragMoved = false;
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;
    });

    window.addEventListener('pointermove', (e) => {
      if (!this.enabled || !this.isDragging) return;
      const dx = e.clientX - this.lastPointerX;
      const dy = e.clientY - this.lastPointerY;
      if (Math.abs(dx) + Math.abs(dy) > 3) this.dragMoved = true;

      this.yaw -= dx * 0.0042;
      this.pitch = Math.max(-1.35, Math.min(1.38, this.pitch - dy * 0.0042));
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;
    });

    window.addEventListener('pointerup', (e) => {
      if (!this.enabled || !this.isDragging) return;
      this.isDragging = false;
      if (!this.dragMoved && e.target === this.domElement) {
        this.triggerFromViewportClick(e.clientX, e.clientY);
      }
    });

    window.addEventListener('keydown', (e) => {
      if (!this.enabled) return;
      // Ignore keyboard shortcuts if focus is inside an input or open modal dialog
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (document.querySelector('dialog[open]')) return;

      const k = e.key.toLowerCase();
      this.keys.add(k);

      if (k === 'e' && !this.windCharging) {
        this.startWindCharge();
      } else if (k === 'b') {
        const pos = this.getAimPoint(1.85);
        this.callbacks.onTriggerBlackHole(pos);
      } else if (k === '1') {
        this.callbacks.onQuickCommand('crack-window');
      } else if (k === '2') {
        this.callbacks.onQuickCommand('destroy-wall');
      } else if (k === '3') {
        this.callbacks.onQuickCommand('destroy-ceiling');
      } else if (k === 'r') {
        this.callbacks.onQuickCommand('restore-room');
      } else if (k === ' ') {
        e.preventDefault();
        const origin = new THREE.Vector3();
        const dir = new THREE.Vector3(0, 0, -1);
        this.camera.getWorldPosition(origin);
        dir.applyQuaternion(this.camera.quaternion).normalize();
        this.fireActiveAction(origin.addScaledVector(dir, 0.35), dir);
      }
    });

    window.addEventListener('keyup', (e) => {
      const k = e.key.toLowerCase();
      this.keys.delete(k);
      if (k === 'e' && this.windCharging) {
        this.releaseWindSlash(true);
      }
    });
  }

  public startWindCharge(): void {
    this.windCharging = true;
    this.windChargeTime = 0;
    this.windSlashTilt = (Math.random() - 0.5) * 0.9;
  }

  public releaseWindSlash(launch: boolean): void {
    const power = Math.min(1, Math.max(0.65, this.windChargeTime / 0.55));
    this.windCharging = false;
    this.windChargeTime = 0;

    const mid = this.getAimPoint(0.55);
    const span = new THREE.Vector3(1, this.windSlashTilt, 0)
      .applyQuaternion(this.camera.quaternion)
      .normalize();
    this.callbacks.onWindCharge(false, 0, mid, span);

    if (launch) {
      const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion).normalize();
      this.callbacks.onWindSlash(mid, dir, span, power);
      this.windSlashAnim = 0.45;
    }
  }

  /** Fires a quick choreographed Wind Slash burst from a single button/voice tap. */
  public triggerChoreographedWindSlash(): void {
    this.startWindCharge();
    window.setTimeout(() => {
      if (this.windCharging) this.releaseWindSlash(true);
    }, 340);
  }

  private triggerFromViewportClick(clientX: number, clientY: number): void {
    const rect = this.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1
    );
    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(ndc, this.camera);
    const origin = raycaster.ray.origin.clone().addScaledVector(raycaster.ray.direction, 0.32);
    this.fireActiveAction(origin, raycaster.ray.direction.clone());
  }

  private fireActiveAction(origin: THREE.Vector3, dir: THREE.Vector3): void {
    if (this.activeMode === 'wind-slash') {
      this.triggerChoreographedWindSlash();
      return;
    }
    if (this.activeMode === 'black-hole') {
      this.callbacks.onTriggerBlackHole(origin.clone().addScaledVector(dir, 1.8));
      return;
    }
    if (this.activeMode === 'grab') {
      this.callbacks.onGrabToggle(origin, dir);
      this.shootRecoil = 0.25;
      return;
    }
    this.shootRecoil = 0.22;
    this.callbacks.onFirePrimary(origin, dir, this.activeMode);
  }

  public getAimPoint(distance: number): THREE.Vector3 {
    const pos = new THREE.Vector3();
    const dir = new THREE.Vector3(0, 0, -1);
    this.camera.getWorldPosition(pos);
    dir.applyQuaternion(this.camera.quaternion).normalize();
    return pos.addScaledVector(dir, distance);
  }

  public update(dt: number, elapsedTime: number, isCosmicFinale: boolean): void {
    if (!this.enabled) return;

    // Arrow key look fallback for keyboard-only navigation
    const turnSpeed = 1.65;
    if (this.keys.has('arrowleft')) this.yaw += turnSpeed * dt;
    if (this.keys.has('arrowright')) this.yaw -= turnSpeed * dt;
    if (this.keys.has('arrowup')) this.pitch = Math.min(1.35, this.pitch + turnSpeed * 0.8 * dt);
    if (this.keys.has('arrowdown')) this.pitch = Math.max(-1.35, this.pitch - turnSpeed * 0.8 * dt);

    const euler = new THREE.Euler(this.pitch, this.yaw, 0, 'YXZ');
    this.camera.quaternion.setFromEuler(euler);

    // WASD smooth room movement (clamped inside room unless floating in cosmic space)
    const move = new THREE.Vector3();
    if (this.keys.has('w')) move.z -= 1;
    if (this.keys.has('s')) move.z += 1;
    if (this.keys.has('a')) move.x -= 1;
    if (this.keys.has('d')) move.x += 1;

    if (move.lengthSq() > 0) {
      move.normalize().applyAxisAngle(new THREE.Vector3(0, 1, 0), this.yaw);
      this.camera.position.addScaledVector(move, 2.2 * dt);
      if (!isCosmicFinale) {
        this.camera.position.x = Math.max(-2.0, Math.min(2.0, this.camera.position.x));
        this.camera.position.z = Math.max(-2.0, Math.min(2.0, this.camera.position.z));
      }
    }

    // Subtle zero-gravity floating height modulation during the 360° Space Finale
    if (isCosmicFinale) {
      this.camera.position.y = 1.56 + Math.sin(elapsedTime * 0.55) * 0.14;
    } else {
      this.camera.position.y = THREE.MathUtils.lerp(this.camera.position.y, 1.56, 0.1);
    }

    // Animate foreground procedural 3D hands
    this.shootRecoil = Math.max(0, this.shootRecoil - dt * 1.4);
    this.windSlashAnim = Math.max(0, this.windSlashAnim - dt);

    const idleBob = Math.sin(elapsedTime * 2.1) * 0.008;

    if (this.windCharging) {
      this.windChargeTime = Math.min(1.4, this.windChargeTime + dt);
      const ratio = Math.min(1, this.windChargeTime / 0.55);
      // Both hands draw inward to center in the two-hand middle-finger pinch pose!
      this.leftHand.position.lerp(new THREE.Vector3(-0.11, -0.12 + idleBob, -0.46), 0.22);
      this.rightHand.position.lerp(new THREE.Vector3(0.11, -0.12 - idleBob, -0.46), 0.22);
      this.leftHand.rotation.set(0.25, 0.45, this.windSlashTilt);
      this.rightHand.rotation.set(0.25, -0.45, this.windSlashTilt);

      const mid = this.getAimPoint(0.54);
      const span = new THREE.Vector3(1, this.windSlashTilt, 0)
        .applyQuaternion(this.camera.quaternion)
        .normalize();
      this.callbacks.onWindCharge(true, ratio, mid, span);
    } else if (this.windSlashAnim > 0) {
      // Wide dramatic outward cleave swipe!
      this.leftHand.position.lerp(new THREE.Vector3(-0.42, -0.05, -0.38), 0.32);
      this.rightHand.position.lerp(new THREE.Vector3(0.42, -0.22, -0.38), 0.32);
      this.leftHand.rotation.set(0.1, -0.6, 0.5);
      this.rightHand.rotation.set(0.1, 0.6, -0.5);
    } else {
      this.leftHand.position.lerp(new THREE.Vector3(-0.27, -0.24 + idleBob, -0.45), 0.14);
      this.rightHand.position.lerp(
        new THREE.Vector3(0.27, -0.24 - idleBob, -0.45 + this.shootRecoil * 0.08),
        0.18
      );
      this.leftHand.rotation.set(0.12, 0.18, 0.1);
      this.rightHand.rotation.set(0.12 + this.shootRecoil * 0.5, -0.18, -0.1);
    }
  }
}
