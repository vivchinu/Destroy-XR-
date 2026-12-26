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
  onQuakeCharge: (active: boolean, ratio: number, worldPos: THREE.Vector3) => void;
  onQuakeRelease: (origin: THREE.Vector3, direction: THREE.Vector3, power: number) => void;
  onGrabToggle: (origin: THREE.Vector3, direction: THREE.Vector3) => void;
  onTriggerBlackHole: (position: THREE.Vector3) => void;
  onQuickCommand: (cmd: 'crack-window' | 'destroy-wall' | 'destroy-ceiling' | 'restore-room' | 'new-island') => void;
}

const _euler = new THREE.Euler(0, 0, 0, 'YXZ');
const _move = new THREE.Vector3();
const _upAxis = new THREE.Vector3(0, 1, 0);
const _aimPos = new THREE.Vector3();
const _aimDir = new THREE.Vector3();
const _span = new THREE.Vector3();
const _ndc = new THREE.Vector2();
const _raycaster = new THREE.Raycaster();

interface AnimeSorcererArm {
  root: THREE.Group;
  fingers: THREE.Mesh[];
  thumb: THREE.Mesh;
}

/**
 * Interactive First-Person Anime Sorcerer Hand & Camera Simulator:
 * - Features iconic cel-shaded, black-ink-outlined Sorcerer arms (dark-navy
 *   uniform sleeve + crisp white cuff + articulated peach skin fingers!) directly
 *   inspired by the reference Instagram Reel.
 * - Supports:
 *   - Straight Dismantle Slice (`Slice` mode or hold/release `E`, tilt with mouse)
 *   - Closed-Fist Quake Charge (`Quake` mode or hold/release `F` -> fills CHARGE meter!)
 *   - Thumb-Index Hollow Pinch shot (`Hollow` mode / click)
 *   - Rip & Throw, Spatial Portal, and 360° Black Hole (`B`)
 */
export class DesktopSimulator {
  public readonly handsRig = new THREE.Group();
  private leftArm: AnimeSorcererArm;
  private rightArm: AnimeSorcererArm;

  private yaw = 0;
  private pitch = 0.06;
  private isDragging = false;
  private dragMoved = false;
  private lastPointerX = 0;
  private lastPointerY = 0;

  private keys = new Set<string>();
  private activeMode: PowerMode = 'wind-slash';
  private enabled = true;
  private handControlVisible = true;
  private isOpenIsland = true;

  // Gesture & impact animation states
  private shootRecoil = 0;
  private impactShake = 0;
  private reducedMotion = false;

  private windCharging = false;
  private windChargeTime = 0;
  private windSlashAnim = 0;
  private windSlashTilt = 0.22;
  private sliceFlip = 1;

  private quakeCharging = false;
  private quakeChargeTime = 0;
  private quakePunchAnim = 0;

  private callbacks: DesktopSimCallbacks;

  constructor(
    private readonly domElement: HTMLElement,
    private readonly camera: THREE.PerspectiveCamera,
    callbacks: DesktopSimCallbacks
  ) {
    this.callbacks = callbacks;
    this.camera.position.set(0, 1.72, 1.85);

    const mq = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    this.reducedMotion = Boolean(mq?.matches);
    mq?.addEventListener?.('change', (ev) => {
      this.reducedMotion = ev.matches;
    });

    this.leftArm = this.createAnimeSorcererArm(-1);
    this.rightArm = this.createAnimeSorcererArm(1);
    this.handsRig.add(this.leftArm.root, this.rightArm.root);
    this.camera.add(this.handsRig);

    this.bindEvents();
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    this.handsRig.visible = enabled && this.handControlVisible;
  }

  public setHandControlVisible(visible: boolean): void {
    this.handControlVisible = visible;
    this.handsRig.visible = this.enabled && visible;
  }

  public setOpenIslandMode(isIsland: boolean): void {
    this.isOpenIsland = isIsland;
    if (isIsland) {
      this.camera.position.set(0, 1.75, 2.2);
      this.yaw = 0;
      this.pitch = 0.06;
    } else {
      this.camera.position.set(0, 1.56, 1.25);
      this.yaw = 0;
      this.pitch = 0.04;
    }
  }

  public setMode(mode: PowerMode): void {
    this.activeMode = mode;
    if (mode !== 'wind-slash' && this.windCharging) {
      this.releaseWindSlash(false);
    }
    if (mode !== 'quake' && this.quakeCharging) {
      this.releaseQuake(false);
    }
  }

  public getMode(): PowerMode {
    return this.activeMode;
  }

  public addImpactImpulse(strength = 0.5): void {
    if (this.reducedMotion || !this.enabled) return;
    this.impactShake = Math.min(1.0, this.impactShake + strength);
  }

  /**
   * Builds the iconic cel-shaded anime Sorcerer arm & hand from the Reel:
   * long dark-navy uniform sleeve + white inner cuff + warm cel-shaded palm &
   * 5 articulated ink-outlined fingers.
   */
  private createAnimeSorcererArm(sideSign: -1 | 1): AnimeSorcererArm {
    const root = new THREE.Group();
    const inkOutline = new THREE.MeshBasicMaterial({ color: 0x0f1420, side: THREE.BackSide });
    const sleeveMat = new THREE.MeshLambertMaterial({ color: 0x1e2c63, emissive: 0x0a1026, emissiveIntensity: 0.4 });
    const cuffMat = new THREE.MeshLambertMaterial({ color: 0xf4f6fa, emissive: 0x222630, emissiveIntensity: 0.25 });
    const skinMat = new THREE.MeshLambertMaterial({ color: 0xf2c6a8, emissive: 0x3b2418, emissiveIntensity: 0.25 });

    const withInk = (mesh: THREE.Mesh, pad = 1.07) => {
      const out = new THREE.Mesh(mesh.geometry, inkOutline);
      out.scale.setScalar(pad);
      mesh.add(out);
      return mesh;
    };

    // Long slender anime Sorcerer forearm sleeve extending back off bottom corner
    const sleeve = withInk(new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.048, 0.52, 10), sleeveMat), 1.06);
    sleeve.rotation.x = Math.PI / 2;
    sleeve.position.set(0, -0.01, 0.3);
    root.add(sleeve);

    // Crisp white sleeve cuff + subtle anime collar contrast
    const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.0435, 0.0435, 0.042, 10), cuffMat);
    const cuffOutline = new THREE.Mesh(cuff.geometry, inkOutline);
    cuffOutline.scale.set(1.07, 1.02, 1.07);
    cuff.add(cuffOutline);
    cuff.rotation.x = Math.PI / 2;
    cuff.position.set(0, -0.008, 0.046);
    root.add(cuff);

    // Palm
    const palm = withInk(new THREE.Mesh(new THREE.BoxGeometry(0.072, 0.024, 0.082), skinMat), 1.08);
    palm.position.set(0, 0, -0.01);
    root.add(palm);

    // Articulated thumb + 4 fingers so we can pose Open, Pinch, Middle-Pinch, and Closed Fist!
    const thumb = withInk(new THREE.Mesh(new THREE.CapsuleGeometry(0.009, 0.042, 4, 7), skinMat), 1.12);
    thumb.rotation.x = Math.PI / 2;
    thumb.rotation.z = sideSign * 0.65;
    thumb.position.set(-0.04 * sideSign, -0.006, -0.028);
    root.add(thumb);

    const fingerSpecs = [
      { x: -0.024 * sideSign, z: -0.068, len: 0.056 },
      { x: -0.006 * sideSign, z: -0.074, len: 0.064 },
      { x: 0.012 * sideSign, z: -0.068, len: 0.058 },
      { x: 0.028 * sideSign, z: -0.058, len: 0.046 }
    ];

    const fingers: THREE.Mesh[] = [];
    fingerSpecs.forEach((f) => {
      const mesh = withInk(new THREE.Mesh(new THREE.CapsuleGeometry(0.0082, f.len, 4, 7), skinMat), 1.12);
      mesh.rotation.x = Math.PI / 2;
      mesh.position.set(f.x, 0, f.z);
      root.add(mesh);
      fingers.push(mesh);
    });

    root.position.set(sideSign * 0.25, -0.22, -0.44);
    return { root, fingers, thumb };
  }

  private setArmHandPose(arm: AnimeSorcererArm, pose: 'open' | 'pinch' | 'middle-pinch' | 'fist', sideSign: -1 | 1): void {
    const f = arm.fingers;
    if (pose === 'fist') {
      f.forEach((finger, i) => {
        finger.rotation.x = THREE.MathUtils.lerp(finger.rotation.x, Math.PI * 0.98, 0.35);
        finger.position.y = THREE.MathUtils.lerp(finger.position.y, -0.022, 0.35);
        finger.position.z = THREE.MathUtils.lerp(finger.position.z, -0.042 + i * 0.002, 0.35);
      });
      arm.thumb.rotation.z = THREE.MathUtils.lerp(arm.thumb.rotation.z, -sideSign * 0.35, 0.35);
    } else if (pose === 'pinch') {
      // Iconic thumb + index Hollow pinch pose!
      f[0].rotation.x = THREE.MathUtils.lerp(f[0].rotation.x, Math.PI * 0.72, 0.3);
      f[0].position.y = THREE.MathUtils.lerp(f[0].position.y, -0.014, 0.3);
      f[0].position.z = THREE.MathUtils.lerp(f[0].position.z, -0.062, 0.3);
      for (let i = 1; i < f.length; i++) {
        f[i].rotation.x = THREE.MathUtils.lerp(f[i].rotation.x, Math.PI * 0.44, 0.25);
        f[i].position.y = THREE.MathUtils.lerp(f[i].position.y, 0.008, 0.25);
        f[i].position.z = THREE.MathUtils.lerp(f[i].position.z, -0.068, 0.25);
      }
      arm.thumb.rotation.z = THREE.MathUtils.lerp(arm.thumb.rotation.z, sideSign * 0.25, 0.3);
    } else if (pose === 'middle-pinch') {
      // Signature middle-finger + thumb pinch for Wind Slash!
      f[1].rotation.x = THREE.MathUtils.lerp(f[1].rotation.x, Math.PI * 0.76, 0.35);
      f[1].position.y = THREE.MathUtils.lerp(f[1].position.y, -0.016, 0.35);
      f[0].rotation.x = THREE.MathUtils.lerp(f[0].rotation.x, Math.PI * 0.42, 0.25);
      f[0].position.y = THREE.MathUtils.lerp(f[0].position.y, 0.01, 0.25);
      f[2].rotation.x = THREE.MathUtils.lerp(f[2].rotation.x, Math.PI * 0.45, 0.25);
      f[3].rotation.x = THREE.MathUtils.lerp(f[3].rotation.x, Math.PI * 0.48, 0.25);
      arm.thumb.rotation.z = THREE.MathUtils.lerp(arm.thumb.rotation.z, sideSign * 0.15, 0.35);
    } else {
      f.forEach((finger, i) => {
        finger.rotation.x = THREE.MathUtils.lerp(finger.rotation.x, Math.PI * 0.48, 0.22);
        finger.position.y = THREE.MathUtils.lerp(finger.position.y, 0.004, 0.22);
        finger.position.z = THREE.MathUtils.lerp(finger.position.z, i === 1 ? -0.074 : -0.066, 0.22);
      });
      arm.thumb.rotation.z = THREE.MathUtils.lerp(arm.thumb.rotation.z, sideSign * 0.65, 0.22);
    }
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

      if (this.windCharging) {
        const mx = (e.clientX / Math.max(1, window.innerWidth)) * 2 - 1;
        this.windSlashTilt = Math.max(-1.05, Math.min(1.05, -mx * 0.9));
      }

      if (!this.isDragging) return;
      const dx = e.clientX - this.lastPointerX;
      const dy = e.clientY - this.lastPointerY;
      if (Math.abs(dx) + Math.abs(dy) > 3) this.dragMoved = true;

      this.yaw -= dx * 0.0042;
      this.pitch = Math.max(-1.25, Math.min(1.3, this.pitch - dy * 0.0042));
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
      } else if (k === 'f' && !this.quakeCharging) {
        this.startQuakeCharge();
      } else if (k === 'g') {
        this.camera.getWorldPosition(_aimPos);
        _aimDir.set(0, 0, -1).applyQuaternion(this.camera.quaternion).normalize();
        this.callbacks.onGrabToggle(_aimPos.clone().addScaledVector(_aimDir, 0.35), _aimDir.clone());
        this.shootRecoil = 0.25;
      } else if (k === 'b') {
        this.callbacks.onTriggerBlackHole(this.getAimPoint(2.2));
      } else if (k === '1') {
        this.callbacks.onQuickCommand('crack-window');
      } else if (k === '2') {
        this.callbacks.onQuickCommand('destroy-wall');
      } else if (k === '3') {
        this.callbacks.onQuickCommand('destroy-ceiling');
      } else if (k === 'r') {
        this.callbacks.onQuickCommand('restore-room');
      } else if (k === 'n') {
        this.callbacks.onQuickCommand('new-island');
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
      } else if (k === 'f' && this.quakeCharging) {
        this.releaseQuake(true);
      }
    });
  }

  public startWindCharge(): void {
    this.windCharging = true;
    this.windChargeTime = 0;
    this.sliceFlip *= -1;
    this.windSlashTilt = this.sliceFlip * 0.24;
  }

  public releaseWindSlash(launch: boolean, customDir?: THREE.Vector3): void {
    const power = Math.min(1, Math.max(0.55, this.windChargeTime / 0.45));
    this.windCharging = false;
    this.windChargeTime = 0;

    const dir = customDir
      ? customDir.clone().normalize()
      : new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion).normalize();
    const mid = this.camera.position.clone().addScaledVector(dir, 0.55);
    const span = new THREE.Vector3(1, this.windSlashTilt, 0)
      .applyQuaternion(this.camera.quaternion)
      .normalize();
    this.callbacks.onWindCharge(false, 0, mid, span, dir);

    if (launch) {
      this.callbacks.onWindSlash(mid, dir, span, power);
      this.windSlashAnim = 0.34;
      this.addImpactImpulse(0.45);
    }
  }

  public triggerChoreographedWindSlash(customDir?: THREE.Vector3): void {
    const lockedDir = customDir?.clone();
    this.startWindCharge();
    window.setTimeout(() => {
      if (this.windCharging) this.releaseWindSlash(true, lockedDir);
    }, 115);
  }

  public startQuakeCharge(): void {
    this.quakeCharging = true;
    this.quakeChargeTime = 0;
  }

  public releaseQuake(launch: boolean, customDir?: THREE.Vector3): void {
    const power = Math.min(1, Math.max(0.55, this.quakeChargeTime / 0.75));
    this.quakeCharging = false;
    this.quakeChargeTime = 0;

    const dir = customDir
      ? customDir.clone().normalize()
      : new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion).normalize();
    const handPos = this.camera.position.clone().addScaledVector(dir, 0.65);
    this.callbacks.onQuakeCharge(false, 0, handPos);

    if (launch) {
      this.callbacks.onQuakeRelease(handPos, dir, power);
      this.quakePunchAnim = 0.4;
      this.addImpactImpulse(0.78);
    }
  }

  public triggerChoreographedQuake(customDir?: THREE.Vector3): void {
    const lockedDir = customDir?.clone();
    this.startQuakeCharge();
    window.setTimeout(() => {
      if (this.quakeCharging) this.releaseQuake(true, lockedDir);
    }, 460);
  }

  private triggerFromViewportClick(clientX: number, clientY: number): void {
    const rect = this.domElement.getBoundingClientRect();
    _ndc.set(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1
    );
    _raycaster.setFromCamera(_ndc, this.camera);
    const origin = _raycaster.ray.origin.clone().addScaledVector(_raycaster.ray.direction, 0.34);
    this.fireActiveAction(origin, _raycaster.ray.direction.clone());
  }

  private fireActiveAction(origin: THREE.Vector3, dir: THREE.Vector3): void {
    if (this.activeMode === 'wind-slash') {
      this.triggerChoreographedWindSlash(dir);
      return;
    }
    if (this.activeMode === 'quake') {
      this.triggerChoreographedQuake(dir);
      return;
    }
    if (this.activeMode === 'black-hole') {
      this.callbacks.onTriggerBlackHole(origin.clone().addScaledVector(dir, 2.2));
      return;
    }
    if (this.activeMode === 'grab') {
      this.callbacks.onGrabToggle(origin, dir);
      this.shootRecoil = 0.28;
      return;
    }
    this.shootRecoil = 0.28;
    this.callbacks.onFirePrimary(origin, dir, this.activeMode);
  }

  public getAimPoint(distance: number): THREE.Vector3 {
    const pos = new THREE.Vector3();
    const dir = new THREE.Vector3(0, 0, -1);
    this.camera.getWorldPosition(pos);
    dir.applyQuaternion(this.camera.quaternion).normalize();
    return pos.addScaledVector(dir, distance);
  }

  public teleportTo(worldPos: THREE.Vector3, lookDir?: THREE.Vector3): void {
    this.camera.position.set(worldPos.x, worldPos.y + 1.75, worldPos.z);
    if (lookDir && lookDir.lengthSq() > 0.001) {
      const n = lookDir.clone().normalize();
      this.yaw = Math.atan2(-n.x, -n.z);
      this.pitch = Math.max(-0.6, Math.min(0.6, Math.asin(THREE.MathUtils.clamp(n.y, -0.8, 0.8))));
    }
    this.addImpactImpulse(0.45);
  }

  public update(
    dt: number,
    elapsedTime: number,
    isCosmicFinale: boolean,
    getGroundY?: (x: number, z: number, currentFootY: number) => number
  ): void {
    if (!this.enabled) return;

    const turnSpeed = 1.65;
    if (this.keys.has('arrowleft')) this.yaw += turnSpeed * dt;
    if (this.keys.has('arrowright')) this.yaw -= turnSpeed * dt;
    if (this.keys.has('arrowup')) this.pitch = Math.min(1.25, this.pitch + turnSpeed * 0.8 * dt);
    if (this.keys.has('arrowdown')) this.pitch = Math.max(-1.25, this.pitch - turnSpeed * 0.8 * dt);

    let shakePitch = 0;
    let shakeYaw = 0;
    if (this.impactShake > 0.002) {
      shakePitch = Math.sin(elapsedTime * 58) * this.impactShake * 0.02;
      shakeYaw = Math.cos(elapsedTime * 51) * this.impactShake * 0.015;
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
      const isDashing = this.keys.has('shift');
      const speed = this.isOpenIsland ? (isDashing ? 16.5 : 7.8) : 2.2;
      this.camera.position.addScaledVector(_move, speed * dt);
      if (!isCosmicFinale) {
        if (this.isOpenIsland) {
          // Keep player comfortably inside the 60m open-world island archipelago
          const rx = this.camera.position.x;
          const rz = this.camera.position.z + 12;
          const r = Math.hypot(rx, rz);
          if (r > 58) {
            this.camera.position.x = (rx / r) * 58;
            this.camera.position.z = (rz / r) * 58 - 12;
          }
        } else {
          this.camera.position.x = Math.max(-2.0, Math.min(2.0, this.camera.position.x));
          this.camera.position.z = Math.max(-2.0, Math.min(2.0, this.camera.position.z));
        }
      }
    }

    const eyeOffset = this.isOpenIsland ? 1.75 : 1.56;
    const groundY =
      this.isOpenIsland && getGroundY
        ? getGroundY(this.camera.position.x, this.camera.position.z, this.camera.position.y - eyeOffset)
        : 0;
    const baseHeight = groundY + eyeOffset;

    if (isCosmicFinale) {
      this.camera.position.y = baseHeight + Math.sin(elapsedTime * 0.55) * 0.14;
    } else {
      this.camera.position.y = THREE.MathUtils.lerp(this.camera.position.y, baseHeight, 0.16);
    }

    this.shootRecoil = Math.max(0, this.shootRecoil - dt * 1.6);
    this.windSlashAnim = Math.max(0, this.windSlashAnim - dt);
    this.quakePunchAnim = Math.max(0, this.quakePunchAnim - dt);

    const idleBob = Math.sin(elapsedTime * 2.1) * 0.008;

    // Animate Cel-Shaded Sorcerer Arms mirroring active anime gesture!
    if (this.windCharging) {
      this.windChargeTime = Math.min(1.4, this.windChargeTime + dt);
      const ratio = Math.min(1, this.windChargeTime / 0.5);
      this.leftArm.root.position.lerp(new THREE.Vector3(-0.13, -0.1 + idleBob, -0.46), 0.25);
      this.rightArm.root.position.lerp(new THREE.Vector3(0.13, -0.1 - idleBob, -0.46), 0.25);
      this.leftArm.root.rotation.set(0.28, 0.42, this.windSlashTilt);
      this.rightArm.root.rotation.set(0.28, -0.42, this.windSlashTilt);
      this.setArmHandPose(this.leftArm, 'middle-pinch', -1);
      this.setArmHandPose(this.rightArm, 'middle-pinch', 1);

      this.camera.getWorldPosition(_aimPos);
      _aimDir.set(0, 0, -1).applyQuaternion(this.camera.quaternion).normalize();
      _aimPos.addScaledVector(_aimDir, 0.55);
      _span.set(1, this.windSlashTilt, 0).applyQuaternion(this.camera.quaternion).normalize();
      this.callbacks.onWindCharge(true, ratio, _aimPos, _span, _aimDir);
    } else if (this.windSlashAnim > 0) {
      this.leftArm.root.position.lerp(new THREE.Vector3(-0.46, -0.02, -0.38), 0.34);
      this.rightArm.root.position.lerp(new THREE.Vector3(0.46, -0.22, -0.38), 0.34);
      this.leftArm.root.rotation.set(0.1, -0.65, 0.52);
      this.rightArm.root.rotation.set(0.1, 0.65, -0.52);
      this.setArmHandPose(this.leftArm, 'open', -1);
      this.setArmHandPose(this.rightArm, 'open', 1);
    } else if (this.quakeCharging) {
      // Closed-fist center charge pose (Frame 6 of the Reel!)
      this.quakeChargeTime = Math.min(1.5, this.quakeChargeTime + dt);
      const ratio = Math.min(1, this.quakeChargeTime / 0.72);
      const jitter = Math.sin(elapsedTime * 55) * 0.008 * ratio;
      this.rightArm.root.position.lerp(new THREE.Vector3(0.1 + jitter, -0.1 + jitter, -0.42), 0.26);
      this.rightArm.root.rotation.set(0.22, -0.22, -0.15);
      this.leftArm.root.position.lerp(new THREE.Vector3(-0.32, -0.28, -0.44), 0.16);
      this.setArmHandPose(this.rightArm, 'fist', 1);
      this.setArmHandPose(this.leftArm, 'open', -1);

      const qPos = this.getAimPoint(0.62);
      this.callbacks.onQuakeCharge(true, ratio, qPos);
    } else if (this.quakePunchAnim > 0) {
      this.rightArm.root.position.lerp(new THREE.Vector3(0.06, -0.06, -0.62), 0.38);
      this.rightArm.root.rotation.set(0.05, -0.08, 0);
      this.setArmHandPose(this.rightArm, 'fist', 1);
    } else {
      // Default iconic right Sorcerer arm raised gracefully toward center-left (like Frame 8!)
      this.leftArm.root.position.lerp(new THREE.Vector3(-0.32, -0.28 + idleBob, -0.46), 0.14);
      this.leftArm.root.rotation.set(0.12, 0.22, 0.12);

      const pinchPose = this.activeMode === 'shoot' || this.activeMode === 'portal';
      this.rightArm.root.position.lerp(
        new THREE.Vector3(
          pinchPose ? 0.14 : 0.24,
          (pinchPose ? -0.13 : -0.2) - idleBob,
          -0.44 + this.shootRecoil * 0.09
        ),
        0.16
      );
      this.rightArm.root.rotation.set(
        (pinchPose ? 0.34 : 0.18) + this.shootRecoil * 0.55,
        pinchPose ? -0.34 : -0.2,
        -0.16
      );
      this.setArmHandPose(this.leftArm, 'open', -1);
      this.setArmHandPose(
        this.rightArm,
        this.activeMode === 'quake' ? 'fist' : pinchPose ? 'pinch' : 'open',
        1
      );
    }
  }
}
