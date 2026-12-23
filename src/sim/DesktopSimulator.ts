import * as THREE from 'three';
import type { PowerMode } from '../types/xr';

export interface DesktopSimCallbacks {
  onFirePrimary: (origin: THREE.Vector3, direction: THREE.Vector3, mode: PowerMode) => void;
  onWindCharge: (
    active: boolean,
    ratio: number,
    midpoint: THREE.Vector3,
    span: THREE.Vector3,
    aimDir: THREE.Vector3
  ) => void;
  onWindSlash: (origin: THREE.Vector3, direction: THREE.Vector3, bladeAxis: THREE.Vector3, power: number) => void;
  onGrabToggle: (origin: THREE.Vector3, direction: THREE.Vector3) => void;
  onTriggerBlackHole: (position: THREE.Vector3) => void;
  onQuickCommand: (cmd: 'crack-window' | 'destroy-wall' | 'destroy-ceiling' | 'restore-room') => void;
}

const _euler = new THREE.Euler(0, 0, 0, 'YXZ');
const _move = new THREE.Vector3();
const _upAxis = new THREE.Vector3(0, 1, 0);
const _aimPos = new THREE.Vector3();
const _aimDir = new THREE.Vector3();
const _span = new THREE.Vector3();
const _ndc = new THREE.Vector2();
const _raycaster = new THREE.Raycaster();

/**
 * Interactive First-Person Desktop & Quest-2D Room Simulator:
 * - Smooth 360° look, WASD movement, animated 3D foreground hands
 * - Live mouse-tilted razor-straight cut plane while holding `E`
 * - Tactile damped kinetic micro-impact recoil (honors prefers-reduced-motion)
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

  // Animated gesture states & subtle tactile recoil
  private shootRecoil = 0;
  private impactShake = 0;
  private reducedMotion = false;
  private windCharging = false;
  private windChargeTime = 0;
  private windSlashAnim = 0;
  private windSlashTilt = 0.14;
  private sliceFlip = 1;

  private callbacks: DesktopSimCallbacks;

  constructor(
    private readonly domElement: HTMLElement,
    private readonly camera: THREE.PerspectiveCamera,
    callbacks: DesktopSimCallbacks
  ) {
    this.callbacks = callbacks;
    this.camera.position.set(0, 1.56, 1.25);

    const mq = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    this.reducedMotion = Boolean(mq?.matches);
    mq?.addEventListener?.('change', (ev) => {
      this.reducedMotion = ev.matches;
    });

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

  /** Adds a brief visceral micro-impact camera impulse on blasts, collapses & slices. */
  public addImpactImpulse(strength = 0.5): void {
    if (this.reducedMotion || !this.enabled) return;
    this.impactShake = Math.min(1.0, this.impactShake + strength);
  }

  private createProceduralHandMesh(accentColor: number, sideSign: -1 | 1): THREE.Group {
    const g = new THREE.Group();
    const palmMat = new THREE.MeshLambertMaterial({
      color: accentColor,
      emissive: accentColor,
      emissiveIntensity: 0.28,
      transparent: true,
      opacity: 0.48
    });
    const tipMat = new THREE.MeshBasicMaterial({
      color: 0xbefaff,
      transparent: true,
      opacity: 0.85
    });

    const palm = new THREE.Mesh(new THREE.BoxGeometry(0.082, 0.026, 0.096), palmMat);
    g.add(palm);

    const fingerOffsets = [
      { x: -0.041 * sideSign, z: -0.02, len: 0.052, isHighlight: true, isThumb: true },
      { x: -0.027 * sideSign, z: -0.072, len: 0.068, isHighlight: false, isThumb: false },
      { x: -0.008 * sideSign, z: -0.08, len: 0.078, isHighlight: true, isThumb: false },
      { x: 0.013 * sideSign, z: -0.072, len: 0.07, isHighlight: false, isThumb: false },
      { x: 0.032 * sideSign, z: -0.06, len: 0.055, isHighlight: false, isThumb: false }
    ];

    fingerOffsets.forEach((f) => {
      const fMesh = new THREE.Mesh(
        new THREE.CapsuleGeometry(0.008, f.len, 3, 6),
        f.isHighlight ? tipMat : palmMat
      );
      fMesh.rotation.x = Math.PI / 2;
      if (f.isThumb) fMesh.rotation.z = sideSign * 0.58;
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
      if (!this.enabled) return;

      // While holding E (straight wind slice charge), horizontal/vertical mouse motion tilts the cut line!
      if (this.windCharging) {
        const mx = (e.clientX / Math.max(1, window.innerWidth)) * 2 - 1;
        this.windSlashTilt = Math.max(-1.1, Math.min(1.1, -mx * 0.95));
      }

      if (!this.isDragging) return;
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
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (document.querySelector('dialog[open]')) return;

      const k = e.key.toLowerCase();
      this.keys.add(k);

      if (k === 'e' && !this.windCharging) {
        this.startWindCharge();
      } else if (k === 'b') {
        this.callbacks.onTriggerBlackHole(this.getAimPoint(1.85));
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
        this.camera.getWorldPosition(_aimPos);
        _aimDir.set(0, 0, -1).applyQuaternion(this.camera.quaternion).normalize();
        this.fireActiveAction(_aimPos.clone().addScaledVector(_aimDir, 0.35), _aimDir.clone());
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
    // Crisp alternating clean katana angle (clean slight diagonal / horizontal straight slice!)
    this.sliceFlip *= -1;
    this.windSlashTilt = this.sliceFlip * 0.22;
  }

  public releaseWindSlash(launch: boolean): void {
    const power = Math.min(1, Math.max(0.7, this.windChargeTime / 0.5));
    this.windCharging = false;
    this.windChargeTime = 0;

    const mid = this.getAimPoint(0.55);
    const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion).normalize();
    const span = new THREE.Vector3(1, this.windSlashTilt, 0)
      .applyQuaternion(this.camera.quaternion)
      .normalize();
    this.callbacks.onWindCharge(false, 0, mid, span, dir);

    if (launch) {
      this.callbacks.onWindSlash(mid, dir, span, power);
      this.windSlashAnim = 0.42;
      this.addImpactImpulse(0.55);
    }
  }

  public triggerChoreographedWindSlash(): void {
    this.startWindCharge();
    window.setTimeout(() => {
      if (this.windCharging) this.releaseWindSlash(true);
    }, 280);
  }

  private triggerFromViewportClick(clientX: number, clientY: number): void {
    const rect = this.domElement.getBoundingClientRect();
    _ndc.set(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1
    );
    _raycaster.setFromCamera(_ndc, this.camera);
    const origin = _raycaster.ray.origin.clone().addScaledVector(_raycaster.ray.direction, 0.32);
    this.fireActiveAction(origin, _raycaster.ray.direction.clone());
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

    const turnSpeed = 1.65;
    if (this.keys.has('arrowleft')) this.yaw += turnSpeed * dt;
    if (this.keys.has('arrowright')) this.yaw -= turnSpeed * dt;
    if (this.keys.has('arrowup')) this.pitch = Math.min(1.35, this.pitch + turnSpeed * 0.8 * dt);
    if (this.keys.has('arrowdown')) this.pitch = Math.max(-1.35, this.pitch - turnSpeed * 0.8 * dt);

    // Subtle damped micro-impact camera recoil
    let shakePitch = 0;
    let shakeYaw = 0;
    if (this.impactShake > 0.002) {
      shakePitch = Math.sin(elapsedTime * 54) * this.impactShake * 0.018;
      shakeYaw = Math.cos(elapsedTime * 47) * this.impactShake * 0.014;
      this.impactShake = Math.max(0, this.impactShake - dt * 4.8);
    }

    _euler.set(this.pitch + shakePitch, this.yaw + shakeYaw, 0, 'YXZ');
    this.camera.quaternion.setFromEuler(_euler);

    _move.set(0, 0, 0);
    if (this.keys.has('w')) _move.z -= 1;
    if (this.keys.has('s')) _move.z += 1;
    if (this.keys.has('a')) _move.x -= 1;
    if (this.keys.has('d')) _move.x += 1;

    if (_move.lengthSq() > 0) {
      _move.normalize().applyAxisAngle(_upAxis, this.yaw);
      this.camera.position.addScaledVector(_move, 2.2 * dt);
      if (!isCosmicFinale) {
        this.camera.position.x = Math.max(-2.0, Math.min(2.0, this.camera.position.x));
        this.camera.position.z = Math.max(-2.0, Math.min(2.0, this.camera.position.z));
      }
    }

    if (isCosmicFinale) {
      this.camera.position.y = 1.56 + Math.sin(elapsedTime * 0.55) * 0.14;
    } else {
      this.camera.position.y = THREE.MathUtils.lerp(this.camera.position.y, 1.56, 0.1);
    }

    this.shootRecoil = Math.max(0, this.shootRecoil - dt * 1.4);
    this.windSlashAnim = Math.max(0, this.windSlashAnim - dt);

    const idleBob = Math.sin(elapsedTime * 2.1) * 0.008;

    if (this.windCharging) {
      this.windChargeTime = Math.min(1.4, this.windChargeTime + dt);
      const ratio = Math.min(1, this.windChargeTime / 0.5);
      this.leftHand.position.lerp(new THREE.Vector3(-0.11, -0.12 + idleBob, -0.46), 0.24);
      this.rightHand.position.lerp(new THREE.Vector3(0.11, -0.12 - idleBob, -0.46), 0.24);
      this.leftHand.rotation.set(0.25, 0.45, this.windSlashTilt);
      this.rightHand.rotation.set(0.25, -0.45, this.windSlashTilt);

      this.camera.getWorldPosition(_aimPos);
      _aimDir.set(0, 0, -1).applyQuaternion(this.camera.quaternion).normalize();
      _aimPos.addScaledVector(_aimDir, 0.54);
      _span.set(1, this.windSlashTilt, 0).applyQuaternion(this.camera.quaternion).normalize();
      this.callbacks.onWindCharge(true, ratio, _aimPos, _span, _aimDir);
    } else if (this.windSlashAnim > 0) {
      this.leftHand.position.lerp(new THREE.Vector3(-0.44, -0.05, -0.38), 0.34);
      this.rightHand.position.lerp(new THREE.Vector3(0.44, -0.22, -0.38), 0.34);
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
