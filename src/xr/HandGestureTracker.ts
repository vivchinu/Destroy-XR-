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

// 24 articulated bone segments per hand with realistic anatomical radii (meters)
const BONE_SEGMENTS: Array<[number, number, number]> = [
  // Thumb
  [0, 1, 0.0115], [1, 2, 0.0102], [2, 3, 0.0088], [3, 4, 0.0076],
  // Index
  [0, 5, 0.0105], [5, 6, 0.0094], [6, 7, 0.0084], [7, 8, 0.0075], [8, 9, 0.0066],
  // Middle
  [0, 10, 0.0108], [10, 11, 0.0096], [11, 12, 0.0086], [12, 13, 0.0077], [13, 14, 0.0068],
  // Ring
  [0, 15, 0.0102], [15, 16, 0.0090], [16, 17, 0.0080], [17, 18, 0.0071], [18, 19, 0.0063],
  // Pinky
  [0, 20, 0.0092], [20, 21, 0.0078], [21, 22, 0.0069], [22, 23, 0.0061], [23, 24, 0.0055]
];

// Knuckle / joint sphere radii matching real hand anatomy
const JOINT_RADII = [
  0.016, // 0 wrist
  0.012, 0.0105, 0.0092, 0.0078, // thumb
  0.011, 0.0102, 0.0088, 0.0078, 0.0068, // index
  0.0112, 0.0105, 0.009, 0.008, 0.007, // middle
  0.0105, 0.0098, 0.0084, 0.0074, 0.0064, // ring
  0.0095, 0.0086, 0.0074, 0.0064, 0.0056 // pinky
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
const _vC = new THREE.Vector3();
const _vMid = new THREE.Vector3();
const _vDir = new THREE.Vector3();
const _basisX = new THREE.Vector3();
const _basisY = new THREE.Vector3();
const _basisZ = new THREE.Vector3();
const _upY = new THREE.Vector3(0, 1, 0);
const _q = new THREE.Quaternion();
const _m = new THREE.Matrix4();
const _basisMat = new THREE.Matrix4();
const _zeroScale = new THREE.Vector3(0, 0, 0);
const _scaleVec = new THREE.Vector3();

function createEmptySnapshot(handedness: 'left' | 'right'): HandSnapshot {
  return {
    handedness,
    tracked: false,
    confidenceOk: false,
    isHandMesh: false,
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

interface ArticulatedHandRig {
  group: THREE.Group;
  jointBuf: THREE.Vector3[];
  smoothedBuf: THREE.Vector3[];
  jointValid: Uint8Array;
  hasSmoothedInit: boolean;
  /** Sculpted 3D palm + Sorcerer cuff + navy forearm sleeve anchored live to the user's hand. */
  palmAssembly: THREE.Group;
  /** Stylized cel-shaded Sorcerer glove shown when holding Touch Plus controllers. */
  controllerGlove: THREE.Group;
  aimRay: THREE.Line;
  pinchOrb: THREE.Mesh;
}

/**
 * High-performance 25-Joint Meta Quest 3 Hand Mesh & Gesture Tracker:
 * - Renders a full articulated 3D Cel-Shaded Anime Sorcerer Hand Mesh directly
 *   overlaid on BOTH real hands (GPU-instanced tapered 3D phalanges + sculpted
 *   knuckles + crisp black manga ink outlines + sculpted palm + white cuff +
 *   dark-navy Sorcerer sleeve!) in just 4 InstancedMesh draw calls total.
 * - Includes anatomical pose validation, EMA joint/velocity smoothing, pinch
 *   hysteresis, and strict visibility gating so ZERO hand mesh or hand UI ever
 *   appears when your hand is out of view!
 */
export class HandGestureTracker {
  public readonly handsGroup = new THREE.Group();
  public readonly frameState: GestureFrame = {
    left: createEmptySnapshot('left'),
    right: createEmptySnapshot('right'),
    hasVisibleHand: false,
    twoHandMiddlePinch: false,
    twoHandBlackHolePose: false,
    twoHandMidpoint: new THREE.Vector3(),
    twoHandSpan: new THREE.Vector3(1, 0, 0),
    twoHandSwingSpeed: 0
  };

  // GPU-Instanced 3D Cel-Shaded Hand Mesh (50 knuckles + 48 tapered finger phalanges + ink outlines!)
  private jointSkinInst: THREE.InstancedMesh;
  private jointInkInst: THREE.InstancedMesh;
  private boneSkinInst: THREE.InstancedMesh;
  private boneInkInst: THREE.InstancedMesh;

  private rigs: Record<'left' | 'right', ArticulatedHandRig>;
  private activeGamepads: Record<'left' | 'right', Gamepad | null> = { left: null, right: null };
  public readonly leftStick = { x: 0, y: 0 };
  public readonly rightStick = { x: 0, y: 0 };

  private trackedFrames: Record<'left' | 'right', number> = { left: 0, right: 0 };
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
    this.handsGroup.name = 'DestroyXR_ArticulatedHandMeshes';

    const skinMat = new THREE.MeshLambertMaterial({
      color: 0xf4c8ab,
      emissive: 0x3b2316,
      emissiveIntensity: 0.24
    });
    const inkMat = new THREE.MeshBasicMaterial({
      color: 0x0f1420,
      side: THREE.BackSide
    });

    // 1. All 50 knuckles/tips (unit sphere scaled per anatomical joint radius)
    const knuckleGeo = new THREE.SphereGeometry(1.0, 9, 8);
    this.jointSkinInst = new THREE.InstancedMesh(knuckleGeo, skinMat, 50);
    this.jointInkInst = new THREE.InstancedMesh(knuckleGeo, inkMat, 50);
    this.jointSkinInst.frustumCulled = false;
    this.jointInkInst.frustumCulled = false;

    // 2. All 48 tapered finger phalanx segments (24 per hand, unit height along +Y)
    const phalanxGeo = new THREE.CylinderGeometry(0.84, 1.04, 1.0, 8, 1);
    this.boneSkinInst = new THREE.InstancedMesh(phalanxGeo, skinMat, 48);
    this.boneInkInst = new THREE.InstancedMesh(phalanxGeo, inkMat, 48);
    this.boneSkinInst.frustumCulled = false;
    this.boneInkInst.frustumCulled = false;

    this.hideAllMeshInstances();
    this.handsGroup.add(
      this.jointSkinInst,
      this.jointInkInst,
      this.boneSkinInst,
      this.boneInkInst
    );

    this.rigs = {
      left: this.createHandRig('left', 0x7be0f5, skinMat, inkMat),
      right: this.createHandRig('right', 0xf2a950, skinMat, inkMat)
    };
    this.handsGroup.add(this.rigs.left.group, this.rigs.right.group);
    scene.add(this.handsGroup);
  }

  private createHandRig(
    side: 'left' | 'right',
    accentColor: number,
    skinMat: THREE.Material,
    inkMat: THREE.Material
  ): ArticulatedHandRig {
    const group = new THREE.Group();
    group.visible = false;

    const jointBuf = Array.from({ length: 25 }, () => new THREE.Vector3());
    const smoothedBuf = Array.from({ length: 25 }, () => new THREE.Vector3());
    const jointValid = new Uint8Array(25);

    const sleeveMat = new THREE.MeshLambertMaterial({
      color: 0x1d2b60,
      emissive: 0x090f24,
      emissiveIntensity: 0.36
    });
    const cuffMat = new THREE.MeshLambertMaterial({
      color: 0xf4f7fc,
      emissive: 0x202630,
      emissiveIntensity: 0.22
    });

    const addInk = (mesh: THREE.Mesh, pad = 1.08) => {
      const out = new THREE.Mesh(mesh.geometry, inkMat);
      out.scale.setScalar(pad);
      mesh.add(out);
      return mesh;
    };

    // Sculpted 3D Palm + White Cuff + Sorcerer Forearm Sleeve oriented to real hand basis
    // Local space: +Y = wrist->middle-finger, +X = across knuckles, +Z = palm-outward
    const palmAssembly = new THREE.Group();

    const palmMesh = addInk(new THREE.Mesh(new THREE.BoxGeometry(0.072, 0.082, 0.024), skinMat), 1.09);
    palmMesh.position.set(0, 0.044, 0);
    palmAssembly.add(palmMesh);

    // Thumb base muscle mound for organic palm silhouette
    const thenar = addInk(new THREE.Mesh(new THREE.SphereGeometry(0.022, 8, 8), skinMat), 1.08);
    thenar.scale.set(1.0, 1.35, 0.72);
    thenar.position.set(side === 'left' ? 0.025 : -0.025, 0.028, 0.004);
    palmAssembly.add(thenar);

    // Crisp white cuff right around the user's real wrist
    const cuff = addInk(new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.041, 0.036, 10), cuffMat), 1.08);
    cuff.position.set(0, -0.022, 0);
    palmAssembly.add(cuff);

    // Dark-navy Anime Sorcerer forearm sleeve trailing cleanly down the user's forearm
    const sleeve = addInk(new THREE.Mesh(new THREE.CylinderGeometry(0.039, 0.048, 0.28, 10), sleeveMat), 1.07);
    sleeve.position.set(0, -0.17, 0);
    palmAssembly.add(sleeve);

    group.add(palmAssembly);

    // Stylized Sorcerer Glove fallback when Quest Touch Plus controllers are held
    const controllerGlove = new THREE.Group();
    const ctrlPalm = addInk(new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.028, 0.086), skinMat), 1.08);
    ctrlPalm.position.set(0, 0, -0.01);
    const ctrlCuff = addInk(new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.04, 0.032, 10), cuffMat), 1.08);
    ctrlCuff.rotation.x = Math.PI / 2;
    ctrlCuff.position.set(0, -0.004, 0.045);
    const ctrlSleeve = addInk(new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.046, 0.24, 10), sleeveMat), 1.07);
    ctrlSleeve.rotation.x = Math.PI / 2;
    ctrlSleeve.position.set(0, -0.006, 0.175);
    controllerGlove.add(ctrlPalm, ctrlCuff, ctrlSleeve);
    controllerGlove.visible = false;
    group.add(controllerGlove);

    // Subtle laser aim sight (only visible when pointing, never when palm faces user!)
    const rayGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0, 0, -4.5)
    ]);
    const aimRay = new THREE.Line(
      rayGeo,
      new THREE.LineBasicMaterial({
        color: accentColor,
        transparent: true,
        opacity: 0.3
      })
    );
    aimRay.frustumCulled = false;
    group.add(aimRay);

    const pinchOrb = new THREE.Mesh(
      new THREE.SphereGeometry(0.02, 10, 10),
      new THREE.MeshBasicMaterial({
        color: 0x8ef5ff,
        transparent: true,
        opacity: 0
      })
    );
    group.add(pinchOrb);

    return {
      group,
      jointBuf,
      smoothedBuf,
      jointValid,
      hasSmoothedInit: false,
      palmAssembly,
      controllerGlove,
      aimRay,
      pinchOrb
    };
  }

  private hideAllMeshInstances(): void {
    this.hideHandMeshInstances('left');
    this.hideHandMeshInstances('right');
    this.jointSkinInst.instanceMatrix.needsUpdate = true;
    this.jointInkInst.instanceMatrix.needsUpdate = true;
    this.boneSkinInst.instanceMatrix.needsUpdate = true;
    this.boneInkInst.instanceMatrix.needsUpdate = true;
  }

  private hideHandMeshInstances(side: 'left' | 'right'): void {
    const jBase = side === 'left' ? 0 : 25;
    const bBase = side === 'left' ? 0 : 24;
    _q.identity();
    _vA.set(0, -100, 0);
    _m.compose(_vA, _q, _zeroScale);
    for (let j = 0; j < 25; j++) {
      this.jointSkinInst.setMatrixAt(jBase + j, _m);
      this.jointInkInst.setMatrixAt(jBase + j, _m);
    }
    for (let b = 0; b < 24; b++) {
      this.boneSkinInst.setMatrixAt(bBase + b, _m);
      this.boneInkInst.setMatrixAt(bBase + b, _m);
    }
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
      this.frameState.left.tracked = false;
      this.frameState.left.confidenceOk = false;
      this.frameState.right.tracked = false;
      this.frameState.right.confidenceOk = false;
      this.frameState.hasVisibleHand = false;
      this.rigs.left.group.visible = false;
      this.rigs.right.group.visible = false;
      this.jointSkinInst.visible = false;
      this.jointInkInst.visible = false;
      this.boneSkinInst.visible = false;
      this.boneInkInst.visible = false;
      return;
    }

    const session = frame.session;
    this.frameState.left.tracked = false;
    this.frameState.left.confidenceOk = false;
    this.frameState.left.isHandMesh = false;
    this.frameState.right.tracked = false;
    this.frameState.right.confidenceOk = false;
    this.frameState.right.isHandMesh = false;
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
    let anyHandMeshVisible = false;

    for (const source of session.inputSources) {
      if (source.handedness !== 'left' && source.handedness !== 'right') continue;
      const side = source.handedness;
      const snap = this.frameState[side];
      const rig = this.rigs[side];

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

      // Preferred path: Meta Quest 3 25-Joint Hand Tracking + Full Articulated 3D Hand Mesh!
      if (source.hand && typeof frame.getJointPose === 'function') {
        rig.jointValid.fill(0);
        let wristPose: XRJointPose | undefined;

        for (let j = 0; j < 25; j++) {
          const jointSpace = source.hand.get(JOINT_NAMES[j]);
          if (!jointSpace) continue;
          const pose = frame.getJointPose(jointSpace, refSpace);
          if (!pose) continue;
          const px = pose.transform.position.x;
          const py = pose.transform.position.y;
          const pz = pose.transform.position.z;
          if (!Number.isFinite(px) || !Number.isFinite(py) || !Number.isFinite(pz)) continue;
          rig.jointBuf[j].set(px, py, pz);
          rig.jointValid[j] = 1;
          if (j === 0) wristPose = pose;
        }

        const coreValid =
          rig.jointValid[0] &&
          rig.jointValid[4] &&
          rig.jointValid[9] &&
          rig.jointValid[14] &&
          rig.jointValid[19] &&
          rig.jointValid[24];

        // Anatomical sanity check: rejects Quest optical glitches / zeroed poses
        const wristToMid = coreValid ? rig.jointBuf[0].distanceTo(rig.jointBuf[14]) : 0;
        const wristToIdxMeta = coreValid && rig.jointValid[5] ? rig.jointBuf[0].distanceTo(rig.jointBuf[5]) : 0.05;
        const anatomicallyValid =
          coreValid &&
          wristToMid > 0.055 &&
          wristToMid < 0.34 &&
          wristToIdxMeta > 0.018 &&
          rig.jointBuf[0].distanceTo(_headPos) < 1.35;

        if (anatomicallyValid) {
          this.trackedFrames[side] = Math.min(60, this.trackedFrames[side] + 1);
          snap.tracked = true;
          snap.isHandMesh = true;
          snap.confidenceOk = this.trackedFrames[side] >= 3;

          // EMA Smoothing across all 25 joints for butter-smooth Quest 3 tracking!
          const smoothAlpha = rig.hasSmoothedInit ? Math.min(1, 0.48 + dt * 6) : 1.0;
          for (let j = 0; j < 25; j++) {
            if (rig.jointValid[j]) {
              if (!rig.hasSmoothedInit) {
                rig.smoothedBuf[j].copy(rig.jointBuf[j]);
              } else {
                rig.smoothedBuf[j].lerp(rig.jointBuf[j], smoothAlpha);
              }
            }
          }
          rig.hasSmoothedInit = true;

          snap.wristPos.copy(rig.smoothedBuf[0]);
          snap.thumbTip.copy(rig.smoothedBuf[4]);
          snap.indexTip.copy(rig.smoothedBuf[9]);
          snap.middleTip.copy(rig.smoothedBuf[14]);
          snap.ringTip.copy(rig.smoothedBuf[19]);

          if (rig.jointValid[10]) {
            _vA.copy(rig.smoothedBuf[10]).lerp(rig.smoothedBuf[0], 0.25);
          } else {
            _vA.copy(rig.smoothedBuf[0]);
          }
          if (dt > 0.0001 && this.prevPalmPos[side].lengthSq() > 0) {
            _vB.copy(_vA).sub(this.prevPalmPos[side]).divideScalar(dt);
            snap.velocity.lerp(_vB, 0.38);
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
          // Slight hysteresis on palm-facing-user so the wrist dock never flickers
          const palmDot = snap.palmNormal.dot(_toHead);
          snap.isPalmFacingUser = snap.isPalmFacingUser ? palmDot > 0.46 : palmDot > 0.58;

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
            _vC.set(0, 0, -1).applyQuaternion(_q).normalize();
            snap.aimDirection.lerp(_vC, 0.52).normalize();
          } else {
            snap.aimOrigin.copy(snap.indexTip);
            _vC.copy(snap.indexTip).sub(snap.wristPos).normalize();
            snap.aimDirection.lerp(_vC, 0.52).normalize();
          }

          const dIndex = snap.thumbTip.distanceTo(snap.indexTip);
          const dMiddle = snap.thumbTip.distanceTo(snap.middleTip);
          const dRing = snap.thumbTip.distanceTo(snap.ringTip);

          const prevMid = snap.middlePinching;
          snap.middlePinching = prevMid ? dMiddle < 0.044 : dMiddle < 0.032;

          const prevIdx = snap.indexPinching;
          snap.indexPinching = !snap.middlePinching && (prevIdx ? dIndex < 0.038 : dIndex < 0.025);

          const prevRing = snap.ringPinching;
          snap.ringPinching =
            !snap.middlePinching && !snap.indexPinching && (prevRing ? dRing < 0.038 : dRing < 0.027);

          const avgCurl =
            (snap.indexTip.distanceTo(snap.palmPos) +
              snap.middleTip.distanceTo(snap.palmPos) +
              snap.ringTip.distanceTo(snap.palmPos) +
              rig.smoothedBuf[24].distanceTo(snap.palmPos)) *
            0.25;
          const prevFist = snap.isFist;
          snap.isFist = !snap.middlePinching && (prevFist ? avgCurl < 0.078 : avgCurl < 0.066);

          if (snap.confidenceOk) {
            rig.group.visible = true;
            rig.palmAssembly.visible = true;
            rig.controllerGlove.visible = false;
            anyHandMeshVisible = true;
            this.updateArticulatedHandMesh(rig, snap, side);
          } else {
            rig.group.visible = false;
            this.hideHandMeshInstances(side);
          }
          continue;
        }
      }

      // Backup: Quest Touch Plus Controllers (show stylized Sorcerer glove mesh on controller!)
      const rayPose = frame.getPose(source.targetRaySpace, refSpace);
      if (rayPose && source.gamepad) {
        this.trackedFrames[side] = Math.min(60, this.trackedFrames[side] + 1);
        snap.tracked = true;
        snap.isHandMesh = false;
        snap.confidenceOk = this.trackedFrames[side] >= 2;

        this.hideHandMeshInstances(side);
        if (side === 'left') leftCtrlTracked = true;
        else rightCtrlTracked = true;

        const p = rayPose.transform.position;
        const o = rayPose.transform.orientation;
        _vA.set(p.x, p.y, p.z);
        if (dt > 0.0001 && this.prevPalmPos[side].lengthSq() > 0) {
          _vB.copy(_vA).sub(this.prevPalmPos[side]).divideScalar(dt);
          snap.velocity.lerp(_vB, 0.45);
        }
        this.prevPalmPos[side].copy(_vA);
        snap.palmPos.copy(_vA);
        snap.wristPos.copy(_vA);
        snap.aimOrigin.copy(_vA);
        _q.set(o.x, o.y, o.z, o.w);
        snap.aimDirection.set(0, 0, -1).applyQuaternion(_q).normalize();
        snap.palmNormal.set(0, 1, 0).applyQuaternion(_q).normalize();

        _toHead.copy(_headPos).sub(snap.palmPos).normalize();
        snap.isPalmFacingUser = snap.palmNormal.dot(_toHead) > 0.62;

        rig.group.visible = snap.confidenceOk;
        rig.palmAssembly.visible = false;
        rig.controllerGlove.visible = snap.confidenceOk;
        rig.controllerGlove.position.copy(_vA);
        rig.controllerGlove.quaternion.copy(_q);
        rig.aimRay.visible = false;
        (rig.pinchOrb.material as THREE.MeshBasicMaterial).opacity = 0;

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

    // Strict Visibility Enforcement: instantly hide untracked hand meshes & clear confidence!
    (['left', 'right'] as const).forEach((side) => {
      if (!this.frameState[side].tracked) {
        this.trackedFrames[side] = 0;
        this.rigs[side].hasSmoothedInit = false;
        this.rigs[side].group.visible = false;
        this.rigs[side].palmAssembly.visible = false;
        this.rigs[side].controllerGlove.visible = false;
        this.frameState[side].isPalmFacingUser = false;
        this.frameState[side].indexPinching = false;
        this.frameState[side].middlePinching = false;
        this.frameState[side].ringPinching = false;
        this.frameState[side].isFist = false;
        this.hideHandMeshInstances(side);
      }
    });

    this.jointSkinInst.visible = anyHandMeshVisible;
    this.jointInkInst.visible = anyHandMeshVisible;
    this.boneSkinInst.visible = anyHandMeshVisible;
    this.boneInkInst.visible = anyHandMeshVisible;

    if (anyHandMeshVisible) {
      this.jointSkinInst.instanceMatrix.needsUpdate = true;
      this.jointInkInst.instanceMatrix.needsUpdate = true;
      this.boneSkinInst.instanceMatrix.needsUpdate = true;
      this.boneInkInst.instanceMatrix.needsUpdate = true;
    }

    const L = this.frameState.left;
    const R = this.frameState.right;
    this.frameState.hasVisibleHand = (L.tracked && L.confidenceOk) || (R.tracked && R.confidenceOk);

    // Gate all gestures strictly on confidenceOk so no phantom actions fire when hands aren't shown!
    const leftOk = L.tracked && L.confidenceOk;
    const rightOk = R.tracked && R.confidenceOk;

    // 1. SIGNATURE GESTURE: Two-Hand Middle-Finger Pinch -> Straight "/ah/" Wind Cleave
    const controllerBothWind = leftCtrlTracked && rightCtrlTracked && L.middlePinching && R.middlePinching;
    const bothMiddlePinch = (leftOk && rightOk && L.middlePinching && R.middlePinching) || controllerBothWind;
    this.frameState.twoHandMiddlePinch = bothMiddlePinch;

    if (leftOk && rightOk) {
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
    if (leftOk && rightOk && !bothMiddlePinch && !L.isFist && !R.isFist) {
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

    // 3. Index Pinch -> Kinetic Pinch Blast Shot
    if (rightOk && R.indexPinching && !this.prevPinchState.rightIndex) {
      this.pulseHaptics('right', 0.65, 55);
      events.onIndexShoot(R.aimOrigin.clone(), R.aimDirection.clone(), 'right');
    }
    if (leftOk && L.indexPinching && !this.prevPinchState.leftIndex && !L.isPalmFacingUser) {
      this.pulseHaptics('left', 0.65, 55);
      events.onIndexShoot(L.aimOrigin.clone(), L.aimDirection.clone(), 'left');
    }
    this.prevPinchState.rightIndex = rightOk && R.indexPinching;
    this.prevPinchState.leftIndex = leftOk && L.indexPinching;

    // 4. Ring-Finger Pinch -> Spatial Portal
    if (rightOk && R.ringPinching && !this.prevPinchState.rightRing) {
      this.pulseHaptics('right', 0.75, 95);
      events.onPortalPinch(R.aimOrigin.clone(), R.aimDirection.clone(), 'right');
    }
    if (leftOk && L.ringPinching && !this.prevPinchState.leftRing) {
      this.pulseHaptics('left', 0.75, 95);
      events.onPortalPinch(L.aimOrigin.clone(), L.aimDirection.clone(), 'left');
    }
    this.prevPinchState.rightRing = rightOk && R.ringPinching;
    this.prevPinchState.leftRing = leftOk && L.ringPinching;

    // 5. Fist Grab -> Rip / Force-Grab & Hurl Debris (or Charge Quake Fist!)
    (['left', 'right'] as const).forEach((side) => {
      const hand = this.frameState[side];
      const ok = hand.tracked && hand.confidenceOk;
      const key = side === 'left' ? 'leftFist' : 'rightFist';
      const wasFist = this.prevPinchState[key];

      if (ok && hand.isFist && !wasFist) {
        this.pulseHaptics(side, 0.5, 45);
        events.onGrabStart(hand.palmPos.clone(), hand.aimDirection.clone(), side);
      } else if (ok && hand.isFist && wasFist) {
        events.onGrabMove(hand.palmPos.clone(), hand.velocity.clone(), side);
      } else if (wasFist && (!ok || !hand.isFist)) {
        events.onGrabRelease(hand.palmPos.clone(), hand.velocity.clone(), side);
      }
      this.prevPinchState[key] = ok && hand.isFist;
    });
  }

  /**
   * Updates all 25 knuckles, 24 tapered 3D phalanges + manga ink outlines, and
   * the sculpted 3D Palm + Cuff + Sorcerer Sleeve directly onto the tracked hand!
   */
  private updateArticulatedHandMesh(
    rig: ArticulatedHandRig,
    snap: HandSnapshot,
    side: 'left' | 'right'
  ): void {
    const jBase = side === 'left' ? 0 : 25;
    const bBase = side === 'left' ? 0 : 24;

    // 1. Update 25 sculpted knuckle/tip spheres + ink outlines
    _q.identity();
    for (let j = 0; j < 25; j++) {
      if (rig.jointValid[j]) {
        const r = JOINT_RADII[j];
        _scaleVec.set(r, r, r);
        _m.compose(rig.smoothedBuf[j], _q, _scaleVec);
        this.jointSkinInst.setMatrixAt(jBase + j, _m);

        _scaleVec.set(r * 1.18, r * 1.18, r * 1.18);
        _m.compose(rig.smoothedBuf[j], _q, _scaleVec);
        this.jointInkInst.setMatrixAt(jBase + j, _m);
      } else {
        _m.compose(_vA.set(0, -100, 0), _q, _zeroScale);
        this.jointSkinInst.setMatrixAt(jBase + j, _m);
        this.jointInkInst.setMatrixAt(jBase + j, _m);
      }
    }

    // 2. Update 24 tapered 3D finger phalanges + ink outlines connecting every joint pair
    for (let b = 0; b < BONE_SEGMENTS.length; b++) {
      const [aIdx, bIdx, rad] = BONE_SEGMENTS[b];
      if (rig.jointValid[aIdx] && rig.jointValid[bIdx]) {
        const pa = rig.smoothedBuf[aIdx];
        const pb = rig.smoothedBuf[bIdx];
        _vDir.copy(pb).sub(pa);
        const len = _vDir.length();
        if (len > 0.004) {
          _vMid.copy(pa).add(pb).multiplyScalar(0.5);
          _vDir.divideScalar(len);
          _q.setFromUnitVectors(_upY, _vDir);

          _scaleVec.set(rad, len * 1.04, rad);
          _m.compose(_vMid, _q, _scaleVec);
          this.boneSkinInst.setMatrixAt(bBase + b, _m);

          _scaleVec.set(rad * 1.18, len * 1.05, rad * 1.18);
          _m.compose(_vMid, _q, _scaleVec);
          this.boneInkInst.setMatrixAt(bBase + b, _m);
          continue;
        }
      }
      _m.compose(_vA.set(0, -100, 0), _q.identity(), _zeroScale);
      this.boneSkinInst.setMatrixAt(bBase + b, _m);
      this.boneInkInst.setMatrixAt(bBase + b, _m);
    }

    // 3. Orient sculpted 3D Palm + White Cuff + Sorcerer Sleeve directly from real joints!
    const wrist = rig.smoothedBuf[0];
    const idxKnuckle = rig.jointValid[6] ? rig.smoothedBuf[6] : rig.smoothedBuf[5];
    const midKnuckle = rig.jointValid[11] ? rig.smoothedBuf[11] : rig.smoothedBuf[10];
    const pnkKnuckle = rig.jointValid[21] ? rig.smoothedBuf[21] : rig.smoothedBuf[20];

    _basisY.copy(midKnuckle).sub(wrist);
    if (_basisY.lengthSq() > 0.0002) {
      _basisY.normalize();
      if (side === 'left') {
        _basisX.copy(idxKnuckle).sub(pnkKnuckle);
      } else {
        _basisX.copy(pnkKnuckle).sub(idxKnuckle);
      }
      if (_basisX.lengthSq() < 0.0001) _basisX.set(1, 0, 0);
      _basisX.normalize();
      _basisZ.crossVectors(_basisX, _basisY).normalize();
      _basisX.crossVectors(_basisY, _basisZ).normalize();

      _basisMat.makeBasis(_basisX, _basisY, _basisZ);
      rig.palmAssembly.position.copy(wrist);
      rig.palmAssembly.quaternion.setFromRotationMatrix(_basisMat);
    }

    // 4. Aim ray & active pinch energy glow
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
      rig.pinchOrb.scale.setScalar(1.3);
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
