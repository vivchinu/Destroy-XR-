import * as THREE from 'three';
import type {
  PowerMode,
  QuestXRFrame,
  QuestXRMesh,
  QuestXRPlane,
  RoomSurface,
  SemanticSurfaceType
} from '../types/xr';

// Pre-allocated scratch math objects to eliminate GC micro-stutters in XR/60fps loop
const _raycaster = new THREE.Raycaster();
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _camPos = new THREE.Vector3();
const _camDir = new THREE.Vector3();
const _surfaceBox = new THREE.Box3();

export function normalizeSemanticLabel(
  raw?: string | null,
  orientation?: 'horizontal' | 'vertical' | null,
  worldY = 1.2
): SemanticSurfaceType {
  const s = (raw || '').toLowerCase().trim();
  if (s.includes('window')) return 'window';
  if (s.includes('ceiling')) return 'ceiling';
  if (s.includes('floor')) return 'floor';
  if (s.includes('door')) return 'door';
  if (s.includes('wall')) return 'wall';
  if (s.includes('desk') || s.includes('table')) return 'desk';
  if (s.includes('couch') || s.includes('sofa') || s.includes('bed')) return 'couch';
  if (
    s.includes('storage') ||
    s.includes('shelf') ||
    s.includes('lamp') ||
    s.includes('screen') ||
    s.includes('plant')
  ) {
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
 * Custom GLSL Real-Time Architectural LiDAR Room-Scan Shader applied to detected
 * Meta Quest 3 planes & meshes: sweeps a crisp physical 3D scan wave outward
 * from the user's head across real walls, windows, ceiling, and furniture, then
 * fades smoothly to invisible passthrough while staying interactive!
 */
function createXRScanSurfaceMaterial(tintHex: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uColor: { value: new THREE.Color(tintHex) },
      uScanOrigin: { value: new THREE.Vector3(0, 1.5, 0) },
      uScanRadius: { value: 0 },
      uScanStrength: { value: 0 },
      uTime: { value: 0 }
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform vec3 uScanOrigin;
      uniform float uScanRadius;
      uniform float uScanStrength;
      uniform float uTime;
      varying vec3 vWorldPos;

      void main() {
        if (uScanStrength <= 0.005) discard;

        float dist = length(vWorldPos - uScanOrigin);
        // Leading crisp luminous LiDAR scan ring
        float waveBand = exp(-pow((dist - uScanRadius) * 2.6, 2.0));

        // Clean architectural 25cm spatial metric grid revealed inside the wave wake
        vec3 g = abs(fract(vWorldPos * 4.0 - 0.5) - 0.5) / 0.045;
        float line = 1.0 - min(min(g.x, g.y), g.z);
        float grid = clamp(line, 0.0, 1.0);

        float wake = smoothstep(uScanRadius + 0.25, uScanRadius - 1.6, dist)
                   * smoothstep(uScanRadius - 3.6, uScanRadius - 0.8, dist);

        vec3 col = mix(uColor, vec3(0.95, 0.99, 1.0), waveBand * 0.72);
        float alpha = (waveBand * 0.65 + grid * wake * 0.34 + wake * 0.06) * uScanStrength;
        if (alpha < 0.01) discard;
        gl_FragColor = vec4(col, alpha);
      }
    `
  });
}

function createPlasterTexture(baseHex: string, grainHex: string, seams = false): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, 512, 512);

  for (let i = 0; i < 4200; i++) {
    const x = Math.random() * 512;
    const y = Math.random() * 512;
    const r = Math.random() * 1.8 + 0.4;
    ctx.fillStyle = grainHex;
    ctx.globalAlpha = Math.random() * 0.11;
    ctx.fillRect(x, y, r, r);
  }

  if (seams) {
    ctx.globalAlpha = 0.13;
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

  ctx.fillStyle = '#e7f0ff';
  for (let i = 0; i < 95; i++) {
    ctx.globalAlpha = 0.25 + Math.random() * 0.65;
    const x = Math.random() * 1024;
    const y = Math.random() * 230;
    const s = Math.random() * 1.6 + 0.5;
    ctx.fillRect(x, y, s, s);
  }
  ctx.globalAlpha = 1;

  let bx = 0;
  while (bx < 1024) {
    const bw = 28 + Math.random() * 58;
    const bh = 65 + Math.random() * 145;
    ctx.fillStyle = '#0c1320';
    ctx.fillRect(bx, 512 - bh, bw - 3, bh);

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
 * Manages live Meta Quest 3 Room Scan (`detectedPlanes` + `detectedMeshes`)
 * with an expanding 3D LiDAR spatial scan wave, a 3D surface-hugging diegetic
 * targeting reticle, dynamic room-bounds collision extraction, and a fast
 * architectural 3D Sandbox Room fallback.
 */
export class RoomUnderstanding {
  public readonly roomGroup = new THREE.Group();
  public readonly xrPlanesGroup = new THREE.Group();
  public readonly sandboxRoomGroup = new THREE.Group();
  public readonly interactiveProps: THREE.Mesh[] = [];

  private surfaces: RoomSurface[] = [];
  private surfaceMeshesCache: THREE.Mesh[] = [];
  private xrPlaneMap = new Map<QuestXRPlane, { surface: RoomSurface; lastChanged: number; mat: THREE.ShaderMaterial }>();
  private xrMeshMap = new Map<QuestXRMesh, { surface: RoomSurface; lastChanged: number; mat: THREE.ShaderMaterial }>();

  // Expanding 3D LiDAR scan wave state
  private scanActive = false;
  private scanTimer = 0;
  private scanDuration = 2.6;
  private scanOrigin = new THREE.Vector3(0, 1.5, 0);
  private sandboxScanWaveMesh: THREE.Mesh;
  private sandboxScanWaveMat: THREE.ShaderMaterial;

  // 3D In-World Surface-Hugging Targeting Reticle
  private targetRingGroup = new THREE.Group();
  private targetOuterRing: THREE.Mesh;
  private targetInnerDot: THREE.Mesh;
  private targetRingMat: THREE.MeshBasicMaterial;
  private targetDotMat: THREE.MeshBasicMaterial;

  private isPassthroughMode = false;
  private idCounter = 0;

  // Dynamic room collision bounds (auto-updated from scanned Quest 3 planes!)
  public readonly roomBounds = {
    minX: -2.5,
    maxX: 2.5,
    minZ: -2.5,
    maxZ: 2.5,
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

    // 3D LiDAR Scan Wave Dome for Sandbox / Virtual Cage visualization
    this.sandboxScanWaveMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.BackSide,
      uniforms: {
        uProgress: { value: 0 },
        uAlpha: { value: 0 }
      },
      vertexShader: /* glsl */ `
        varying vec3 vLocal;
        void main() {
          vLocal = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uProgress;
        uniform float uAlpha;
        varying vec3 vLocal;
        void main() {
          float lat = abs(sin(asin(clamp(vLocal.y, -1.0, 1.0)) * 18.0));
          float lon = abs(sin(atan(vLocal.z, vLocal.x) * 18.0));
          float grid = smoothstep(0.94, 0.995, max(lat, lon));
          vec3 col = mix(vec3(0.32, 0.88, 1.0), vec3(1.0, 0.72, 0.34), uProgress);
          gl_FragColor = vec4(col, (0.14 + grid * 0.45) * uAlpha);
        }
      `
    });
    this.sandboxScanWaveMesh = new THREE.Mesh(
      new THREE.SphereGeometry(1, 28, 20),
      this.sandboxScanWaveMat
    );
    this.sandboxScanWaveMesh.visible = false;
    scene.add(this.sandboxScanWaveMesh);

    // Sleek 3D Surface-Hugging Spatial Target Ring (snaps flush to walls/windows/ceilings!)
    this.targetRingMat = new THREE.MeshBasicMaterial({
      color: 0xffb65c,
      transparent: true,
      opacity: 0.78,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    this.targetDotMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    this.targetOuterRing = new THREE.Mesh(new THREE.RingGeometry(0.055, 0.068, 28), this.targetRingMat);
    this.targetInnerDot = new THREE.Mesh(new THREE.CircleGeometry(0.011, 12), this.targetDotMat);
    this.targetRingGroup.add(this.targetOuterRing, this.targetInnerDot);
    this.targetRingGroup.visible = false;
    scene.add(this.targetRingGroup);

    this.buildSandboxRoom();
  }

  public getSurfaces(): RoomSurface[] {
    return this.surfaces;
  }

  public getRealXRSurfaceCount(): number {
    return this.xrPlaneMap.size + this.xrMeshMap.size;
  }

  public getSemanticSummary(): { walls: number; windows: number; ceilings: number; furniture: number } {
    let walls = 0;
    let windows = 0;
    let ceilings = 0;
    let furniture = 0;
    for (let i = 0; i < this.surfaces.length; i++) {
      const t = this.surfaces[i].semanticType;
      if (t === 'wall') walls++;
      else if (t === 'window') windows++;
      else if (t === 'ceiling') ceilings++;
      else if (t === 'desk' || t === 'couch' || t === 'furniture') furniture++;
    }
    return { walls, windows, ceilings, furniture };
  }

  public getFloorY(): number {
    return this.roomBounds.floorY;
  }

  /**
   * Positions the 3D surface-hugging targeting reticle flush onto whichever
   * real or sandbox surface the user is currently aiming at.
   */
  public updateSurfaceReticle(
    hit: { point: THREE.Vector3; normal: THREE.Vector3; surface: RoomSurface } | null,
    mode: PowerMode,
    elapsedTime: number
  ): void {
    if (!hit) {
      this.targetRingGroup.visible = false;
      return;
    }

    this.targetRingGroup.visible = true;
    this.targetRingGroup.position.copy(hit.point).addScaledVector(hit.normal, 0.012);
    _v1.copy(this.targetRingGroup.position).add(hit.normal);
    this.targetRingGroup.lookAt(_v1);

    if (mode === 'wind-slash') {
      this.targetRingMat.color.setHex(0x6cf6ff);
      this.targetRingGroup.scale.set(2.4, 0.32, 1); // Horizontal razor preview slit!
    } else if (mode === 'portal') {
      this.targetRingMat.color.setHex(0x4cf0c4);
      const pulse = 1.65 + Math.sin(elapsedTime * 4) * 0.1;
      this.targetRingGroup.scale.set(pulse, pulse * 1.18, 1);
    } else if (mode === 'black-hole') {
      this.targetRingMat.color.setHex(0xff7e3b);
      const pulse = 1.4 + Math.sin(elapsedTime * 6) * 0.16;
      this.targetRingGroup.scale.setScalar(pulse);
    } else if (mode === 'grab') {
      this.targetRingMat.color.setHex(0xf2d16b);
      this.targetRingGroup.scale.setScalar(1.15);
    } else {
      this.targetRingMat.color.setHex(hit.surface.semanticType === 'window' ? 0x8ce8ff : 0xffb454);
      this.targetRingGroup.scale.setScalar(1.0);
    }
  }

  public setPassthroughMode(passthrough: boolean): void {
    this.isPassthroughMode = passthrough;
    if (passthrough) {
      this.sandboxRoomGroup.visible = false;
      this.triggerScanPulse(2.8);
    } else {
      this.sandboxRoomGroup.visible = true;
      this.rebuildActiveSurfaceList();
    }
  }

  public activateVirtualCageInAR(): void {
    if (!this.isPassthroughMode || this.getRealXRSurfaceCount() > 0) return;
    this.sandboxRoomGroup.visible = true;
    this.sandboxRoomGroup.traverse((child) => {
      if (child instanceof THREE.Mesh) {
        const mat = child.material as THREE.MeshStandardMaterial;
        if (mat && !child.userData.isProp) {
          mat.transparent = true;
          mat.opacity = child.userData.semanticType === 'window' ? 0.12 : 0.03;
          mat.depthWrite = false;
        }
      }
    });
    this.rebuildActiveSurfaceList();
    this.triggerScanPulse(2.4);
  }

  public triggerScanPulse(durationSeconds = 2.6, origin?: THREE.Vector3): void {
    this.scanActive = true;
    this.scanTimer = 0;
    this.scanDuration = durationSeconds;
    if (origin) this.scanOrigin.copy(origin);
    this.sandboxScanWaveMesh.position.copy(this.scanOrigin);
    this.sandboxScanWaveMesh.visible = true;
  }

  /**
   * Updates live Meta Quest 3 WebXR planes, bounded furniture meshes, global
   * scene mesh, and the expanding 3D spatial LiDAR scan wave every frame.
   */
  public updateFromXRFrame(
    frame: QuestXRFrame | null,
    refSpace: XRReferenceSpace | null,
    dt: number,
    elapsedTime = 0,
    viewerPos?: THREE.Vector3
  ): void {
    // 1. Animate 3D LiDAR Room Scan Wave
    if (this.scanActive) {
      this.scanTimer += dt;
      const t = Math.min(1, this.scanTimer / this.scanDuration);
      const radius = 0.25 + t * 8.5;
      const strength = t < 0.72 ? 1.0 : Math.max(0, (1 - t) / 0.28);

      if (viewerPos && this.scanTimer < 0.15) {
        this.scanOrigin.copy(viewerPos);
        this.sandboxScanWaveMesh.position.copy(viewerPos);
      }

      // Update real XR plane/mesh scan shaders
      this.xrPlaneMap.forEach((entry) => {
        entry.mat.uniforms.uScanOrigin.value.copy(this.scanOrigin);
        entry.mat.uniforms.uScanRadius.value = radius;
        entry.mat.uniforms.uScanStrength.value = strength;
        entry.mat.uniforms.uTime.value = elapsedTime;
      });
      this.xrMeshMap.forEach((entry) => {
        entry.mat.uniforms.uScanOrigin.value.copy(this.scanOrigin);
        entry.mat.uniforms.uScanRadius.value = radius;
        entry.mat.uniforms.uScanStrength.value = strength;
        entry.mat.uniforms.uTime.value = elapsedTime;
      });

      // Update Sandbox LiDAR sphere wave
      this.sandboxScanWaveMesh.visible = this.getRealXRSurfaceCount() === 0;
      this.sandboxScanWaveMesh.scale.setScalar(radius);
      this.sandboxScanWaveMat.uniforms.uProgress.value = t;
      this.sandboxScanWaveMat.uniforms.uAlpha.value = strength * 0.55;

      if (t >= 1) {
        this.scanActive = false;
        this.sandboxScanWaveMesh.visible = false;
        this.xrPlaneMap.forEach((e) => (e.mat.uniforms.uScanStrength.value = 0));
        this.xrMeshMap.forEach((e) => (e.mat.uniforms.uScanStrength.value = 0));
      }
    }

    if (!frame || !refSpace) return;

    let changed = false;

    // 2. Sync live WebXR detectedPlanes
    if (frame.detectedPlanes) {
      for (const [plane, entry] of this.xrPlaneMap) {
        if (!frame.detectedPlanes.has(plane)) {
          this.xrPlanesGroup.remove(entry.surface.mesh);
          entry.surface.mesh.geometry.dispose();
          entry.mat.dispose();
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
            entry.mat.dispose();
          }
          const created = this.createSurfaceFromXRPlane(plane, pose);
          this.xrPlanesGroup.add(created.surface.mesh);
          entry = {
            surface: created.surface,
            lastChanged: plane.lastChangedTime,
            mat: created.mat
          };
          this.xrPlaneMap.set(plane, entry);
          changed = true;
        }

        const p = pose.transform.position;
        const q = pose.transform.orientation;
        entry.surface.mesh.position.set(p.x, p.y, p.z);
        entry.surface.mesh.quaternion.set(q.x, q.y, q.z, q.w);
        entry.surface.normal.set(0, 1, 0).applyQuaternion(entry.surface.mesh.quaternion).normalize();
      });
    }

    // 3. Sync live WebXR detectedMeshes (Quest 3 bounded furniture & global room mesh)
    if (frame.detectedMeshes) {
      for (const [xrMesh, entry] of this.xrMeshMap) {
        if (!frame.detectedMeshes.has(xrMesh)) {
          this.xrPlanesGroup.remove(entry.surface.mesh);
          entry.surface.mesh.geometry.dispose();
          entry.mat.dispose();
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
            entry.mat.dispose();
          }
          const created = this.createSurfaceFromXRMesh(xrMesh, pose);
          this.xrPlanesGroup.add(created.surface.mesh);
          entry = {
            surface: created.surface,
            lastChanged: xrMesh.lastChangedTime,
            mat: created.mat
          };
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
      this.recomputeBoundsFromScannedRoom();
      // Trigger a quick crisp scan ripple whenever new Quest surfaces lock in!
      this.triggerScanPulse(2.1, viewerPos);
    }
  }

  /**
   * Computes real physical room floor/ceiling/wall bounds from Meta Quest 3
   * detectedPlanes so shattered debris & glass shards collide accurately with
   * the user's ACTUAL physical room geometry!
   */
  private recomputeBoundsFromScannedRoom(): void {
    if (this.getRealXRSurfaceCount() === 0) return;

    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    let floorY = 0;
    let ceilingY = 2.95;
    let foundFloor = false;
    let foundCeiling = false;

    for (let i = 0; i < this.surfaces.length; i++) {
      const s = this.surfaces[i];
      s.mesh.updateMatrixWorld(true);
      _surfaceBox.setFromObject(s.mesh);
      if (s.semanticType === 'floor') {
        floorY = s.mesh.position.y;
        foundFloor = true;
      } else if (s.semanticType === 'ceiling') {
        ceilingY = s.mesh.position.y;
        foundCeiling = true;
      }
      minX = Math.min(minX, _surfaceBox.min.x);
      maxX = Math.max(maxX, _surfaceBox.max.x);
      minZ = Math.min(minZ, _surfaceBox.min.z);
      maxZ = Math.max(maxZ, _surfaceBox.max.z);
    }

    if (Number.isFinite(minX) && maxX - minX > 1.2) {
      this.roomBounds.minX = minX;
      this.roomBounds.maxX = maxX;
      this.roomBounds.halfWidth = (maxX - minX) * 0.5;
    }
    if (Number.isFinite(minZ) && maxZ - minZ > 1.2) {
      this.roomBounds.minZ = minZ;
      this.roomBounds.maxZ = maxZ;
      this.roomBounds.halfDepth = (maxZ - minZ) * 0.5;
    }
    if (foundFloor) this.roomBounds.floorY = floorY;
    if (foundCeiling) this.roomBounds.height = Math.max(floorY + 1.8, ceilingY);
  }

  private createSurfaceFromXRPlane(
    plane: QuestXRPlane,
    pose: XRPose
  ): { surface: RoomSurface; mat: THREE.ShaderMaterial } {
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
      window: 0x72ebff,
      wall: 0xf2a654,
      ceiling: 0xf7ce7e,
      floor: 0x5cc4d6,
      door: 0xe38a4f,
      desk: 0x6ce3bf,
      couch: 0x99bddb,
      furniture: 0xcab985,
      other: 0x92a8bc
    };

    const mat = createXRScanSurfaceMaterial(colorMap[semanticType]);
    const mesh = new THREE.Mesh(geom, mat);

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
    return { surface, mat };
  }

  private createSurfaceFromXRMesh(
    xrMesh: QuestXRMesh,
    pose: XRPose
  ): { surface: RoomSurface; mat: THREE.ShaderMaterial } {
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

    const mat = createXRScanSurfaceMaterial(semanticType === 'window' ? 0x72ebff : 0xf2a654);
    mat.wireframe = true;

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
    return { surface, mat };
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
    this.surfaceMeshesCache = this.surfaces.map((s) => s.mesh);
  }

  private buildSandboxRoom(): void {
    const { halfWidth: hw, halfDepth: hd, height: h } = this.roomBounds;

    const wallTex = createPlasterTexture('#323846', '#5e6a80', true);
    wallTex.repeat.set(2, 1.2);
    const floorTex = createPlasterTexture('#232833', '#3d4657', true);
    floorTex.repeat.set(3, 3);
    const ceilingTex = createPlasterTexture('#2c3240', '#4f5a6f', true);
    ceilingTex.repeat.set(2, 2);

    const makeWallMat = (tint = 0xffffff) =>
      new THREE.MeshLambertMaterial({
        map: wallTex,
        color: tint
      });

    const addSurface = (
      mesh: THREE.Mesh,
      semanticType: SemanticSurfaceType,
      label: string,
      normal: THREE.Vector3,
      width: number,
      height: number
    ) => {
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
      new THREE.MeshLambertMaterial({ map: floorTex })
    );
    floorMesh.rotation.x = -Math.PI / 2;
    floorMesh.position.y = 0;
    addSurface(floorMesh, 'floor', 'Studio Floor', new THREE.Vector3(0, 1, 0), hw * 2, hd * 2);

    // Ceiling
    const ceilingMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(hw * 2, hd * 2),
      new THREE.MeshLambertMaterial({ map: ceilingTex })
    );
    ceilingMesh.rotation.x = Math.PI / 2;
    ceilingMesh.position.y = h;
    addSurface(ceilingMesh, 'ceiling', 'Coffered Ceiling', new THREE.Vector3(0, -1, 0), hw * 2, hd * 2);

    // Architectural ceiling cove light frame
    const cove = new THREE.Mesh(
      new THREE.RingGeometry(1.45, 1.54, 4),
      new THREE.MeshBasicMaterial({ color: 0xffd9a8, side: THREE.DoubleSide })
    );
    cove.rotation.x = Math.PI / 2;
    cove.rotation.z = Math.PI / 4;
    cove.position.set(0, h - 0.015, 0);
    this.sandboxRoomGroup.add(cove);

    // Front Wall framing the Panoramic Window
    const frontWallMat = makeWallMat(0xe7ebf2);
    const leftPier = new THREE.Mesh(new THREE.BoxGeometry(1.15, h, 0.14), frontWallMat);
    leftPier.position.set(-hw + 0.575, h / 2, -hd);
    addSurface(leftPier, 'wall', 'Front Left Wall', new THREE.Vector3(0, 0, 1), 1.15, h);

    const rightPier = new THREE.Mesh(new THREE.BoxGeometry(1.15, h, 0.14), frontWallMat);
    rightPier.position.set(hw - 0.575, h / 2, -hd);
    addSurface(rightPier, 'wall', 'Front Right Wall', new THREE.Vector3(0, 0, 1), 1.15, h);

    const lowerWall = new THREE.Mesh(new THREE.BoxGeometry(2.7, 0.85, 0.14), frontWallMat);
    lowerWall.position.set(0, 0.425, -hd);
    addSurface(lowerWall, 'wall', 'Window Sill Wall', new THREE.Vector3(0, 0, 1), 2.7, 0.85);

    const upperWall = new THREE.Mesh(new THREE.BoxGeometry(2.7, 0.48, 0.14), frontWallMat);
    upperWall.position.set(0, h - 0.24, -hd);
    addSurface(upperWall, 'wall', 'Window Header Wall', new THREE.Vector3(0, 0, 1), 2.7, 0.48);

    // Panoramic Glass Window (fast MeshLambertMaterial instead of costly transmission MeshPhysicalMaterial)
    const windowBackdrop = new THREE.Mesh(
      new THREE.PlaneGeometry(3.2, 2.1),
      new THREE.MeshBasicMaterial({ map: createTwilightWindowBackdrop() })
    );
    windowBackdrop.position.set(0, 1.66, -hd - 0.26);
    this.sandboxRoomGroup.add(windowBackdrop);

    const windowMat = new THREE.MeshLambertMaterial({
      color: 0xbce9ff,
      transparent: true,
      opacity: 0.22,
      side: THREE.DoubleSide
    });
    const windowMesh = new THREE.Mesh(new THREE.PlaneGeometry(2.68, 1.62), windowMat);
    windowMesh.position.set(0, 1.66, -hd + 0.01);
    addSurface(windowMesh, 'window', 'Panoramic Glass Window', new THREE.Vector3(0, 0, 1), 2.68, 1.62);

    const frameMat = new THREE.MeshLambertMaterial({ color: 0x151a24 });
    const mullionV = new THREE.Mesh(new THREE.BoxGeometry(0.05, 1.66, 0.09), frameMat);
    mullionV.position.set(0, 1.66, -hd + 0.02);
    this.sandboxRoomGroup.add(mullionV);
    const sillBar = new THREE.Mesh(new THREE.BoxGeometry(2.74, 0.06, 0.2), frameMat);
    sillBar.position.set(0, 0.86, -hd + 0.03);
    this.sandboxRoomGroup.add(sillBar);

    // Side & Back Walls
    const leftWall = new THREE.Mesh(new THREE.PlaneGeometry(hd * 2, h), makeWallMat(0xe2e8f2));
    leftWall.rotation.y = Math.PI / 2;
    leftWall.position.set(-hw, h / 2, 0);
    addSurface(leftWall, 'wall', 'West Concrete Wall', new THREE.Vector3(1, 0, 0), hd * 2, h);

    const rightWall = new THREE.Mesh(new THREE.PlaneGeometry(hd * 2, h), makeWallMat(0xe2e8f2));
    rightWall.rotation.y = -Math.PI / 2;
    rightWall.position.set(hw, h / 2, 0);
    addSurface(rightWall, 'wall', 'East Gallery Wall', new THREE.Vector3(-1, 0, 0), hd * 2, h);

    const backWall = new THREE.Mesh(new THREE.PlaneGeometry(hw * 2, h), makeWallMat(0xd9e0ec));
    backWall.rotation.y = Math.PI;
    backWall.position.set(0, h / 2, hd);
    addSurface(backWall, 'wall', 'South Studio Wall', new THREE.Vector3(0, 0, -1), hw * 2, h);

    // Door
    const doorMesh = new THREE.Mesh(
      new THREE.BoxGeometry(0.08, 2.15, 0.96),
      new THREE.MeshLambertMaterial({ color: 0x4b382b })
    );
    doorMesh.position.set(hw - 0.05, 1.075, 1.15);
    addSurface(doorMesh, 'door', 'Timber Studio Door', new THREE.Vector3(-1, 0, 0), 0.96, 2.15);

    // Studio Desk
    const deskTop = new THREE.Mesh(
      new THREE.BoxGeometry(1.65, 0.07, 0.74),
      new THREE.MeshLambertMaterial({ color: 0x5c493a })
    );
    deskTop.position.set(-0.3, 0.75, -hd + 0.52);
    addSurface(deskTop, 'desk', 'Studio Desk', new THREE.Vector3(0, 1, 0), 1.65, 0.74);

    const legGeo = new THREE.BoxGeometry(0.06, 0.72, 0.62);
    [-1.02, 0.42].forEach((lx) => {
      const leg = new THREE.Mesh(legGeo, frameMat);
      leg.position.set(lx, 0.36, -hd + 0.52);
      this.sandboxRoomGroup.add(leg);
    });

    // Lounge Sofa
    const couchMat = new THREE.MeshLambertMaterial({ color: 0x384254 });
    const couchBase = new THREE.Mesh(new THREE.BoxGeometry(0.88, 0.44, 1.85), couchMat);
    couchBase.position.set(-hw + 0.52, 0.22, 0.25);
    addSurface(couchBase, 'couch', 'Lounge Sofa', new THREE.Vector3(1, 0, 0), 1.85, 0.44);

    const couchBack = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.55, 1.85), couchMat);
    couchBack.position.set(-hw + 0.18, 0.62, 0.25);
    this.sandboxRoomGroup.add(couchBack);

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
        color: 0x1b2230,
        pos: [-0.4, 1.04, -hd + 0.4],
        emissive: 0x18384d
      },
      {
        name: 'Amber Desk Lamp',
        geo: new THREE.CylinderGeometry(0.08, 0.11, 0.34, 12),
        color: 0xe39242,
        pos: [0.3, 0.96, -hd + 0.46],
        emissive: 0x804614
      },
      {
        name: 'Ceramic Monolith',
        geo: new THREE.BoxGeometry(0.18, 0.28, 0.18),
        color: 0xd4cec4,
        pos: [-0.95, 0.92, -hd + 0.55]
      },
      {
        name: 'Storage Crate A',
        geo: new THREE.BoxGeometry(0.42, 0.42, 0.42),
        color: 0x485366,
        pos: [hw - 0.52, 0.21, -1.25]
      },
      {
        name: 'Storage Crate B',
        geo: new THREE.BoxGeometry(0.36, 0.36, 0.36),
        color: 0x645446,
        pos: [hw - 0.55, 0.61, -1.28]
      },
      {
        name: 'Sculptural Polyhedron',
        geo: new THREE.DodecahedronGeometry(0.18, 0),
        color: 0x7acde6,
        pos: [1.35, 0.22, -1.65]
      }
    ];

    propConfigs.forEach((cfg) => {
      const mat = new THREE.MeshLambertMaterial({
        color: cfg.color,
        emissive: cfg.emissive ?? 0x000000,
        emissiveIntensity: cfg.emissive ? 0.65 : 0
      });
      const mesh = new THREE.Mesh(cfg.geo, mat);
      mesh.position.set(...cfg.pos);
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

  public findSurfaceByIntent(
    targetType: SemanticSurfaceType,
    camera: THREE.Camera
  ): { surface: RoomSurface; hitPoint: THREE.Vector3; hitNormal: THREE.Vector3 } | null {
    camera.getWorldPosition(_camPos);
    _camDir.set(0, 0, -1).applyQuaternion(camera.quaternion).normalize();

    const candidates = this.surfaces.filter((s) => s.semanticType === targetType);
    const pool = candidates.length > 0 ? candidates : this.surfaces;
    if (pool.length === 0) return null;

    let best = pool[0];
    let bestScore = -Infinity;

    for (let i = 0; i < pool.length; i++) {
      const s = pool[i];
      s.mesh.getWorldPosition(_v1);
      _v2.copy(_v1).sub(_camPos);
      const dist = Math.max(0.2, _v2.length());
      _v2.divideScalar(dist);
      const score = _camDir.dot(_v2) * 2.2 - dist * 0.15;
      if (score > bestScore) {
        bestScore = score;
        best = s;
      }
    }

    _raycaster.set(_camPos, _camDir);
    _raycaster.near = 0.1;
    _raycaster.far = 14;
    const hits = _raycaster.intersectObject(best.mesh, false);
    if (hits.length > 0) {
      const hit = hits[0];
      const normal = hit.face
        ? hit.face.normal.clone().transformDirection(best.mesh.matrixWorld).normalize()
        : best.normal.clone();
      if (normal.dot(_camDir) > 0) normal.negate();
      return { surface: best, hitPoint: hit.point.clone(), hitNormal: normal };
    }

    const worldCenter = new THREE.Vector3();
    best.mesh.getWorldPosition(worldCenter);
    const hitNormal = best.normal.clone();
    if (hitNormal.dot(_camDir) > 0) hitNormal.negate();
    return { surface: best, hitPoint: worldCenter, hitNormal };
  }

  /**
   * Zero-allocation-friendly raycast against cached active destructible surfaces.
   */
  public raycastSurfaces(
    origin: THREE.Vector3,
    direction: THREE.Vector3,
    maxDistance = 14
  ): { surface: RoomSurface; point: THREE.Vector3; normal: THREE.Vector3; distance: number } | null {
    if (this.surfaceMeshesCache.length === 0) return null;

    _v3.copy(direction).normalize();
    _raycaster.set(origin, _v3);
    _raycaster.near = 0.08;
    _raycaster.far = maxDistance;

    const hits = _raycaster.intersectObjects(this.surfaceMeshesCache, false);
    if (hits.length === 0) return null;

    const hit = hits[0];
    const surface = hit.object.userData.surface as RoomSurface | undefined;
    if (!surface) return null;

    const normal = hit.face
      ? hit.face.normal.clone().transformDirection(hit.object.matrixWorld).normalize()
      : surface.normal.clone();
    if (normal.dot(_v3) > 0) normal.negate();

    return {
      surface,
      point: hit.point.clone(),
      normal,
      distance: hit.distance
    };
  }

  public updatePropsPhysics(dt: number, blackHolePos: THREE.Vector3 | null, pullStrength = 0): void {
    const { floorY, height: ceilingY, minX, maxX, minZ, maxZ } = this.roomBounds;

    for (let i = 0; i < this.interactiveProps.length; i++) {
      const prop = this.interactiveProps[i];
      if (blackHolePos && pullStrength > 0) {
        prop.userData.isDynamic = true;
      }
      if (!prop.userData.isDynamic) continue;

      const vel = prop.userData.velocity as THREE.Vector3;
      const angVel = prop.userData.angularVelocity as THREE.Vector3;

      if (blackHolePos && pullStrength > 0) {
        _v1.copy(blackHolePos).sub(prop.position);
        const dist = Math.max(0.18, _v1.length());
        _v1.divideScalar(dist);
        _v2.set(-_v1.z, 0.25, _v1.x).normalize();
        vel.addScaledVector(_v1, pullStrength * dt * (1.8 / Math.max(0.45, dist)));
        vel.addScaledVector(_v2, pullStrength * 0.45 * dt);
        vel.multiplyScalar(0.97);
        prop.scale.multiplyScalar(Math.max(0.02, 1 - dt * 0.35 * Math.min(1, 1.2 / dist)));
      } else {
        vel.y -= 9.2 * dt;
      }

      prop.position.addScaledVector(vel, dt);
      prop.rotation.x += angVel.x * dt;
      prop.rotation.y += angVel.y * dt;
      prop.rotation.z += angVel.z * dt;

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
        if (prop.position.x < minX + 0.2) {
          prop.position.x = minX + 0.2;
          vel.x = Math.abs(vel.x) * 0.5;
        } else if (prop.position.x > maxX - 0.2) {
          prop.position.x = maxX - 0.2;
          vel.x = -Math.abs(vel.x) * 0.5;
        }
        if (prop.position.z < minZ + 0.2) {
          prop.position.z = minZ + 0.2;
          vel.z = Math.abs(vel.z) * 0.5;
        } else if (prop.position.z > maxZ - 0.2) {
          prop.position.z = maxZ - 0.2;
          vel.z = -Math.abs(vel.z) * 0.5;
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
    for (let i = 0; i < this.surfaces.length; i++) {
      const s = this.surfaces[i];
      s.damage = 0;
      s.hitCount = 0;
      s.mesh.visible = true;
    }
    for (let i = 0; i < this.interactiveProps.length; i++) {
      const prop = this.interactiveProps[i];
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
