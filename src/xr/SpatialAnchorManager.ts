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

const STORAGE_KEY = 'destroy-xr-persistent-anchors-v1';
/** Meta Quest Browser currently enforces a hard cap of 8 persistent anchors per origin. */
const MAX_PERSISTENT_ANCHORS = 8;

/**
 * Anchors destructible breaches, window cracks, portals, wind-slash scars,
 * and the room origin to physical real-world coordinates via the WebXR Anchors
 * Module (`frame.createAnchor`) and Meta Quest 3 Persistent Anchors
 * (`requestPersistentHandle` / `restorePersistentAnchor`).
 */
export class SpatialAnchorManager {
  private records: SpatialAnchorRecord[] = [];
  private persistentCount = 0;
  private idCounter = 0;
  private pendingCreations: Array<{
    record: SpatialAnchorRecord;
    position: THREE.Vector3;
    quaternion: THREE.Quaternion;
    persist: boolean;
  }> = [];

  public getAnchorCount(): number {
    return this.records.length;
  }

  public getPersistentCount(): number {
    return this.persistentCount;
  }

  /**
   * Registers an Object3D as spatially anchored. Inside a live WebXR session
   * with `anchors` enabled, a real `XRAnchor` is created on the next `XRFrame`
   * so the object stays physically locked even if the Quest headset recenters.
   */
  public anchorObject(
    object: THREE.Object3D,
    kind: SpatialAnchorRecord['kind'],
    persist = false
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

    const worldPos = new THREE.Vector3();
    const worldQuat = new THREE.Quaternion();
    object.getWorldPosition(worldPos);
    object.getWorldQuaternion(worldQuat);

    this.pendingCreations.push({
      record,
      position: worldPos,
      quaternion: worldQuat,
      persist
    });

    return record;
  }

  /**
   * Restores previously persisted Meta Quest anchors (portals / room origin)
   * on session start so your room remembers prior spatial portals.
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
          onRestored(item.kind, anchor);
        }
      } catch {
        // Handle expired or cleared by headset — drop stale entry.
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
   * Processes queued XRAnchor creations and updates every anchored Object3D's
   * world transform from its live XRAnchor pose on each WebXR frame.
   */
  public update(frame: QuestXRFrame | null, refSpace: XRReferenceSpace | null): void {
    if (!frame || !refSpace) return;

    // 1. Create pending native XRAnchors
    if (this.pendingCreations.length > 0 && typeof frame.createAnchor === 'function') {
      const batch = this.pendingCreations.splice(0, 4);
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
                  .catch(() => {
                    // Persistence unavailable (e.g. Private Mode on Quest Browser)
                  });
              }
            })
            .catch(() => {
              // Anchor feature unavailable on current device — keep static world pose
            });
        } catch {
          // Ignore malformed transform
        }
      }
    }

    // 2. Sync live XRAnchor poses back to Three.js objects
    for (const rec of this.records) {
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
    if (removed.xrAnchor) {
      try {
        removed.xrAnchor.delete();
      } catch {
        // noop
      }
    }
  }

  public clearAll(deletePersistent = false, session?: QuestXRSession | null): void {
    for (const rec of this.records) {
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
    this.records = [];
    this.pendingCreations = [];
    if (deletePersistent) {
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
      // Storage blocked
    }
  }
}
