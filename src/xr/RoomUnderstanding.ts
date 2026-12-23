import * as THREE from 'three';
import type {
  QuestXRFrame,
  QuestXRMesh,
  QuestXRPlane,
  RoomSurface,
  SemanticSurfaceType
} from '../types/xr';

/**
 * Normalizes WebXR `semanticLabel` strings (from Meta Quest 3 Space Setup /
 * immersive-web/semantic-labels registry) into typed destructible categories.
 */
export function normalizeSemanticLabel(raw?: string | null, orientation?: 'horizontal' | 'vertical' | null, worldY = 1.2): SemanticSurfaceType {
  const s = (raw || '').toLowerCase().trim();
  if (s.includes('window')) return 'window';
  if (s.includes('ceiling')) return 'ceiling';
  if (s.includes('floor')) return 'floor';
  if (s.includes('door')) return 'door';
  if (s.includes('wall')) return 'wall';
  if (s.includes('desk') || s.includes('table')) return 'desk';
  if (s.includes('couch') || s.includes('sofa') || s.includes('bed')) return 'couch';
  if (s.includes('storage') || s.includes('shelf') || s.includes('lamp') || s.includes('screen') || s.includes('plant')) {
    return 'furniture';
  }
  if (orientation === 'horizontal') {
    if (worldY > 2.0) return 'ceiling';
    if (worldY < 0.35) return 'floor';
    return 'desk';
  }
  if (orientation === 'vertical') return 'wall';
  return 'other';
}

/**
 * Creates subtle procedural CanvasTexture noise so architectural surfaces
 * in the fallback room feel rich and tactile rather than flat plastic.
 */
function createPlasterTexture(baseHex: string, grainHex: string, gridLines = false): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, 512, 512);

  // Fine mineral grain
  for (let i = 0; i < 6500; i++) {
    const x = Math.random() * 512;
    const y = Math.random() * 512;
    const r = Math.random() * 1.9 + 0.4;
    ctx.fillStyle = grainHex;
    ctx.globalAlpha = Math.random() * 0.12;
    ctx.fillRect(x, y, r, r);
  }

  // Subtle architectural panel seams
  if (gridLines) {
    ctx.globalAlpha = 0.14;
    ctx.strokeStyle = '#090b10';
    ctx.lineWidth = 2;
    for (let p = 0; p <= 512; p += 128) {
      ctx.beginPath();
      ctx.moveTo(p, 0);
      ctx.lineTo(p, 512);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, p);
      ctx.lineTo(512, p);
      ctx.stroke();
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Generates an atmospheric twilight cityscape & horizon texture seen through
 * the panoramic window in Desktop / Fallback Sandbox mode.
 */
function createTwilightWindowBackdrop(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;

  const grad = ctx.createLinearGradient(0, 0, 0, 512);
  grad.addColorStop(0.0, '#09111f');
  grad.addColorStop(0.45, '#13243b');
  grad.addColorStop(0.75, '#3b4a5e');
  grad.addColorStop(0.92, '#c87d4b');
  grad.addColorStop(1.0, '#5a3a2c');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 1024, 512);

  // Subtle stars high in the twilight sky
  ctx.fillStyle = '#e7f0ff';
  for (let i = 0; i < 110; i++) {
    ctx.globalAlpha = 0.25 + Math.random() * 0.65;
    const x = Math.random() * 1024;
    const y = Math.random() * 230;
    const s = Math.random() * 1.6 + 0.5;
    ctx.fillRect(x, y, s, s);
  }
  ctx.globalAlpha = 1;

  // Distant architectural skyline silhouettes
  let bx = 0;
  while (bx < 1024) {
    const bw = 28 + Math.random() * 58;
    const bh = 65 + Math.random() * 145;
    ctx.fillStyle = '#0c1320';
    ctx.fillRect(bx, 512 - bh, bw - 3, bh);

    // Warm lit distant apartment windows
    ctx.fillStyle = '#f2c17d';
    for (let wy = 512 - bh + 12; wy < 496; wy += 14) {
      for (let wx = bx + 6; wx < bx + bw - 10; wx += 11) {
        if (Math.random() > 0.62) {
          ctx.globalAlpha = 0.25 + Math.random() * 0.55;
          ctx.fillRect(wx, wy, 5, 7);
        }
      }
    }
    ctx.globalAlpha = 1;
    bx += bw;
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Manages destructible room geometry:
 * 1) Live Meta Quest 3 WebXR `detectedPlanes` & `detectedMeshes` in Passthrough AR
 * 2) A rich procedural 3D Architectural Studio Room in Desktop Sandbox / VR fallback
 *    (with a panoramic window, textured plaster walls, coffered ceiling, floor,
 *    door, desk, couch, shelving & loose grabbable props).
 */
export class RoomUnderstanding {
  public readonly roomGroup = new THREE.Group();
  public readonly xrPlanesGroup = new THREE.Group();
  public readonly sandboxRoomGroup = new THREE.Group();
  public readonly interactiveProps: THREE.Mesh[] = [];

  private surfaces: RoomSurface[] = [];
  private xrPlaneMap = new Map<QuestXRPlane, { surface: RoomSurface; lastChanged: number }>();
  private xrMeshMap = new Map<QuestXRMesh, { surface: RoomSurface; lastChanged: number }>();
  private scanWireframeAlpha = 0.0;
  private scanPulseActive = false;
  private scanPulseTimer = 0;
  private isPassthroughMode = false;
  private idCounter = 0;

  // Room dimensions for the Desktop / Fallback room (centered on user at origin)
  public readonly roomBounds = {
    halfWidth: 2.5,
    halfDepth: 2.5,
    height: 2.95,
    floorY: 0
  };

  constructor(scene: THREE.Scene) {
    this.roomGroup.name = 'DestroyXR_RoomRoot';
    this.roomGroup.add(this.xrPlanesGroup);
    this.roomGroup.add(this.sandboxRoomGroup);
    scene.add(this.roomGroup);

    this.buildSandboxRoom();
  }

  public getSurfaces(): RoomSurface[] {
    return this.surfaces;
  }

  public getRealXRSurfaceCount(): number {
    return this.xrPlaneMap.size + this.xrMeshMap.size;
  }

  public getFloorY(): number {
    const floor = this.surfaces.find((s) => s.semanticType === 'floor');
    return floor ? floor.mesh.position.y : this.roomBounds.floorY;
  }

  /**
   * Switches between Passthrough AR mode (hides opaque sandbox room once real
   * Quest planes are detected, or renders a transparent wireframe cage) and
   * Desktop Sandbox mode (shows the furnished architectural studio).
   */
  public setPassthroughMode(passthrough: boolean): void {
    this.isPassthroughMode = passthrough;
    if (passthrough) {
      // Keep sandbox surfaces hidden until we know whether Quest Room Setup has planes.
      // If Quest has no planes after 3s, activateTransparentXRCage() provides targets.
      this.sandboxRoomGroup.visible = false;
      this.triggerScanPulse(2.8);
    } else {
      this.sandboxRoomGroup.visible = true;
      this.rebuildActiveSurfaceList();
    }
  }

  /**
   * If a Meta Quest 3 user skips Space Setup, activates invisible/wireframe-pulsed
   * virtual room walls/window/ceiling aligned around them so every gesture & voice
   * command ("crack the window", "destroy my wall", "destroy my ceiling") still works!
   */
  public activateVirtualCageInAR(): void {
    if (!this.isPassthroughMode || this.getRealXRSurfaceCount() > 0) return;
    this.sandboxRoomGroup.visible = true;
    this.sandboxRoomGroup.traverse((child) => {
      if (child instanceof THREE.Mesh) {
        const mat = child.material as THREE.MeshStandardMaterial;
        if (mat && !child.userData.isProp) {
          mat.transparent = true;
          mat.opacity = child.userData.semanticType === 'window' ? 0.14 : 0.04;
          mat.depthWrite = false;
        }
      }
    });
    this.rebuildActiveSurfaceList();
    this.triggerScanPulse(2.4);
  }

  public triggerScanPulse(durationSeconds = 2.4): void {
    this.scanPulseActive = true;
    this.scanPulseTimer = durationSeconds;
    this.scanWireframeAlpha = 0.55;
  }

  /**
   * Updates real-world Meta Quest 3 WebXR Planes and Meshes each XRFrame.
   */
  public updateFromXRFrame(frame: QuestXRFrame | null, refSpace: XRReferenceSpace | null, dt: number): void {
    // Animate scan wireframe fade
    if (this.scanPulseActive) {
      this.scanPulseTimer -= dt;
      if (this.scanPulseTimer <= 0) {
        this.scanPulseActive = false;
        this.scanWireframeAlpha = 0.0;
      } else {
        this.scanWireframeAlpha = Math.max(0.02, Math.min(0.5, (this.scanPulseTimer / 2.4) * 0.45));
      }
      this.updateXRWireframeOpacity();
    }

    if (!frame || !refSpace) return;

    let changed = false;

    // 1. Process WebXR detectedPlanes
    if (frame.detectedPlanes) {
      for (const [plane, entry] of this.xrPlaneMap) {
        if (!frame.detectedPlanes.has(plane)) {
          this.xrPlanesGroup.remove(entry.surface.mesh);
          entry.surface.mesh.geometry.dispose();
          this.xrPlaneMap.delete(plane);
          changed = true;
        }
      }

      frame.detectedPlanes.forEach((plane) => {
        const pose = frame.getPose(plane.planeSpace, refSpace);
        if (!pose) return;

        let entry = this.xrPlaneMap.get(plane);
        if (!entry || plane.lastChangedTime > entry.lastChanged) {
          if (entry) {
            this.xrPlanesGroup.remove(entry.surface.mesh);
            entry.surface.mesh.geometry.dispose();
          }
          const surface = this.createSurfaceFromXRPlane(plane, pose);
          this.xrPlanesGroup.add(surface.mesh);
          entry = { surface, lastChanged: plane.lastChangedTime };
          this.xrPlaneMap.set(plane, entry);
          changed = true;
        }

        // Update live world pose
        const p = pose.transform.position;
        const q = pose.transform.orientation;
        entry.surface.mesh.position.set(p.x, p.y, p.z);
        entry.surface.mesh.quaternion.set(q.x, q.y, q.z, q.w);
        entry.surface.normal.set(0, 1, 0).applyQuaternion(entry.surface.mesh.quaternion).normalize();
      });
    }

    // 2. Process WebXR detectedMeshes (Quest 3 bounded furniture & global room mesh)
    if (frame.detectedMeshes) {
      for (const [xrMesh, entry] of this.xrMeshMap) {
        if (!frame.detectedMeshes.has(xrMesh)) {
          this.xrPlanesGroup.remove(entry.surface.mesh);
          entry.surface.mesh.geometry.dispose();
          this.xrMeshMap.delete(xrMesh);
          changed = true;
        }
      }

      frame.detectedMeshes.forEach((xrMesh) => {
        const pose = frame.getPose(xrMesh.meshSpace, refSpace);
        if (!pose || xrMesh.vertices.length < 9) return;

        let entry = this.xrMeshMap.get(xrMesh);
        if (!entry || xrMesh.lastChangedTime > entry.lastChanged) {
          if (entry) {
            this.xrPlanesGroup.remove(entry.surface.mesh);
            entry.surface.mesh.geometry.dispose();
          }
          const surface = this.createSurfaceFromXRMesh(xrMesh, pose);
          this.xrPlanesGroup.add(surface.mesh);
          entry = { surface, lastChanged: xrMesh.lastChangedTime };
          this.xrMeshMap.set(xrMesh, entry);
          changed = true;
        }

        const p = pose.transform.position;
        const q = pose.transform.orientation;
        entry.surface.mesh.position.set(p.x, p.y, p.z);
        entry.surface.mesh.quaternion.set(q.x, q.y, q.z, q.w);
      });
    }

    if (changed) {
      if (this.getRealXRSurfaceCount() > 0 && this.isPassthroughMode) {
        this.sandboxRoomGroup.visible = false;
      }
      this.rebuildActiveSurfaceList();
    }
  }

  private createSurfaceFromXRPlane(plane: QuestXRPlane, pose: XRPose): RoomSurface {
    const poly = plane.polygon;
    const shape = new THREE.Shape();
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;

    poly.forEach((pt, idx) => {
      minX = Math.min(minX, pt.x);
      maxX = Math.max(maxX, pt.x);
      minZ = Math.min(minZ, pt.z);
      maxZ = Math.max(maxZ, pt.z);
      if (idx === 0) shape.moveTo(pt.x, -pt.z);
      else shape.lineTo(pt.x, -pt.z);
    });
    shape.closePath();

    const geom = new THREE.ShapeGeometry(shape);
    geom.rotateX(-Math.PI / 2);

    const semanticType = normalizeSemanticLabel(
      plane.semanticLabel,
      plane.orientation,
      pose.transform.position.y
    );

    const colorMap: Record<SemanticSurfaceType, number> = {
      window: 0x6ce5ff,
      wall: 0xe6a15c,
      ceiling: 0xf4c97a,
      floor: 0x5fb8c9,
      door: 0xd9864e,
      desk: 0x7fd4b8,
      couch: 0x9eb8d9,
      furniture: 0xc2b280,
      other: 0x8ea4b8
    };

    // Transparent hit-target material in MR passthrough (only edge wireframe shows during scan)
    const mat = new THREE.MeshBasicMaterial({
      color: colorMap[semanticType],
      transparent: true,
      opacity: this.scanWireframeAlpha * 0.25,
      side: THREE.DoubleSide,
      depthWrite: false
    });

    const mesh = new THREE.Mesh(geom, mat);
    const edges = new THREE.LineSegments(
      new THREE.EdgesGeometry(geom),
      new THREE.LineBasicMaterial({
        color: colorMap[semanticType],
        transparent: true,
        opacity: Math.max(0.06, this.scanWireframeAlpha)
      })
    );
    edges.name = 'xr-scan-edge';
    mesh.add(edges);

    const surface: RoomSurface = {
      id: `xr-plane-${++this.idCounter}`,
      semanticType,
      label: plane.semanticLabel || semanticType,
      mesh,
      normal: new THREE.Vector3(0, 1, 0),
      width: Math.max(0.4, maxX - minX),
      height: Math.max(0.4, maxZ - minZ),
      damage: 0,
      isRealXR: true,
      xrHandle: plane,
      hitCount: 0
    };
    mesh.userData.surface = surface;
    mesh.userData.semanticType = semanticType;
    return surface;
  }

  private createSurfaceFromXRMesh(xrMesh: QuestXRMesh, pose: XRPose): RoomSurface {
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(xrMesh.vertices, 3));
    geom.setIndex(new THREE.BufferAttribute(xrMesh.indices, 1));
    geom.computeVertexNormals();
    geom.computeBoundingBox();

    const size = new THREE.Vector3(1, 1, 1);
    geom.boundingBox?.getSize(size);

    const semanticType = normalizeSemanticLabel(
      xrMesh.semanticLabel,
      null,
      pose.transform.position.y
    );

    const mat = new THREE.MeshBasicMaterial({
      color: semanticType === 'window' ? 0x73e8ff : 0xf0a860,
      wireframe: true,
      transparent: true,
      opacity: Math.max(0.02, this.scanWireframeAlpha * 0.45),
      depthWrite: false
    });

    const mesh = new THREE.Mesh(geom, mat);
    const surface: RoomSurface = {
      id: `xr-mesh-${++this.idCounter}`,
      semanticType,
      label: xrMesh.semanticLabel || semanticType,
      mesh,
      normal: new THREE.Vector3(0, 1, 0),
      width: Math.max(0.3, size.x),
      height: Math.max(0.3, size.y),
      damage: 0,
      isRealXR: true,
      xrHandle: xrMesh,
      hitCount: 0
    };
    mesh.userData.surface = surface;
    mesh.userData.semanticType = semanticType;
    return surface;
  }

  private updateXRWireframeOpacity(): void {
    this.xrPlanesGroup.traverse((obj) => {
      if (obj instanceof THREE.LineSegments && obj.name === 'xr-scan-edge') {
        (obj.material as THREE.LineBasicMaterial).opacity = Math.max(0.03, this.scanWireframeAlpha);
      } else if (obj instanceof THREE.Mesh) {
        const mat = obj.material as THREE.MeshBasicMaterial;
        mat.opacity = this.scanWireframeAlpha * (mat.wireframe ? 0.35 : 0.16);
      }
    });
  }

  private rebuildActiveSurfaceList(): void {
    const realCount = this.getRealXRSurfaceCount();
    if (this.isPassthroughMode && realCount > 0) {
      this.surfaces = [
        ...Array.from(this.xrPlaneMap.values()).map((v) => v.surface),
        ...Array.from(this.xrMeshMap.values()).map((v) => v.surface)
      ];
    } else {
      const list: RoomSurface[] = [];
      this.sandboxRoomGroup.traverse((child) => {
        if (child instanceof THREE.Mesh && child.userData.surface) {
          list.push(child.userData.surface as RoomSurface);
        }
      });
      this.surfaces = list;
    }
  }

  /**
   * Builds a richly lit, tactile architectural studio room for Desktop Sandbox
   * and fallback testing so every surface (window, wall, ceiling, floor, door,
   * desk, couch, shelving props) can be cracked, blasted, portal-opened, and sliced.
   */
  private buildSandboxRoom(): void {
    const { halfWidth: hw, halfDepth: hd, height: h } = this.roomBounds;

    const wallTex = createPlasterTexture('#313744', '#5b667a', true);
    wallTex.repeat.set(2, 1.2);
    const floorTex = createPlasterTexture('#222731', '#3b4352', true);
    floorTex.repeat.set(3, 3);
    const ceilingTex = createPlasterTexture('#2b313e', '#4c5669', true);
    ceilingTex.repeat.set(2, 2);

    const makeWallMat = (tint = 0xffffff) =>
      new THREE.MeshStandardMaterial({
        map: wallTex,
        color: tint,
        roughness: 0.86,
        metalness: 0.08
      });

    const addSurface = (
      mesh: THREE.Mesh,
      semanticType: SemanticSurfaceType,
      label: string,
      normal: THREE.Vector3,
      width: number,
      height: number
    ) => {
      mesh.receiveShadow = true;
      const surface: RoomSurface = {
        id: `room-${semanticType}-${++this.idCounter}`,
        semanticType,
        label,
        mesh,
        normal: normal.clone().normalize(),
        width,
        height,
        damage: 0,
        isRealXR: false,
        hitCount: 0
      };
      mesh.userData.surface = surface;
      mesh.userData.semanticType = semanticType;
      this.sandboxRoomGroup.add(mesh);
      return surface;
    };

    // Floor
    const floorMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(hw * 2, hd * 2),
      new THREE.MeshStandardMaterial({ map: floorTex, roughness: 0.78, metalness: 0.14 })
    );
    floorMesh.rotation.x = -Math.PI / 2;
    floorMesh.position.y = 0;
    addSurface(floorMesh, 'floor', 'Studio Floor', new THREE.Vector3(0, 1, 0), hw * 2, hd * 2);

    // Ceiling
    const ceilingMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(hw * 2, hd * 2),
      new THREE.MeshStandardMaterial({ map: ceilingTex, roughness: 0.9, metalness: 0.05 })
    );
    ceilingMesh.rotation.x = Math.PI / 2;
    ceilingMesh.position.y = h;
    addSurface(ceilingMesh, 'ceiling', 'Coffered Ceiling', new THREE.Vector3(0, -1, 0), hw * 2, hd * 2);

    // Architectural ceiling cove light frame (non-destructive trim)
    const coveGeom = new THREE.RingGeometry(1.45, 1.54, 4);
    const coveMat = new THREE.MeshBasicMaterial({ color: 0xffd7a3, side: THREE.DoubleSide });
    const cove = new THREE.Mesh(coveGeom, coveMat);
    cove.rotation.x = Math.PI / 2;
    cove.rotation.z = Math.PI / 4;
    cove.position.set(0, h - 0.015, 0);
    this.sandboxRoomGroup.add(cove);

    // Front Wall (North, -Z) framing the Panoramic Window
    const frontWallMat = makeWallMat(0xe7ebf2);
    // Left pier
    const leftPier = new THREE.Mesh(new THREE.BoxGeometry(1.15, h, 0.14), frontWallMat);
    leftPier.position.set(-hw + 0.575, h / 2, -hd);
    addSurface(leftPier, 'wall', 'Front Left Wall', new THREE.Vector3(0, 0, 1), 1.15, h);
    // Right pier
    const rightPier = new THREE.Mesh(new THREE.BoxGeometry(1.15, h, 0.14), frontWallMat);
    rightPier.position.set(hw - 0.575, h / 2, -hd);
    addSurface(rightPier, 'wall', 'Front Right Wall', new THREE.Vector3(0, 0, 1), 1.15, h);
    // Lower sill wall
    const lowerWall = new THREE.Mesh(new THREE.BoxGeometry(2.7, 0.85, 0.14), frontWallMat);
    lowerWall.position.set(0, 0.425, -hd);
    addSurface(lowerWall, 'wall', 'Window Sill Wall', new THREE.Vector3(0, 0, 1), 2.7, 0.85);
    // Upper header wall
    const upperWall = new THREE.Mesh(new THREE.BoxGeometry(2.7, 0.48, 0.14), frontWallMat);
    upperWall.position.set(0, h - 0.24, -hd);
    addSurface(upperWall, 'wall', 'Window Header Wall', new THREE.Vector3(0, 0, 1), 2.7, 0.48);

    // Panoramic Glass Window (right in front of user!)
    const windowBackdrop = new THREE.Mesh(
      new THREE.PlaneGeometry(3.2, 2.1),
      new THREE.MeshBasicMaterial({ map: createTwilightWindowBackdrop() })
    );
    windowBackdrop.position.set(0, 1.66, -hd - 0.26);
    this.sandboxRoomGroup.add(windowBackdrop);

    const windowMat = new THREE.MeshPhysicalMaterial({
      color: 0xb7e4f9,
      transparent: true,
      opacity: 0.28,
      roughness: 0.08,
      metalness: 0.15,
      transmission: 0.25,
      reflectivity: 0.9,
      side: THREE.DoubleSide
    });
    const windowMesh = new THREE.Mesh(new THREE.PlaneGeometry(2.68, 1.62), windowMat);
    windowMesh.position.set(0, 1.66, -hd + 0.01);
    addSurface(windowMesh, 'window', 'Panoramic Glass Window', new THREE.Vector3(0, 0, 1), 2.68, 1.62);

    // Sleek dark aluminum mullions around window
    const frameMat = new THREE.MeshStandardMaterial({ color: 0x11151d, roughness: 0.4, metalness: 0.75 });
    const mullionV = new THREE.Mesh(new THREE.BoxGeometry(0.05, 1.66, 0.09), frameMat);
    mullionV.position.set(0, 1.66, -hd + 0.02);
    this.sandboxRoomGroup.add(mullionV);
    const sillBar = new THREE.Mesh(new THREE.BoxGeometry(2.74, 0.06, 0.2), frameMat);
    sillBar.position.set(0, 0.86, -hd + 0.03);
    this.sandboxRoomGroup.add(sillBar);

    // Left Wall (West, -X)
    const leftWall = new THREE.Mesh(new THREE.PlaneGeometry(hd * 2, h), makeWallMat(0xdce2ec));
    leftWall.rotation.y = Math.PI / 2;
    leftWall.position.set(-hw, h / 2, 0);
    addSurface(leftWall, 'wall', 'West Concrete Wall', new THREE.Vector3(1, 0, 0), hd * 2, h);

    // Right Wall (East, +X)
    const rightWall = new THREE.Mesh(new THREE.PlaneGeometry(hd * 2, h), makeWallMat(0xdce2ec));
    rightWall.rotation.y = -Math.PI / 2;
    rightWall.position.set(hw, h / 2, 0);
    addSurface(rightWall, 'wall', 'East Gallery Wall', new THREE.Vector3(-1, 0, 0), hd * 2, h);

    // Back Wall (South, +Z)
    const backWall = new THREE.Mesh(new THREE.PlaneGeometry(hw * 2, h), makeWallMat(0xd3dae6));
    backWall.rotation.y = Math.PI;
    backWall.position.set(0, h / 2, hd);
    addSurface(backWall, 'wall', 'South Studio Wall', new THREE.Vector3(0, 0, -1), hw * 2, h);

    // Studio Door on Right Wall
    const doorMesh = new THREE.Mesh(
      new THREE.BoxGeometry(0.08, 2.15, 0.96),
      new THREE.MeshStandardMaterial({ color: 0x3b2c22, roughness: 0.7, metalness: 0.1 })
    );
    doorMesh.position.set(hw - 0.05, 1.075, 1.15);
    addSurface(doorMesh, 'door', 'Timber Studio Door', new THREE.Vector3(-1, 0, 0), 0.96, 2.15);

    // Minimalist Studio Desk under the window
    const deskTop = new THREE.Mesh(
      new THREE.BoxGeometry(1.65, 0.07, 0.74),
      new THREE.MeshStandardMaterial({ color: 0x4b3b2f, roughness: 0.55, metalness: 0.15 })
    );
    deskTop.position.set(-0.3, 0.75, -hd + 0.52);
    deskTop.castShadow = true;
    addSurface(deskTop, 'desk', 'Studio Desk', new THREE.Vector3(0, 1, 0), 1.65, 0.74);

    // Desk legs
    const legGeo = new THREE.BoxGeometry(0.06, 0.72, 0.62);
    [-1.02, 0.42].forEach((lx) => {
      const leg = new THREE.Mesh(legGeo, frameMat);
      leg.position.set(lx, 0.36, -hd + 0.52);
      this.sandboxRoomGroup.add(leg);
    });

    // Architectural Couch on Left Wall
    const couchMat = new THREE.MeshStandardMaterial({ color: 0x2c3442, roughness: 0.92, metalness: 0.04 });
    const couchBase = new THREE.Mesh(new THREE.BoxGeometry(0.88, 0.44, 1.85), couchMat);
    couchBase.position.set(-hw + 0.52, 0.22, 0.25);
    couchBase.castShadow = true;
    addSurface(couchBase, 'couch', 'Lounge Sofa', new THREE.Vector3(1, 0, 0), 1.85, 0.44);

    const couchBack = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.55, 1.85), couchMat);
    couchBack.position.set(-hw + 0.18, 0.62, 0.25);
    this.sandboxRoomGroup.add(couchBack);

    // Interactive loose props on desk & shelf that you can blast, rack out, grab & hurl!
    this.spawnInteractiveProps();
    this.rebuildActiveSurfaceList();
  }

  private spawnInteractiveProps(): void {
    const hd = this.roomBounds.halfDepth;
    const hw = this.roomBounds.halfWidth;

    const propConfigs: Array<{
      name: string;
      geo: THREE.BufferGeometry;
      color: number;
      pos: [number, number, number];
      emissive?: number;
    }> = [
      {
        name: 'Studio Monitor',
        geo: new THREE.BoxGeometry(0.62, 0.36, 0.045),
        color: 0x141820,
        pos: [-0.4, 1.04, -hd + 0.4],
        emissive: 0x163042
      },
      {
        name: 'Amber Desk Lamp',
        geo: new THREE.CylinderGeometry(0.08, 0.11, 0.34, 12),
        color: 0xd98a3c,
        pos: [0.3, 0.96, -hd + 0.46],
        emissive: 0x6b3a10
      },
      {
        name: 'Ceramic Monolith',
        geo: new THREE.BoxGeometry(0.18, 0.28, 0.18),
        color: 0xc8c2b8,
        pos: [-0.95, 0.92, -hd + 0.55]
      },
      {
        name: 'Storage Crate A',
        geo: new THREE.BoxGeometry(0.42, 0.42, 0.42),
        color: 0x3b4452,
        pos: [hw - 0.52, 0.21, -1.25]
      },
      {
        name: 'Storage Crate B',
        geo: new THREE.BoxGeometry(0.36, 0.36, 0.36),
        color: 0x52453a,
        pos: [hw - 0.55, 0.61, -1.28]
      },
      {
        name: 'Sculptural Cube',
        geo: new THREE.DodecahedronGeometry(0.18, 0),
        color: 0x73c2d9,
        pos: [1.35, 0.22, -1.65]
      }
    ];

    propConfigs.forEach((cfg) => {
      const mat = new THREE.MeshStandardMaterial({
        color: cfg.color,
        roughness: 0.48,
        metalness: 0.25,
        emissive: cfg.emissive ?? 0x000000,
        emissiveIntensity: cfg.emissive ? 0.55 : 0
      });
      const mesh = new THREE.Mesh(cfg.geo, mat);
      mesh.position.set(...cfg.pos);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.userData.isProp = true;
      mesh.userData.originPos = mesh.position.clone();
      mesh.userData.propName = cfg.name;
      mesh.userData.velocity = new THREE.Vector3();
      mesh.userData.angularVelocity = new THREE.Vector3();
      mesh.userData.isDynamic = false;

      const surface: RoomSurface = {
        id: `prop-${++this.idCounter}`,
        semanticType: 'furniture',
        label: cfg.name,
        mesh,
        normal: new THREE.Vector3(0, 0, 1),
        width: 0.45,
        height: 0.45,
        damage: 0,
        isRealXR: false,
        hitCount: 0
      };
      mesh.userData.surface = surface;
      mesh.userData.semanticType = 'furniture';

      this.sandboxRoomGroup.add(mesh);
      this.interactiveProps.push(mesh);
    });
  }

  /**
   * Finds the best matching surface for natural commands like
   * "crack the window", "destroy my wall", "destroy my ceiling".
   */
  public findSurfaceByIntent(
    targetType: SemanticSurfaceType,
    camera: THREE.Camera
  ): { surface: RoomSurface; hitPoint: THREE.Vector3; hitNormal: THREE.Vector3 } | null {
    const camPos = new THREE.Vector3();
    const camDir = new THREE.Vector3(0, 0, -1);
    camera.getWorldPosition(camPos);
    camDir.applyQuaternion(camera.quaternion).normalize();

    const candidates = this.surfaces.filter((s) => s.semanticType === targetType);
    const pool = candidates.length > 0 ? candidates : this.surfaces;
    if (pool.length === 0) return null;

    // Pick candidate best aligned with user's gaze direction
    let best = pool[0];
    let bestScore = -Infinity;
    const center = new THREE.Vector3();

    for (const s of pool) {
      s.mesh.getWorldPosition(center);
      const toSurface = center.clone().sub(camPos);
      const dist = Math.max(0.2, toSurface.length());
      toSurface.divideScalar(dist);
      const align = camDir.dot(toSurface);
      const score = align * 2.2 - dist * 0.15;
      if (score > bestScore) {
        bestScore = score;
        best = s;
      }
    }

    const worldCenter = new THREE.Vector3();
    best.mesh.getWorldPosition(worldCenter);

    // Compute accurate surface impact point slightly offset along gaze if possible
    const raycaster = new THREE.Raycaster(camPos, camDir, 0.1, 14);
    const hits = raycaster.intersectObject(best.mesh, false);
    if (hits.length > 0) {
      const hit = hits[0];
      const normal = hit.face
        ? hit.face.normal.clone().transformDirection(best.mesh.matrixWorld).normalize()
        : best.normal.clone();
      // Ensure normal faces the viewer
      if (normal.dot(camDir) > 0) normal.negate();
      return { surface: best, hitPoint: hit.point.clone(), hitNormal: normal };
    }

    // Fallback to surface center facing camera
    const hitNormal = best.normal.clone();
    if (hitNormal.dot(camDir) > 0) hitNormal.negate();
    return { surface: best, hitPoint: worldCenter, hitNormal };
  }

  /**
   * Raycasts against all active destructible surfaces & interactive props.
   */
  public raycastSurfaces(
    origin: THREE.Vector3,
    direction: THREE.Vector3,
    maxDistance = 14
  ): { surface: RoomSurface; point: THREE.Vector3; normal: THREE.Vector3; distance: number } | null {
    const meshes = this.surfaces.map((s) => s.mesh);
    if (meshes.length === 0) return null;

    const raycaster = new THREE.Raycaster(origin, direction.clone().normalize(), 0.08, maxDistance);
    const hits = raycaster.intersectObjects(meshes, false);
    if (hits.length === 0) return null;

    const hit = hits[0];
    const surface = hit.object.userData.surface as RoomSurface | undefined;
    if (!surface) return null;

    const normal = hit.face
      ? hit.face.normal.clone().transformDirection(hit.object.matrixWorld).normalize()
      : surface.normal.clone();
    if (normal.dot(direction) > 0) normal.negate();

    return {
      surface,
      point: hit.point.clone(),
      normal,
      distance: hit.distance
    };
  }

  /** Updates dynamic physics for knocked-over or thrown room props. */
  public updatePropsPhysics(dt: number, blackHolePos: THREE.Vector3 | null, pullStrength = 0): void {
    const floorY = this.getFloorY();
    const { halfWidth: hw, halfDepth: hd, height: ceilingY } = this.roomBounds;

    for (const prop of this.interactiveProps) {
      if (blackHolePos && pullStrength > 0) {
        prop.userData.isDynamic = true;
      }
      if (!prop.userData.isDynamic) continue;

      const vel = prop.userData.velocity as THREE.Vector3;
      const angVel = prop.userData.angularVelocity as THREE.Vector3;

      if (blackHolePos && pullStrength > 0) {
        const toHole = blackHolePos.clone().sub(prop.position);
        const dist = Math.max(0.18, toHole.length());
        const dir = toHole.divideScalar(dist);
        const tangent = new THREE.Vector3(-dir.z, 0.25, dir.x).normalize();
        vel.addScaledVector(dir, pullStrength * dt * (1.8 / Math.max(0.45, dist)));
        vel.addScaledVector(tangent, pullStrength * 0.45 * dt);
        vel.multiplyScalar(0.97);
        prop.scale.multiplyScalar(Math.max(0.02, 1 - dt * 0.35 * Math.min(1, 1.2 / dist)));
      } else {
        vel.y -= 9.2 * dt;
      }

      prop.position.addScaledVector(vel, dt);
      prop.rotation.x += angVel.x * dt;
      prop.rotation.y += angVel.y * dt;
      prop.rotation.z += angVel.z * dt;

      // Room collision bounds
      if (!blackHolePos) {
        if (prop.position.y < floorY + 0.16) {
          prop.position.y = floorY + 0.16;
          vel.y = Math.abs(vel.y) * 0.42;
          vel.x *= 0.84;
          vel.z *= 0.84;
          angVel.multiplyScalar(0.82);
        }
        if (prop.position.y > ceilingY - 0.18) {
          prop.position.y = ceilingY - 0.18;
          vel.y = -Math.abs(vel.y) * 0.4;
        }
        if (Math.abs(prop.position.x) > hw - 0.2) {
          prop.position.x = Math.sign(prop.position.x) * (hw - 0.2);
          vel.x *= -0.5;
        }
        if (Math.abs(prop.position.z) > hd - 0.2) {
          prop.position.z = Math.sign(prop.position.z) * (hd - 0.2);
          vel.z *= -0.5;
        }
      }
    }
  }

  public impulseProp(mesh: THREE.Mesh, impulse: THREE.Vector3): void {
    if (!mesh.userData.isProp) return;
    mesh.userData.isDynamic = true;
    const vel = mesh.userData.velocity as THREE.Vector3;
    const ang = mesh.userData.angularVelocity as THREE.Vector3;
    vel.add(impulse);
    ang.set(
      (Math.random() - 0.5) * 6,
      (Math.random() - 0.5) * 6,
      (Math.random() - 0.5) * 6
    );
  }

  public restoreRoom(): void {
    for (const s of this.surfaces) {
      s.damage = 0;
      s.hitCount = 0;
      s.mesh.visible = true;
    }
    for (const prop of this.interactiveProps) {
      const origin = prop.userData.originPos as THREE.Vector3;
      prop.position.copy(origin);
      prop.rotation.set(0, 0, 0);
      prop.scale.set(1, 1, 1);
      (prop.userData.velocity as THREE.Vector3).set(0, 0, 0);
      (prop.userData.angularVelocity as THREE.Vector3).set(0, 0, 0);
      prop.userData.isDynamic = false;
      prop.visible = true;
    }
    if (!this.isPassthroughMode) {
      this.sandboxRoomGroup.visible = true;
    }
  }
}
