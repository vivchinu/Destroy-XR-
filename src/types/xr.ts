import type * as THREE from 'three';

/**
 * Semantic room surface categories mapped from Meta Quest 3 WebXR Plane/Mesh
 * Detection labels (`immersive-web/semantic-labels`) and fallback room meshes.
 */
export type SemanticSurfaceType =
  | 'window'
  | 'wall'
  | 'ceiling'
  | 'floor'
  | 'door'
  | 'desk'
  | 'couch'
  | 'furniture'
  | 'other';

/**
 * Active destruction / interaction mode selectable via hand gestures,
 * voice commands, 3D wrist dock, or desktop simulator controls.
 */
export type PowerMode =
  | 'wind-slash'
  | 'quake'
  | 'shoot'
  | 'grab'
  | 'portal'
  | 'black-hole';

export type WorldArena = 'anime-island' | 'room-ar';

/**
 * High-level lifecycle of the Destroy XR experience.
 */
export type ExperiencePhase =
  | 'landing'
  | 'scanning'
  | 'active'
  | 'black-hole-scan'
  | 'black-hole-collapse'
  | 'cosmic-finale';

/**
 * Interactive destructible surface representing either a live Meta Quest 3
 * XRPlane / XRMesh or a procedural fallback room architectural panel.
 */
export interface RoomSurface {
  id: string;
  semanticType: SemanticSurfaceType;
  label: string;
  mesh: THREE.Mesh;
  /** Outward surface normal in world space pointing into the room. */
  normal: THREE.Vector3;
  /** Approximate width and height in meters. */
  width: number;
  height: number;
  /** Accumulated structural damage from 0 (intact) to 1 (shattered/collapsed). */
  damage: number;
  /** Whether the surface originated from live WebXR plane/mesh detection. */
  isRealXR: boolean;
  /** Optional associated WebXR plane/mesh handle for pose updates. */
  xrHandle?: unknown;
  /** Number of breaches, cracks, or slashes already applied to this surface. */
  hitCount: number;
}

/**
 * Tracked spatial anchor metadata linking a Three.js Object3D to a real-world
 * WebXR XRAnchor (and optional Meta Quest persistent anchor handle).
 */
export interface SpatialAnchorRecord {
  id: string;
  kind: 'room-origin' | 'breach' | 'portal' | 'window-crack' | 'slash-scar' | 'black-hole';
  object: THREE.Object3D;
  xrAnchor: XRAnchor | null;
  persistentHandle: string | null;
  createdAt: number;
}

/**
 * Per-hand gesture snapshot derived from WebXR 25-joint XRHand tracking or
 * fallback controller/simulator input.
 */
export interface HandSnapshot {
  handedness: 'left' | 'right';
  tracked: boolean;
  /** True only once the hand has passed anatomical sanity checks for >= 3 frames. */
  confidenceOk: boolean;
  /** True when full 25-joint XRHand mesh is active (false for controller fallback). */
  isHandMesh: boolean;
  wristPos: THREE.Vector3;
  palmPos: THREE.Vector3;
  palmNormal: THREE.Vector3;
  indexTip: THREE.Vector3;
  thumbTip: THREE.Vector3;
  middleTip: THREE.Vector3;
  ringTip: THREE.Vector3;
  aimOrigin: THREE.Vector3;
  aimDirection: THREE.Vector3;
  velocity: THREE.Vector3;
  indexPinching: boolean;
  middlePinching: boolean;
  ringPinching: boolean;
  isFist: boolean;
  isPalmFacingUser: boolean;
}

/**
 * Combined two-hand gesture frame passed to effect systems each tick.
 */
export interface GestureFrame {
  left: HandSnapshot;
  right: HandSnapshot;
  /** True iff at least one hand is actively visible & confidently tracked. */
  hasVisibleHand: boolean;
  /** True when BOTH hands are holding a thumb + middle-finger pinch simultaneously. */
  twoHandMiddlePinch: boolean;
  /** True when both open palms face each other close together to conjure the singularity. */
  twoHandBlackHolePose: boolean;
  /** Midpoint between both hands in world space. */
  twoHandMidpoint: THREE.Vector3;
  /** Vector from left hand to right hand in world space (controls wind-slash blade roll). */
  twoHandSpan: THREE.Vector3;
  /** Combined swing velocity of both hands during wind-slash release. */
  twoHandSwingSpeed: number;
}

/**
 * WebXR capability diagnostic snapshot shown during onboarding.
 */
export interface XRCapabilities {
  hasNavigatorXR: boolean;
  supportsImmersiveAR: boolean;
  supportsImmersiveVR: boolean;
  isQuestBrowser: boolean;
  isSecureContext: boolean;
  hasSpeechRecognition: boolean;
  hasCameraAPI: boolean;
}

/**
 * Onboarding checklist milestones tracked inside the 3D session so the user
 * immediately experiences every core mechanic.
 */
export interface OnboardingProgress {
  roomLocked: boolean;
  surfaceDamaged: boolean;
  portalOpened: boolean;
  windSlashed: boolean;
  blackHoleTriggered: boolean;
}

/**
 * Augmented WebXR browser types for Meta Quest 3 Plane Detection, Mesh Detection,
 * Anchors (including Meta's persistent anchor extensions), and initiateRoomCapture.
 */
export interface QuestXRPlane {
  readonly planeSpace: XRSpace;
  readonly polygon: ReadonlyArray<DOMPointReadOnly>;
  readonly orientation: 'horizontal' | 'vertical' | null;
  readonly lastChangedTime: number;
  readonly semanticLabel?: string | null;
}

export interface QuestXRMesh {
  readonly meshSpace: XRSpace;
  readonly vertices: Float32Array;
  readonly indices: Uint32Array;
  readonly lastChangedTime: number;
  readonly semanticLabel?: string | null;
}

export type QuestXRAnchor = XRAnchor & {
  requestPersistentHandle?: () => Promise<string>;
};

export type QuestXRSession = XRSession & {
  initiateRoomCapture?: () => Promise<void>;
  restorePersistentAnchor?: (uuid: string) => Promise<QuestXRAnchor>;
  deletePersistentAnchor?: (uuid: string) => Promise<void>;
  persistentAnchors?: string[];
};

export type QuestXRFrame = XRFrame & {
  readonly detectedPlanes?: Set<QuestXRPlane>;
  readonly detectedMeshes?: Set<QuestXRMesh>;
  createAnchor?: (pose: XRRigidTransform, space: XRSpace) => Promise<QuestXRAnchor>;
};
