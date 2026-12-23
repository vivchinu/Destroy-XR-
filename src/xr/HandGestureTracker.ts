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

const BONE_PAIRS: Array<[XRHandJoint, XRHandJoint]> = [
  ['wrist', 'thumb-metacarpal'], ['thumb-metacarpal', 'thumb-phalanx-proximal'], ['thumb-phalanx-proximal', 'thumb-phalanx-distal'], ['thumb-phalanx-distal', 'thumb-tip'],
  ['wrist', 'index-finger-metacarpal'], ['index-finger-metacarpal', 'index-finger-phalanx-proximal'], ['index-finger-phalanx-proximal', 'index-finger-phalanx-intermediate'], ['index-finger-phalanx-intermediate', 'index-finger-phalanx-distal'], ['index-finger-phalanx-distal', 'index-finger-tip'],
  ['wrist', 'middle-finger-metacarpal'], ['middle-finger-metacarpal', 'middle-finger-phalanx-proximal'], ['middle-finger-phalanx-proximal', 'middle-finger-phalanx-intermediate'], ['middle-finger-phalanx-intermediate', 'middle-finger-phalanx-distal'], ['middle-finger-phalanx-distal', 'middle-finger-tip'],
  ['wrist', 'ring-finger-metacarpal'], ['ring-finger-metacarpal', 'ring-finger-phalanx-proximal'], ['ring-finger-phalanx-proximal', 'ring-finger-phalanx-intermediate'], ['ring-finger-phalanx-intermediate', 'ring-finger-phalanx-distal'], ['ring-finger-phalanx-distal', 'ring-finger-tip'],
  ['wrist', 'pinky-finger-metacarpal'], ['pinky-finger-metacarpal', 'pinky-finger-phalanx-proximal'], ['pinky-finger-phalanx-proximal', 'pinky-finger-phalanx-intermediate'], ['pinky-finger-phalanx-intermediate', 'pinky-finger-phalanx-distal'], ['pinky-finger-phalanx-distal', 'pinky-finger-tip']
];

export interface HandGestureEvents {
  onIndexShoot: (origin: THREE.Vector3, direction: THREE.Vector3, handedness: 'left' | 'right') => void;
  onPortalPinch: (origin: THREE.Vector3, direction: THREE.Vector3, handedness: 'left' | 'right') => void;
  onGrabStart: (handPos: THREE.Vector3, direction: THREE.Vector3, handedness: 'left' | 'right') => void;
  onGrabMove: (handPos: THREE.Vector3, velocity: THREE.Vector3, handedness: 'left' | 'right') => void;
  onGrabRelease: (handPos: THREE.Vector3, velocity: THREE.Vector3, handedness: 'left' | 'right') => void;
  onWindChargeUpdate: (active: boolean, charge: number, midpoint: THREE.Vector3, span: THREE.Vector3) => void;
  onWindSlashRelease: (origin: THREE.Vector3, direction: THREE.Vector3, bladeAxis: THREE.Vector3, power: number) => void;
  onBlackHoleCharge: (progress: number, center: THREE.Vector3) => void;
  onBlackHoleTrigger: (center: THREE.Vector3) => void;
}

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

interface VisualHandRig {
  group: THREE.Group;
  jointMeshes: Map<XRHandJoint, THREE.Mesh>;
  boneLines: THREE.LineSegments;
  bonePositions: Float32Array;
  aimRay: THREE.Line;
  pinchOrb: THREE.Mesh;
}

/**
 * Tracks both Meta Quest 3 WebXR 25-joint `XRHand` skeletons (with Quest Touch Plus
 * controller fallback), renders translucent energy hand rigs, and classifies:
 * - Index Pinch -> Shoot kinetic blast
 * - Fist Grab -> Rip, hold & hurl room debris
 * - Ring Pinch -> Open Spatial Portal
 * - Two-Hand Middle-Finger Pinch + Swipe/Release -> Signature "/ah/" Wind Cleave Slash
 * - Two-Hand Facing Open Palms Hold -> Black Hole Singularity
 * - Left Palm Facing Viewer -> 3D Wrist Command Menu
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

  private rigs: Record<'left' | 'right', VisualHandRig>;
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
    leftTrigger: false,
    rightTrigger: false,
    leftSqueeze: false,
    rightSqueeze: false,
    buttonA: false,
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
    this.rigs = {
      left: this.createHandRig(0x7be0f5),
      right: this.createHandRig(0xf2a950)
    };
    this.handsGroup.add(this.rigs.left.group, this.rigs.right.group);
    scene.add(this.handsGroup);
  }

  private createHandRig(accentColor: number): VisualHandRig {
    const group = new THREE.Group();
    group.visible = false;

    const jointMeshes = new Map<XRHandJoint, THREE.Mesh>();
    const jointGeo = new THREE.SphereGeometry(0.0085, 8, 8);
    const tipGeo = new THREE.SphereGeometry(0.011, 10, 10);

    for (const name of JOINT_NAMES) {
      const isTip = name.endsWith('-tip');
      const isMiddleOrThumb = name === 'middle-finger-tip' || name === 'thumb-tip';
      const mat = new THREE.MeshBasicMaterial({
        color: isMiddleOrThumb ? 0x9cf7ff : accentColor,
        transparent: true,
        opacity: isTip ? 0.92 : 0.62
      });
      const mesh = new THREE.Mesh(isTip ? tipGeo : jointGeo, mat);
      group.add(mesh);
      jointMeshes.set(name, mesh);
    }

    const bonePositions = new Float32Array(BONE_PAIRS.length * 2 * 3);
    const boneGeo = new THREE.BufferGeometry();
    boneGeo.setAttribute('position', new THREE.BufferAttribute(bonePositions, 3));
    const boneLines = new THREE.LineSegments(
      boneGeo,
      new THREE.LineBasicMaterial({
        color: accentColor,
        transparent: true,
        opacity: 0.45
      })
    );
    group.add(boneLines);

    // Subtle targeting laser beam
    const rayGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0, 0, -4.5)
    ]);
    const aimRay = new THREE.Line(
      rayGeo,
      new THREE.LineBasicMaterial({
        color: accentColor,
        transparent: true,
        opacity: 0.35
      })
    );
    group.add(aimRay);

    // Glowing pinch resonance orb between thumb & active finger
    const pinchOrb = new THREE.Mesh(
      new THREE.SphereGeometry(0.022, 12, 12),
      new THREE.MeshBasicMaterial({
        color: 0x8ef5ff,
        transparent: true,
        opacity: 0
      })
    );
    group.add(pinchOrb);

    return { group, jointMeshes, boneLines, bonePositions, aimRay, pinchOrb };
  }

  public resetBlackHoleLock(): void {
    this.blackHoleHoldTime = 0;
    this.blackHoleTriggeredLock = false;
  }

  /**
   * Reads live XRFrame hand skeletons or controller inputs and fires gesture events.
   */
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
      return;
    }

    const session = frame.session;
    this.frameState.left.tracked = false;
    this.frameState.right.tracked = false;

    const headPos = new THREE.Vector3();
    const headForward = new THREE.Vector3(0, 0, -1);
    camera.getWorldPosition(headPos);
    headForward.applyQuaternion(camera.quaternion).normalize();

    let controllerBothWind = false;
    let leftCtrlTracked = false;
    let rightCtrlTracked = false;

    for (const source of session.inputSources) {
      if (source.handedness !== 'left' && source.handedness !== 'right') continue;
      const side = source.handedness;
      const snap = this.frameState[side];
      const rig = this.rigs[side];

      // Preferred path: Meta Quest 3 25-Joint Hand Tracking
      if (source.hand && typeof frame.getJointPose === 'function') {
        const jointMap = new Map<XRHandJoint, THREE.Vector3>();
        let wristPose: XRJointPose | undefined;

        for (const jointName of JOINT_NAMES) {
          const jointSpace = source.hand.get(jointName);
          if (!jointSpace) continue;
          const pose = frame.getJointPose(jointSpace, refSpace);
          if (!pose) continue;
          const v = new THREE.Vector3(
            pose.transform.position.x,
            pose.transform.position.y,
            pose.transform.position.z
          );
          jointMap.set(jointName, v);
          if (jointName === 'wrist') wristPose = pose;
        }

        const wrist = jointMap.get('wrist');
        const thumbTip = jointMap.get('thumb-tip');
        const indexTip = jointMap.get('index-finger-tip');
        const middleTip = jointMap.get('middle-finger-tip');
        const ringTip = jointMap.get('ring-finger-tip');
        const pinkyTip = jointMap.get('pinky-finger-tip');
        const middleMeta = jointMap.get('middle-finger-metacarpal');

        if (wrist && thumbTip && indexTip && middleTip && ringTip && pinkyTip) {
          snap.tracked = true;
          rig.group.visible = true;

          snap.wristPos.copy(wrist);
          snap.thumbTip.copy(thumbTip);
          snap.indexTip.copy(indexTip);
          snap.middleTip.copy(middleTip);
          snap.ringTip.copy(ringTip);

          const newPalm = middleMeta ? middleMeta.clone().lerp(wrist, 0.25) : wrist.clone();
          if (dt > 0.0001 && this.prevPalmPos[side].lengthSq() > 0) {
            snap.velocity.copy(newPalm).sub(this.prevPalmPos[side]).divideScalar(dt);
          }
          this.prevPalmPos[side].copy(newPalm);
          snap.palmPos.copy(newPalm);

          // Palm normal from wrist orientation
          if (wristPose) {
            const q = new THREE.Quaternion(
              wristPose.transform.orientation.x,
              wristPose.transform.orientation.y,
              wristPose.transform.orientation.z,
              wristPose.transform.orientation.w
            );
            snap.palmNormal.set(0, -1, 0).applyQuaternion(q).normalize();
          }

          // Check if palm faces user (for Left-Hand Diegetic Wrist Menu)
          const toHead = headPos.clone().sub(snap.palmPos).normalize();
          snap.isPalmFacingUser = snap.palmNormal.dot(toHead) > 0.58;

          // Target ray from WebXR targetRaySpace or index-pointing fallback
          const rayPose = frame.getPose(source.targetRaySpace, refSpace);
          if (rayPose) {
            snap.aimOrigin.set(
              rayPose.transform.position.x,
              rayPose.transform.position.y,
              rayPose.transform.position.z
            );
            const rq = new THREE.Quaternion(
              rayPose.transform.orientation.x,
              rayPose.transform.orientation.y,
              rayPose.transform.orientation.z,
              rayPose.transform.orientation.w
            );
            snap.aimDirection.set(0, 0, -1).applyQuaternion(rq).normalize();
          } else {
            snap.aimOrigin.copy(indexTip);
            snap.aimDirection.copy(indexTip).sub(wrist).normalize();
          }

          // Pinch distances with clean hysteresis
          const dIndex = thumbTip.distanceTo(indexTip);
          const dMiddle = thumbTip.distanceTo(middleTip);
          const dRing = thumbTip.distanceTo(ringTip);

          const prevMid = snap.middlePinching;
          snap.middlePinching = prevMid ? dMiddle < 0.044 : dMiddle < 0.032;

          // Only fire index/ring pinch if NOT doing middle-finger pinch
          const prevIdx = snap.indexPinching;
          snap.indexPinching = !snap.middlePinching && (prevIdx ? dIndex < 0.038 : dIndex < 0.025);

          const prevRing = snap.ringPinching;
          snap.ringPinching = !snap.middlePinching && !snap.indexPinching && (prevRing ? dRing < 0.038 : dRing < 0.027);

          // Fist detection: all 4 fingertips curled close to palm
          const avgCurl =
            (indexTip.distanceTo(snap.palmPos) +
              middleTip.distanceTo(snap.palmPos) +
              ringTip.distanceTo(snap.palmPos) +
              pinkyTip.distanceTo(snap.palmPos)) *
            0.25;
          snap.isFist = !snap.middlePinching && avgCurl < 0.068;

          // Update visual hand skeleton rig
          this.updateHandRigVisuals(rig, jointMap, snap);
          continue;
        }
      }

      // Backup path: Quest Touch Plus Controllers
      const rayPose = frame.getPose(source.targetRaySpace, refSpace);
      if (rayPose && source.gamepad) {
        snap.tracked = true;
        rig.group.visible = false;
        if (side === 'left') leftCtrlTracked = true;
        else rightCtrlTracked = true;

        const p = rayPose.transform.position;
        const q = rayPose.transform.orientation;
        const newPos = new THREE.Vector3(p.x, p.y, p.z);
        if (dt > 0.0001 && this.prevPalmPos[side].lengthSq() > 0) {
          snap.velocity.copy(newPos).sub(this.prevPalmPos[side]).divideScalar(dt);
        }
        this.prevPalmPos[side].copy(newPos);
        snap.palmPos.copy(newPos);
        snap.wristPos.copy(newPos);
        snap.aimOrigin.copy(newPos);
        const quat = new THREE.Quaternion(q.x, q.y, q.z, q.w);
        snap.aimDirection.set(0, 0, -1).applyQuaternion(quat).normalize();
        snap.palmNormal.set(0, 1, 0).applyQuaternion(quat).normalize();

        const trigger = source.gamepad.buttons[0]?.pressed ?? false;
        const squeeze = source.gamepad.buttons[1]?.pressed ?? false;
        const btnPrimary = source.gamepad.buttons[4]?.pressed ?? false;
        const btnSecondary = source.gamepad.buttons[5]?.pressed ?? false;

        snap.indexPinching = trigger && !squeeze;
        snap.isFist = squeeze && !trigger;
        snap.middlePinching = trigger && squeeze;
        snap.ringPinching = btnPrimary;

        if (side === 'left' && btnSecondary && !this.prevPinchState.buttonB) {
          events.onBlackHoleTrigger(headPos.clone().addScaledVector(headForward, 1.7));
        }
        if (side === 'left') this.prevPinchState.buttonB = btnSecondary;
      }
    }

    if (!this.frameState.left.tracked) this.rigs.left.group.visible = false;
    if (!this.frameState.right.tracked) this.rigs.right.group.visible = false;

    const L = this.frameState.left;
    const R = this.frameState.right;

    // --- 1. SIGNATURE GESTURE: Two-Hand Middle-Finger Pinch -> "/ah/" Wind Cleave Slash ---
    controllerBothWind = leftCtrlTracked && rightCtrlTracked && L.middlePinching && R.middlePinching;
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
        .add(headForward)
        .normalize();
      if (this.frameState.twoHandSpan.lengthSq() > 0.002) {
        this.lastWindAxis.copy(this.frameState.twoHandSpan).normalize();
      } else {
        this.lastWindAxis.set(1, 0, 0).applyQuaternion(camera.quaternion);
      }

      const chargeRatio = Math.min(1, this.windChargeTime / 0.75);
      events.onWindChargeUpdate(true, chargeRatio, this.lastWindOrigin, this.frameState.twoHandSpan);

      // Immediate dynamic slash release if user snaps/swipes hands fast while holding!
      if (this.windChargeTime > 0.22 && this.frameState.twoHandSwingSpeed > 1.35) {
        events.onWindChargeUpdate(false, 0, this.lastWindOrigin, this.frameState.twoHandSpan);
        events.onWindSlashRelease(
          this.lastWindOrigin.clone(),
          this.lastWindDir.clone(),
          this.lastWindAxis.clone(),
          Math.max(0.7, chargeRatio)
        );
        this.windChargeTime = 0;
        this.windWasCharging = false;
        this.windCooldown = 0.65;
      }
    } else if (this.windWasCharging) {
      const chargeRatio = Math.min(1, this.windChargeTime / 0.65);
      events.onWindChargeUpdate(false, 0, this.lastWindOrigin, this.frameState.twoHandSpan);
      if (this.windChargeTime >= 0.16) {
        events.onWindSlashRelease(
          this.lastWindOrigin.clone(),
          this.lastWindDir.clone(),
          this.lastWindAxis.clone(),
          Math.max(0.6, chargeRatio)
        );
        this.windCooldown = 0.55;
      }
      this.windChargeTime = 0;
      this.windWasCharging = false;
    }

    // --- 2. Two-Hand Black Hole Conjure (both open palms facing each other closely) ---
    if (L.tracked && R.tracked && !bothMiddlePinch && !L.isFist && !R.isFist) {
      const handDist = L.palmPos.distanceTo(R.palmPos);
      const palmsFacing = L.palmNormal.dot(R.palmNormal) < -0.55;
      const inPose = handDist > 0.08 && handDist < 0.34 && palmsFacing && !L.indexPinching && !R.indexPinching;
      this.frameState.twoHandBlackHolePose = inPose;

      if (inPose && !this.blackHoleTriggeredLock) {
        this.blackHoleHoldTime += dt;
        const progress = Math.min(1, this.blackHoleHoldTime / 1.45);
        events.onBlackHoleCharge(progress, this.frameState.twoHandMidpoint.clone());
        if (progress >= 1) {
          this.blackHoleTriggeredLock = true;
          events.onBlackHoleTrigger(
            this.frameState.twoHandMidpoint.clone().addScaledVector(headForward, 0.85)
          );
        }
      } else {
        if (this.blackHoleHoldTime > 0) {
          this.blackHoleHoldTime = Math.max(0, this.blackHoleHoldTime - dt * 2.5);
          events.onBlackHoleCharge(this.blackHoleHoldTime / 1.45, this.frameState.twoHandMidpoint.clone());
        }
      }
    } else {
      this.frameState.twoHandBlackHolePose = false;
    }

    // Skip single-hand fires while charging two-hand wind slash
    if (bothMiddlePinch) return;

    // --- 3. Single-Hand Index Pinch -> Shoot Kinetic Blast ---
    if (R.tracked && R.indexPinching && !this.prevPinchState.rightIndex) {
      events.onIndexShoot(R.aimOrigin.clone(), R.aimDirection.clone(), 'right');
    }
    if (L.tracked && L.indexPinching && !this.prevPinchState.leftIndex && !L.isPalmFacingUser) {
      events.onIndexShoot(L.aimOrigin.clone(), L.aimDirection.clone(), 'left');
    }
    this.prevPinchState.rightIndex = R.tracked && R.indexPinching;
    this.prevPinchState.leftIndex = L.tracked && L.indexPinching;

    // --- 4. Ring-Finger Pinch -> Spatial Portal ---
    if (R.tracked && R.ringPinching && !this.prevPinchState.rightRing) {
      events.onPortalPinch(R.aimOrigin.clone(), R.aimDirection.clone(), 'right');
    }
    if (L.tracked && L.ringPinching && !this.prevPinchState.leftRing) {
      events.onPortalPinch(L.aimOrigin.clone(), L.aimDirection.clone(), 'left');
    }
    this.prevPinchState.rightRing = R.tracked && R.ringPinching;
    this.prevPinchState.leftRing = L.tracked && L.ringPinching;

    // --- 5. Fist Grab -> Rip / Wreck / Hurl Debris ---
    (['left', 'right'] as const).forEach((side) => {
      const hand = this.frameState[side];
      const key = side === 'left' ? 'leftFist' : 'rightFist';
      const wasFist = this.prevPinchState[key];

      if (hand.tracked && hand.isFist && !wasFist) {
        events.onGrabStart(hand.palmPos.clone(), hand.aimDirection.clone(), side);
      } else if (hand.tracked && hand.isFist && wasFist) {
        events.onGrabMove(hand.palmPos.clone(), hand.velocity.clone(), side);
      } else if (wasFist && (!hand.tracked || !hand.isFist)) {
        events.onGrabRelease(hand.palmPos.clone(), hand.velocity.clone(), side);
      }
      this.prevPinchState[key] = hand.tracked && hand.isFist;
    });
  }

  private updateHandRigVisuals(
    rig: VisualHandRig,
    jointMap: Map<XRHandJoint, THREE.Vector3>,
    snap: HandSnapshot
  ): void {
    for (const [name, pos] of jointMap) {
      const m = rig.jointMeshes.get(name);
      if (m) m.position.copy(pos);
    }

    let idx = 0;
    for (const [a, b] of BONE_PAIRS) {
      const pa = jointMap.get(a);
      const pb = jointMap.get(b);
      if (pa && pb) {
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
    const posAttr = rig.boneLines.geometry.attributes.position as THREE.BufferAttribute;
    posAttr.needsUpdate = true;

    // Update targeting ray
    const rayPos = rig.aimRay.geometry.attributes.position as THREE.BufferAttribute;
    const end = snap.aimOrigin.clone().addScaledVector(snap.aimDirection, 4.5);
    rayPos.setXYZ(0, snap.aimOrigin.x, snap.aimOrigin.y, snap.aimOrigin.z);
    rayPos.setXYZ(1, end.x, end.y, end.z);
    rayPos.needsUpdate = true;
    rig.aimRay.visible = !snap.isPalmFacingUser;

    // Pinch feedback orb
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
