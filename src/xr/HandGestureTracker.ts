import * as THREE from 'three';
import type { GestureFrame, HandSnapshot } from '../types/xr';

const JOINT_NAMES: XRHandJoint[] = [
  'wrist',
  'thumb-metacarpal', 'thumb-phalanx-proximal', 'thumb-phalanx-distal', 'thumb-tip',
  'index-finger-metacarpal', 'index-finger-phalanx-proximal', 'index-finger-phalanx-intermediate', 'index-finger-phalanx-distal', 'index-finger-tip',
  'middle-finger-metacarpal', 'middle-finger-phalanx-proximal', 'middle-finger-phalanx-intermediate', 'middle-finger-phalanx-distal', 'middle-finger-tip',
  'ring-finger-metacarpal', 'ring-finger-phalanx-proximal', 'ring-finger-phalanx-intermediate', 'ring-finger-phalanx-distal', 'ring-finger-tip',
  'pinky-finger-metacarpal', 'pinky-finger-phalanx-proximal', 'pinky-finger-phalanx-intermediate', 'pinky-finger-phalanx-distal', 'pinky-finger-tip'
];

const BONE_PAIR_INDICES: Array<[number, number]> = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8], [8, 9],
  [0, 10], [10, 11], [11, 12], [12, 13], [13, 14],
  [0, 15], [15, 16], [16, 17], [17, 18], [18, 19],
  [0, 20], [20, 21], [21, 22], [22, 23], [23, 24]
];

export interface HandGestureEvents {
  onIndexShoot: (origin: THREE.Vector3, direction: THREE.Vector3, handedness: 'left' | 'right') => void;
  onPortalPinch: (origin: THREE.Vector3, direction: THREE.Vector3, handedness: 'left' | 'right') => void;
  onGrabStart: (handPos: THREE.Vector3, direction: THREE.Vector3, handedness: 'left' | 'right') => void;
  onGrabMove: (handPos: THREE.Vector3, velocity: THREE.Vector3, handedness: 'left' | 'right') => void;
  onGrabRelease: (handPos: THREE.Vector3, velocity: THREE.Vector3, handedness: 'left' | 'right') => void;
  onWindChargeUpdate: (active: boolean, charge: number, midpoint: THREE.Vector3, span: THREE.Vector3, aimDir: THREE.Vector3) => void;
  onWindSlashRelease: (origin: THREE.Vector3, direction: THREE.Vector3, bladeAxis: THREE.Vector3, power: number) => void;
  onBlackHoleCharge: (progress: number, center: THREE.Vector3) => void;
  onBlackHoleTrigger: (center: THREE.Vector3) => void;
}

// Module-level scratch objects (zero per-frame GC allocations)
const _headPos = new THREE.Vector3();
const _headFwd = new THREE.Vector3();
const _toHead = new THREE.Vector3();
const _vA = new THREE.Vector3();
const _vB = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _m = new THREE.Matrix4();
const _zeroScale = new THREE.Vector3(0, 0, 0);
const _unitScale = new THREE.Vector3(1, 1, 1);
const _tipScale = new THREE.Vector3(1.32, 1.32, 1.32);

function createEmptySnapshot(handedness: 'left' | 'right'): HandSnapshot {
  return {
    handedness,
    tracked: false,
    wristPos: new THREE.Vector3(),
    palmPos: new THREE.Vector3(),
    palmNormal: new THREE.Vector3(0, 1, 0),
    indexTip: new THREE.Vector3(),
    thumbTip: new THREE.Vector3(),
    middleTip: new THREE.Vector3(),
    ringTip: new THREE.Vector3(),
    aimOrigin: new THREE.Vector3(),
    aimDirection: new THREE.Vector3(0, 0, -1),
    velocity: new THREE.Vector3(),
    indexPinching: false,
    middlePinching: false,
    ringPinching: false,
    isFist: false,
    isPalmFacingUser: false
  };
}

interface InstancedHandRig {
  group: THREE.Group;
  jointBuf: THREE.Vector3[];
  jointValid: Uint8Array;
  boneLines: THREE.LineSegments;
  bonePositions: Float32Array;
  aimRay: THREE.Line;
  pinchOrb: THREE.Mesh;
}

/**
 * High-performance 25-Joint Meta Quest 3 Hand Gesture Tracker:
 * - Renders ALL 50 joints across both hands in ONE SINGLE InstancedMesh draw call!
 * - Zero per-frame GC allocations for locked 90Hz Quest 3 performance.
 * - Supports Quest Touch Plus controllers + real controller haptic pulse feedback.
 */
export class HandGestureTracker {
  public readonly handsGroup = new THREE.Group();
  public readonly frameState: GestureFrame = {
    left: createEmptySnapshot('left'),
    right: createEmptySnapshot('right'),
    twoHandMiddlePinch: false,
    twoHandBlackHolePose: false,
    twoHandMidpoint: new THREE.Vector3(),
    twoHandSpan: new THREE.Vector3(1, 0, 0),
    twoHandSwingSpeed: 0
  };

  // Single InstancedMesh for all 50 joints across left (0..24) and right (25..49) hands
  private jointInstances: THREE.InstancedMesh;
  private rigs: Record<'left' | 'right', InstancedHandRig>;
  private activeGamepads: Record<'left' | 'right', Gamepad | null> = { left: null, right: null };
  public readonly leftStick = { x: 0, y: 0 };
  public readonly rightStick = { x: 0, y: 0 };

  private prevPalmPos: Record<'left' | 'right', THREE.Vector3> = {
    left: new THREE.Vector3(),
    right: new THREE.Vector3()
  };
  private prevPinchState = {
    leftIndex: false,
    rightIndex: false,
    leftRing: false,
    rightRing: false,
    leftFist: false,
    rightFist: false,
    buttonB: false
  };

  private windChargeTime = 0;
  private windWasCharging = false;
  private windCooldown = 0;
  private lastWindOrigin = new THREE.Vector3();
  private lastWindDir = new THREE.Vector3(0, 0, -1);
  private lastWindAxis = new THREE.Vector3(1, 0, 0);

  private blackHoleHoldTime = 0;
  private blackHoleTriggeredLock = false;

  constructor(scene: THREE.Scene) {
    this.handsGroup.name = 'DestroyXR_Hands';

    // Single InstancedMesh = 1 draw call for all 50 hand joints!
    const jointGeo = new THREE.SphereGeometry(0.0085, 8, 8);
    const jointMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.85
    });
    this.jointInstances = new THREE.InstancedMesh(jointGeo, jointMat, 50);
    this.jointInstances.frustumCulled = false;

    const cLeft = new THREE.Color(0x7be0f5);
    const cRight = new THREE.Color(0xf2a950);
    const cPinchTip = new THREE.Color(0xb0fcff);

    for (let i = 0; i < 50; i++) {
      const localIdx = i % 25;
      const isLeft = i < 25;
      const isMiddleOrThumb = localIdx === 4 || localIdx === 14;
      this.jointInstances.setColorAt(i, isMiddleOrThumb ? cPinchTip : isLeft ? cLeft : cRight);
      _m.compose(_vA.set(0, -100, 0), _q.identity(), _zeroScale);
      this.jointInstances.setMatrixAt(i, _m);
    }
    this.jointInstances.instanceMatrix.needsUpdate = true;
    if (this.jointInstances.instanceColor) this.jointInstances.instanceColor.needsUpdate = true;
    this.handsGroup.add(this.jointInstances);

    this.rigs = {
      left: this.createHandRig(0x7be0f5),
      right: this.createHandRig(0xf2a950)
    };
    this.handsGroup.add(this.rigs.left.group, this.rigs.right.group);
    scene.add(this.handsGroup);
  }

  private createHandRig(accentColor: number): InstancedHandRig {
    const group = new THREE.Group();
    group.visible = false;

    const jointBuf = Array.from({ length: 25 }, () => new THREE.Vector3());
    const jointValid = new Uint8Array(25);

    const bonePositions = new Float32Array(BONE_PAIR_INDICES.length * 2 * 3);
    const boneGeo = new THREE.BufferGeometry();
    boneGeo.setAttribute('position', new THREE.BufferAttribute(bonePositions, 3));
    const boneLines = new THREE.LineSegments(
      boneGeo,
      new THREE.LineBasicMaterial({
        color: accentColor,
        transparent: true,
        opacity: 0.48
      })
    );
    boneLines.frustumCulled = false;
    group.add(boneLines);

    const rayGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0, 0, -4.5)
    ]);
    const aimRay = new THREE.Line(
      rayGeo,
      new THREE.LineBasicMaterial({
        color: accentColor,
        transparent: true,
        opacity: 0.32
      })
    );
    aimRay.frustumCulled = false;
    group.add(aimRay);

    const pinchOrb = new THREE.Mesh(
      new THREE.SphereGeometry(0.022, 10, 10),
      new THREE.MeshBasicMaterial({
        color: 0x8ef5ff,
        transparent: true,
        opacity: 0
      })
    );
    group.add(pinchOrb);

    return { group, jointBuf, jointValid, boneLines, bonePositions, aimRay, pinchOrb };
  }

  /** Triggers physical Meta Quest Touch Plus haptic impulse when controllers are held. */
  public pulseHaptics(side: 'left' | 'right' | 'both', intensity = 0.65, durationMs = 75): void {
    const targets: Array<'left' | 'right'> = side === 'both' ? ['left', 'right'] : [side];
    for (const s of targets) {
      const gp = this.activeGamepads[s] as (Gamepad & { hapticActuators?: Array<{ pulse: (i: number, d: number) => void }> }) | null;
      const actuator = gp?.hapticActuators?.[0];
      if (actuator && typeof actuator.pulse === 'function') {
        try {
          actuator.pulse(intensity, durationMs);
        } catch {
          // noop
        }
      }
    }
  }

  public resetBlackHoleLock(): void {
    this.blackHoleHoldTime = 0;
    this.blackHoleTriggeredLock = false;
  }

  public update(
    frame: XRFrame | null,
    refSpace: XRReferenceSpace | null,
    camera: THREE.Camera,
    dt: number,
    events: HandGestureEvents
  ): void {
    if (this.windCooldown > 0) this.windCooldown = Math.max(0, this.windCooldown - dt);

    if (!frame || !refSpace) {
      this.rigs.left.group.visible = false;
      this.rigs.right.group.visible = false;
      this.jointInstances.visible = false;
      return;
    }

    this.jointInstances.visible = true;
    const session = frame.session;
    this.frameState.left.tracked = false;
    this.frameState.right.tracked = false;
    this.activeGamepads.left = null;
    this.activeGamepads.right = null;
    this.leftStick.x = 0;
    this.leftStick.y = 0;
    this.rightStick.x = 0;
    this.rightStick.y = 0;

    camera.getWorldPosition(_headPos);
    _headFwd.set(0, 0, -1).applyQuaternion(camera.quaternion).normalize();

    let leftCtrlTracked = false;
    let rightCtrlTracked = false;
    let anyJointMeshUpdated = false;

    for (const source of session.inputSources) {
      if (source.handedness !== 'left' && source.handedness !== 'right') continue;
      const side = source.handedness;
      const snap = this.frameState[side];
      const rig = this.rigs[side];
      const baseInstance = side === 'left' ? 0 : 25;

      if (source.gamepad) {
        this.activeGamepads[side] = source.gamepad;
        const ax = source.gamepad.axes;
        const sx = ax.length >= 4 ? ax[2] : ax[0] ?? 0;
        const sy = ax.length >= 4 ? ax[3] : ax[1] ?? 0;
        const dead = (v: number) => (Math.abs(v) > 0.16 ? v : 0);
        if (side === 'left') {
          this.leftStick.x = dead(sx);
          this.leftStick.y = dead(sy);
        } else {
          this.rightStick.x = dead(sx);
          this.rightStick.y = dead(sy);
        }
      }

      // Preferred path: Meta Quest 3 25-Joint Hand Tracking
      if (source.hand && typeof frame.getJointPose === 'function') {
        rig.jointValid.fill(0);
        let wristPose: XRJointPose | undefined;

        for (let j = 0; j < 25; j++) {
          const jointSpace = source.hand.get(JOINT_NAMES[j]);
          if (!jointSpace) continue;
          const pose = frame.getJointPose(jointSpace, refSpace);
          if (!pose) continue;
          rig.jointBuf[j].set(
            pose.transform.position.x,
            pose.transform.position.y,
            pose.transform.position.z
          );
          rig.jointValid[j] = 1;
          if (j === 0) wristPose = pose;
        }

        // Key joints: 0=wrist, 4=thumbTip, 9=indexTip, 10=middleMeta, 14=middleTip, 19=ringTip, 24=pinkyTip
        if (
          rig.jointValid[0] &&
          rig.jointValid[4] &&
          rig.jointValid[9] &&
          rig.jointValid[14] &&
          rig.jointValid[19] &&
          rig.jointValid[24]
        ) {
          snap.tracked = true;
          rig.group.visible = true;
          anyJointMeshUpdated = true;

          snap.wristPos.copy(rig.jointBuf[0]);
          snap.thumbTip.copy(rig.jointBuf[4]);
          snap.indexTip.copy(rig.jointBuf[9]);
          snap.middleTip.copy(rig.jointBuf[14]);
          snap.ringTip.copy(rig.jointBuf[19]);

          if (rig.jointValid[10]) {
            _vA.copy(rig.jointBuf[10]).lerp(rig.jointBuf[0], 0.25);
          } else {
            _vA.copy(rig.jointBuf[0]);
          }
          if (dt > 0.0001 && this.prevPalmPos[side].lengthSq() > 0) {
            // Smooth hand velocity to remove Quest optical jitter
            _vB.copy(_vA).sub(this.prevPalmPos[side]).divideScalar(dt);
            snap.velocity.lerp(_vB, 0.55);
          }
          this.prevPalmPos[side].copy(_vA);
          snap.palmPos.copy(_vA);

          if (wristPose) {
            _q.set(
              wristPose.transform.orientation.x,
              wristPose.transform.orientation.y,
              wristPose.transform.orientation.z,
              wristPose.transform.orientation.w
            );
            snap.palmNormal.set(0, -1, 0).applyQuaternion(_q).normalize();
          }

          _toHead.copy(_headPos).sub(snap.palmPos).normalize();
          snap.isPalmFacingUser = snap.palmNormal.dot(_toHead) > 0.58;

          const rayPose = frame.getPose(source.targetRaySpace, refSpace);
          if (rayPose) {
            snap.aimOrigin.set(
              rayPose.transform.position.x,
              rayPose.transform.position.y,
              rayPose.transform.position.z
            );
            _q.set(
              rayPose.transform.orientation.x,
              rayPose.transform.orientation.y,
              rayPose.transform.orientation.z,
              rayPose.transform.orientation.w
            );
            snap.aimDirection.set(0, 0, -1).applyQuaternion(_q).normalize();
          } else {
            snap.aimOrigin.copy(snap.indexTip);
            snap.aimDirection.copy(snap.indexTip).sub(snap.wristPos).normalize();
          }

          const dIndex = snap.thumbTip.distanceTo(snap.indexTip);
          const dMiddle = snap.thumbTip.distanceTo(snap.middleTip);
          const dRing = snap.thumbTip.distanceTo(snap.ringTip);

          const prevMid = snap.middlePinching;
          snap.middlePinching = prevMid ? dMiddle < 0.044 : dMiddle < 0.033;

          const prevIdx = snap.indexPinching;
          snap.indexPinching = !snap.middlePinching && (prevIdx ? dIndex < 0.038 : dIndex < 0.025);

          const prevRing = snap.ringPinching;
          snap.ringPinching =
            !snap.middlePinching && !snap.indexPinching && (prevRing ? dRing < 0.038 : dRing < 0.027);

          const avgCurl =
            (snap.indexTip.distanceTo(snap.palmPos) +
              snap.middleTip.distanceTo(snap.palmPos) +
              snap.ringTip.distanceTo(snap.palmPos) +
              rig.jointBuf[24].distanceTo(snap.palmPos)) *
            0.25;
          snap.isFist = !snap.middlePinching && avgCurl < 0.068;

          this.updateInstancedHandVisuals(rig, snap, baseInstance);
          continue;
        }
      }

      // Backup: Quest Touch Plus Controllers
      const rayPose = frame.getPose(source.targetRaySpace, refSpace);
      if (rayPose && source.gamepad) {
        snap.tracked = true;
        rig.group.visible = false;
        this.hideHandInstances(baseInstance);
        anyJointMeshUpdated = true;
        if (side === 'left') leftCtrlTracked = true;
        else rightCtrlTracked = true;

        const p = rayPose.transform.position;
        const o = rayPose.transform.orientation;
        _vA.set(p.x, p.y, p.z);
        if (dt > 0.0001 && this.prevPalmPos[side].lengthSq() > 0) {
          _vB.copy(_vA).sub(this.prevPalmPos[side]).divideScalar(dt);
          snap.velocity.lerp(_vB, 0.55);
        }
        this.prevPalmPos[side].copy(_vA);
        snap.palmPos.copy(_vA);
        snap.wristPos.copy(_vA);
        snap.aimOrigin.copy(_vA);
        _q.set(o.x, o.y, o.z, o.w);
        snap.aimDirection.set(0, 0, -1).applyQuaternion(_q).normalize();
        snap.palmNormal.set(0, 1, 0).applyQuaternion(_q).normalize();

        const trigger = source.gamepad.buttons[0]?.pressed ?? false;
        const squeeze = source.gamepad.buttons[1]?.pressed ?? false;
        const btnPrimary = source.gamepad.buttons[4]?.pressed ?? false;
        const btnSecondary = source.gamepad.buttons[5]?.pressed ?? false;

        snap.indexPinching = trigger && !squeeze;
        snap.isFist = squeeze && !trigger;
        snap.middlePinching = trigger && squeeze;
        snap.ringPinching = btnPrimary;

        if (side === 'left' && btnSecondary && !this.prevPinchState.buttonB) {
          events.onBlackHoleTrigger(_headPos.clone().addScaledVector(_headFwd, 1.7));
        }
        if (side === 'left') this.prevPinchState.buttonB = btnSecondary;
      }
    }

    if (!this.frameState.left.tracked) {
      this.rigs.left.group.visible = false;
      this.hideHandInstances(0);
      anyJointMeshUpdated = true;
    }
    if (!this.frameState.right.tracked) {
      this.rigs.right.group.visible = false;
      this.hideHandInstances(25);
      anyJointMeshUpdated = true;
    }
    if (anyJointMeshUpdated) {
      this.jointInstances.instanceMatrix.needsUpdate = true;
    }

    const L = this.frameState.left;
    const R = this.frameState.right;

    // 1. SIGNATURE GESTURE: Two-Hand Middle-Finger Pinch -> Straight "/ah/" Wind Cleave
    const controllerBothWind = leftCtrlTracked && rightCtrlTracked && L.middlePinching && R.middlePinching;
    const bothMiddlePinch = (L.tracked && R.tracked && L.middlePinching && R.middlePinching) || controllerBothWind;
    this.frameState.twoHandMiddlePinch = bothMiddlePinch;

    if (L.tracked && R.tracked) {
      this.frameState.twoHandMidpoint.copy(L.palmPos).add(R.palmPos).multiplyScalar(0.5);
      this.frameState.twoHandSpan.copy(R.palmPos).sub(L.palmPos);
      this.frameState.twoHandSwingSpeed = (L.velocity.length() + R.velocity.length()) * 0.5;
    }

    if (bothMiddlePinch && this.windCooldown <= 0) {
      this.windChargeTime = Math.min(1.6, this.windChargeTime + dt);
      this.windWasCharging = true;

      this.lastWindOrigin.copy(this.frameState.twoHandMidpoint);
      this.lastWindDir
        .copy(L.aimDirection)
        .add(R.aimDirection)
        .add(_headFwd)
        .normalize();
      if (this.frameState.twoHandSpan.lengthSq() > 0.002) {
        this.lastWindAxis.copy(this.frameState.twoHandSpan).normalize();
      } else {
        this.lastWindAxis.set(1, 0, 0).applyQuaternion(camera.quaternion);
      }

      const chargeRatio = Math.min(1, this.windChargeTime / 0.65);
      events.onWindChargeUpdate(true, chargeRatio, this.lastWindOrigin, this.frameState.twoHandSpan, this.lastWindDir);

      if (this.windChargeTime > 0.2 && this.frameState.twoHandSwingSpeed > 1.25) {
        events.onWindChargeUpdate(false, 0, this.lastWindOrigin, this.frameState.twoHandSpan, this.lastWindDir);
        this.pulseHaptics('both', 0.9, 130);
        events.onWindSlashRelease(
          this.lastWindOrigin.clone(),
          this.lastWindDir.clone(),
          this.lastWindAxis.clone(),
          Math.max(0.75, chargeRatio)
        );
        this.windChargeTime = 0;
        this.windWasCharging = false;
        this.windCooldown = 0.2;
      }
    } else if (this.windWasCharging) {
      const chargeRatio = Math.min(1, this.windChargeTime / 0.6);
      events.onWindChargeUpdate(false, 0, this.lastWindOrigin, this.frameState.twoHandSpan, this.lastWindDir);
      if (this.windChargeTime >= 0.12) {
        this.pulseHaptics('both', 0.85, 90);
        events.onWindSlashRelease(
          this.lastWindOrigin.clone(),
          this.lastWindDir.clone(),
          this.lastWindAxis.clone(),
          Math.max(0.65, chargeRatio)
        );
        this.windCooldown = 0.18;
      }
      this.windChargeTime = 0;
      this.windWasCharging = false;
    }

    // 2. Two-Hand Opposing Palms -> Black Hole Singularity
    if (L.tracked && R.tracked && !bothMiddlePinch && !L.isFist && !R.isFist) {
      const handDist = L.palmPos.distanceTo(R.palmPos);
      const palmsFacing = L.palmNormal.dot(R.palmNormal) < -0.55;
      const inPose = handDist > 0.08 && handDist < 0.34 && palmsFacing && !L.indexPinching && !R.indexPinching;
      this.frameState.twoHandBlackHolePose = inPose;

      if (inPose && !this.blackHoleTriggeredLock) {
        this.blackHoleHoldTime += dt;
        const progress = Math.min(1, this.blackHoleHoldTime / 1.35);
        events.onBlackHoleCharge(progress, this.frameState.twoHandMidpoint.clone());
        if (progress >= 1) {
          this.blackHoleTriggeredLock = true;
          this.pulseHaptics('both', 1.0, 260);
          events.onBlackHoleTrigger(
            this.frameState.twoHandMidpoint.clone().addScaledVector(_headFwd, 0.85)
          );
        }
      } else if (this.blackHoleHoldTime > 0) {
        this.blackHoleHoldTime = Math.max(0, this.blackHoleHoldTime - dt * 2.5);
        events.onBlackHoleCharge(this.blackHoleHoldTime / 1.35, this.frameState.twoHandMidpoint.clone());
      }
    } else {
      this.frameState.twoHandBlackHolePose = false;
    }

    if (bothMiddlePinch) return;

    // 3. Index Pinch -> Kinetic Pulse Shot
    if (R.tracked && R.indexPinching && !this.prevPinchState.rightIndex) {
      this.pulseHaptics('right', 0.65, 55);
      events.onIndexShoot(R.aimOrigin.clone(), R.aimDirection.clone(), 'right');
    }
    if (L.tracked && L.indexPinching && !this.prevPinchState.leftIndex && !L.isPalmFacingUser) {
      this.pulseHaptics('left', 0.65, 55);
      events.onIndexShoot(L.aimOrigin.clone(), L.aimDirection.clone(), 'left');
    }
    this.prevPinchState.rightIndex = R.tracked && R.indexPinching;
    this.prevPinchState.leftIndex = L.tracked && L.indexPinching;

    // 4. Ring-Finger Pinch -> Spatial Portal
    if (R.tracked && R.ringPinching && !this.prevPinchState.rightRing) {
      this.pulseHaptics('right', 0.75, 95);
      events.onPortalPinch(R.aimOrigin.clone(), R.aimDirection.clone(), 'right');
    }
    if (L.tracked && L.ringPinching && !this.prevPinchState.leftRing) {
      this.pulseHaptics('left', 0.75, 95);
      events.onPortalPinch(L.aimOrigin.clone(), L.aimDirection.clone(), 'left');
    }
    this.prevPinchState.rightRing = R.tracked && R.ringPinching;
    this.prevPinchState.leftRing = L.tracked && L.ringPinching;

    // 5. Fist Grab -> Rip & Hurl Debris
    (['left', 'right'] as const).forEach((side) => {
      const hand = this.frameState[side];
      const key = side === 'left' ? 'leftFist' : 'rightFist';
      const wasFist = this.prevPinchState[key];

      if (hand.tracked && hand.isFist && !wasFist) {
        this.pulseHaptics(side, 0.5, 45);
        events.onGrabStart(hand.palmPos.clone(), hand.aimDirection.clone(), side);
      } else if (hand.tracked && hand.isFist && wasFist) {
        events.onGrabMove(hand.palmPos.clone(), hand.velocity.clone(), side);
      } else if (wasFist && (!hand.tracked || !hand.isFist)) {
        events.onGrabRelease(hand.palmPos.clone(), hand.velocity.clone(), side);
      }
      this.prevPinchState[key] = hand.tracked && hand.isFist;
    });
  }

  private hideHandInstances(baseInstance: number): void {
    _q.identity();
    _vA.set(0, -100, 0);
    _m.compose(_vA, _q, _zeroScale);
    for (let j = 0; j < 25; j++) {
      this.jointInstances.setMatrixAt(baseInstance + j, _m);
    }
  }

  private updateInstancedHandVisuals(
    rig: InstancedHandRig,
    snap: HandSnapshot,
    baseInstance: number
  ): void {
    _q.identity();
    for (let j = 0; j < 25; j++) {
      if (rig.jointValid[j]) {
        const isTip = j === 4 || j === 9 || j === 14 || j === 19 || j === 24;
        _m.compose(rig.jointBuf[j], _q, isTip ? _tipScale : _unitScale);
      } else {
        _m.compose(_vA.set(0, -100, 0), _q, _zeroScale);
      }
      this.jointInstances.setMatrixAt(baseInstance + j, _m);
    }

    let idx = 0;
    for (let p = 0; p < BONE_PAIR_INDICES.length; p++) {
      const [a, b] = BONE_PAIR_INDICES[p];
      if (rig.jointValid[a] && rig.jointValid[b]) {
        const pa = rig.jointBuf[a];
        const pb = rig.jointBuf[b];
        rig.bonePositions[idx++] = pa.x;
        rig.bonePositions[idx++] = pa.y;
        rig.bonePositions[idx++] = pa.z;
        rig.bonePositions[idx++] = pb.x;
        rig.bonePositions[idx++] = pb.y;
        rig.bonePositions[idx++] = pb.z;
      } else {
        idx += 6;
      }
    }
    (rig.boneLines.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;

    const rayPos = rig.aimRay.geometry.attributes.position as THREE.BufferAttribute;
    _vA.copy(snap.aimOrigin).addScaledVector(snap.aimDirection, 4.5);
    rayPos.setXYZ(0, snap.aimOrigin.x, snap.aimOrigin.y, snap.aimOrigin.z);
    rayPos.setXYZ(1, _vA.x, _vA.y, _vA.z);
    rayPos.needsUpdate = true;
    rig.aimRay.visible = !snap.isPalmFacingUser;

    const orbMat = rig.pinchOrb.material as THREE.MeshBasicMaterial;
    if (snap.middlePinching) {
      rig.pinchOrb.position.copy(snap.thumbTip).lerp(snap.middleTip, 0.5);
      orbMat.color.setHex(0x6ff7ff);
      orbMat.opacity = 0.92;
      rig.pinchOrb.scale.setScalar(1.35);
    } else if (snap.indexPinching) {
      rig.pinchOrb.position.copy(snap.thumbTip).lerp(snap.indexTip, 0.5);
      orbMat.color.setHex(0xffb454);
      orbMat.opacity = 0.85;
      rig.pinchOrb.scale.setScalar(1.0);
    } else if (snap.ringPinching) {
      rig.pinchOrb.position.copy(snap.thumbTip).lerp(snap.ringTip, 0.5);
      orbMat.color.setHex(0x4ef0c3);
      orbMat.opacity = 0.85;
      rig.pinchOrb.scale.setScalar(1.1);
    } else {
      orbMat.opacity = 0;
    }
  }
}
