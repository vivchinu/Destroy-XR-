import * as THREE from 'three';
import type {
  QuestXRAnchor,
  QuestXRFrame,
  QuestXRSession,
  SpatialAnchorRecord
} from '../types/xr';

interface StoredPersistentAnchor {
  handle: string;
  kind: SpatialAnchorRecord['kind'];
  savedAt: number;
}

interface AnchorPulsePin {
  mesh: THREE.Mesh;
  age: number;
  maxAge: number;
}

const STORAGE_KEY = 'destroy-xr-persistent-anchors-v1';
/** Meta Quest Browser enforces a cap of 8 persistent anchors per origin. */
const MAX_PERSISTENT_ANCHORS = 8;

const _tmpPos = new THREE.Vector3();
const _tmpQuat = new THREE.Quaternion();

/**
 * Anchors the room origin, wall breaches, window cracks, straight slices,
 * portals, and the Black Hole singularity to physical world coordinates via
 * WebXR Spatial Anchors (`frame.createAnchor`) and Meta Quest 3 Persistent
 * Anchors (`requestPersistentHandle` / `restorePersistentAnchor`).
 *
 * Also renders a brief, zero-allocation visual spatial lock pulse whenever an
 * anchor snaps into place so users feel real-world spatial permanence.
 */
export class SpatialAnchorManager {
  public readonly pinsGroup = new THREE.Group();
  public showPulseRings = false;

  private records: SpatialAnchorRecord[] = [];
  private persistentCount = 0;
  private realXRAnchorCount = 0;
  private idCounter = 0;
  private roomOriginAnchor: SpatialAnchorRecord | null = null;
  private pendingCreations: Array<{
    record: SpatialAnchorRecord;
    position: THREE.Vector3;
    quaternion: THREE.Quaternion;
    persist: boolean;
  }> = [];

  private pinPool: AnchorPulsePin[] = [];
  private pinGeo = new THREE.RingGeometry(0.055, 0.072, 20);
  private pinMatBase = new THREE.MeshBasicMaterial({
    color: 0x7ce8ff,
    transparent: true,
    opacity: 0.85,
    side: THREE.DoubleSide,
    depthWrite: false
  });

  constructor(scene?: THREE.Scene) {
    this.pinsGroup.name = 'DestroyXR_AnchorPins';
    if (scene) scene.add(this.pinsGroup);
  }

  public getAnchorCount(): number {
    return this.records.length;
  }

  public getPersistentCount(): number {
    return this.persistentCount;
  }

  public getRealXRAnchorCount(): number {
    return this.realXRAnchorCount;
  }

  /**
   * Establishes a primary Spatial Anchor at the room floor origin so the entire
   * experience stays locked to your physical room coordinate frame.
   */
  public lockRoomOrigin(originObject: THREE.Object3D): void {
    if (this.roomOriginAnchor) return;
    this.roomOriginAnchor = this.anchorObject(originObject, 'room-origin', true, false);
  }

  /**
   * Registers an Object3D as spatially anchored. Inside WebXR, creates a live
   * native `XRAnchor` on the next XRFrame and pulses a subtle anchor lock ring.
   */
  public anchorObject(
    object: THREE.Object3D,
    kind: SpatialAnchorRecord['kind'],
    persist = false,
    showPulse = true
  ): SpatialAnchorRecord {
    const id = `anchor-${++this.idCounter}`;
    const record: SpatialAnchorRecord = {
      id,
      kind,
      object,
      xrAnchor: null,
      persistentHandle: null,
      createdAt: performance.now()
    };
    this.records.push(record);

    object.getWorldPosition(_tmpPos);
    object.getWorldQuaternion(_tmpQuat);

    this.pendingCreations.push({
      record,
      position: _tmpPos.clone(),
      quaternion: _tmpQuat.clone(),
      persist
    });

    if (showPulse && this.showPulseRings) {
      this.spawnLockPulse(_tmpPos, _tmpQuat, kind);
    }

    return record;
  }

  private spawnLockPulse(
    pos: THREE.Vector3,
    quat: THREE.Quaternion,
    kind: SpatialAnchorRecord['kind']
  ): void {
    if (this.pinPool.length >= 16) {
      const oldest = this.pinPool.shift()!;
      this.pinsGroup.remove(oldest.mesh);
      (oldest.mesh.material as THREE.Material).dispose();
    }

    const mat = this.pinMatBase.clone();
    if (kind === 'portal') mat.color.setHex(0x52f2c8);
    else if (kind === 'breach') mat.color.setHex(0xffb454);
    else if (kind === 'slash-scar') mat.color.setHex(0x96fbff);
    else if (kind === 'black-hole') mat.color.setHex(0xff7838);

    const mesh = new THREE.Mesh(this.pinGeo, mat);
    mesh.position.copy(pos);
    mesh.quaternion.copy(quat);
    mesh.scale.setScalar(0.45);
    this.pinsGroup.add(mesh);

    this.pinPool.push({ mesh, age: 0, maxAge: 0.72 });
  }

  /**
   * Restores previously persisted Meta Quest anchors (portals / room origin)
   * when returning to the same physical room.
   */
  public async restoreSavedAnchors(
    session: QuestXRSession,
    onRestored: (kind: SpatialAnchorRecord['kind'], anchor: QuestXRAnchor) => void
  ): Promise<number> {
    if (typeof session.restorePersistentAnchor !== 'function') return 0;

    const saved = this.loadStoredHandles();
    let restored = 0;
    const validHandles: StoredPersistentAnchor[] = [];

    for (const item of saved.slice(0, MAX_PERSISTENT_ANCHORS)) {
      try {
        const anchor = await session.restorePersistentAnchor(item.handle);
        if (anchor) {
          validHandles.push(item);
          restored++;
          this.realXRAnchorCount++;
          onRestored(item.kind, anchor);
        }
      } catch {
        // Handle expired or cleared by headset
      }
    }

    this.persistentCount = validHandles.length;
    this.saveStoredHandles(validHandles);
    return restored;
  }

  public attachRestoredAnchor(
    object: THREE.Object3D,
    kind: SpatialAnchorRecord['kind'],
    xrAnchor: QuestXRAnchor
  ): SpatialAnchorRecord {
    const record: SpatialAnchorRecord = {
      id: `anchor-${++this.idCounter}`,
      kind,
      object,
      xrAnchor,
      persistentHandle: null,
      createdAt: performance.now()
    };
    this.records.push(record);
    return record;
  }

  /**
   * Processes queued XRAnchor creations, syncs live XRAnchor world transforms,
   * and animates brief anchor lock rings with zero per-frame object allocations.
   */
  public update(frame: QuestXRFrame | null, refSpace: XRReferenceSpace | null, dt = 0.016): void {
    // Animate subtle lock pulse rings
    for (let i = this.pinPool.length - 1; i >= 0; i--) {
      const pin = this.pinPool[i];
      pin.age += dt;
      const t = pin.age / pin.maxAge;
      const ease = 1 - (1 - t) * (1 - t);
      pin.mesh.scale.setScalar(0.45 + ease * 2.1);
      (pin.mesh.material as THREE.MeshBasicMaterial).opacity = 0.75 * (1 - t);
      if (pin.age >= pin.maxAge) {
        this.pinsGroup.remove(pin.mesh);
        (pin.mesh.material as THREE.Material).dispose();
        this.pinPool.splice(i, 1);
      }
    }

    if (!frame || !refSpace) return;

    // 1. Create pending native XRAnchors
    if (this.pendingCreations.length > 0 && typeof frame.createAnchor === 'function') {
      const batch = this.pendingCreations.splice(0, 3);
      for (const req of batch) {
        try {
          const rigidPose = new XRRigidTransform(
            { x: req.position.x, y: req.position.y, z: req.position.z, w: 1 },
            {
              x: req.quaternion.x,
              y: req.quaternion.y,
              z: req.quaternion.z,
              w: req.quaternion.w
            }
          );
          frame
            .createAnchor(rigidPose, refSpace)
            .then((anchor) => {
              req.record.xrAnchor = anchor;
              this.realXRAnchorCount++;
              if (
                req.persist &&
                this.persistentCount < MAX_PERSISTENT_ANCHORS &&
                typeof anchor.requestPersistentHandle === 'function'
              ) {
                anchor
                  .requestPersistentHandle()
                  .then((handle) => {
                    req.record.persistentHandle = handle;
                    this.persistentCount++;
                    const stored = this.loadStoredHandles();
                    stored.push({ handle, kind: req.record.kind, savedAt: Date.now() });
                    this.saveStoredHandles(stored.slice(-MAX_PERSISTENT_ANCHORS));
                  })
                  .catch(() => {});
              }
            })
            .catch(() => {});
        } catch {
          // Ignore malformed transform
        }
      }
    }

    // 2. Sync live XRAnchor poses back to Three.js objects
    for (let i = 0; i < this.records.length; i++) {
      const rec = this.records[i];
      if (!rec.xrAnchor) continue;
      const pose = frame.getPose(rec.xrAnchor.anchorSpace, refSpace);
      if (!pose) continue;

      const p = pose.transform.position;
      const q = pose.transform.orientation;
      rec.object.position.set(p.x, p.y, p.z);
      rec.object.quaternion.set(q.x, q.y, q.z, q.w);
    }
  }

  public removeAnchorForObject(object: THREE.Object3D): void {
    const idx = this.records.findIndex((r) => r.object === object);
    if (idx === -1) return;
    const [removed] = this.records.splice(idx, 1);
    if (removed === this.roomOriginAnchor) {
      this.roomOriginAnchor = null;
    }
    if (removed.xrAnchor) {
      this.realXRAnchorCount = Math.max(0, this.realXRAnchorCount - 1);
      try {
        removed.xrAnchor.delete();
      } catch {
        // noop
      }
    }
  }

  public clearAll(deletePersistent = false, session?: QuestXRSession | null): void {
    for (const rec of this.records) {
      if (rec.kind === 'room-origin' && !deletePersistent) continue;
      if (rec.xrAnchor) {
        try {
          rec.xrAnchor.delete();
        } catch {
          // noop
        }
      }
      if (deletePersistent && rec.persistentHandle && session?.deletePersistentAnchor) {
        session.deletePersistentAnchor(rec.persistentHandle).catch(() => {});
      }
    }
    this.records = deletePersistent
      ? []
      : this.records.filter((r) => r.kind === 'room-origin');
    this.pendingCreations = [];
    this.realXRAnchorCount = this.records.filter((r) => r.xrAnchor !== null).length;

    if (deletePersistent) {
      this.roomOriginAnchor = null;
      this.persistentCount = 0;
      this.saveStoredHandles([]);
    }
  }

  private loadStoredHandles(): StoredPersistentAnchor[] {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  private saveStoredHandles(items: StoredPersistentAnchor[]): void {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
    } catch {
      // Storage unavailable
    }
  }
}
