import * as THREE from 'three';
import type { SoundEngine } from '../audio/SoundEngine';
import type { RoomUnderstanding } from '../xr/RoomUnderstanding';
import type { SpatialAnchorManager } from '../xr/SpatialAnchorManager';
import type { RoomSurface } from '../types/xr';

const MAX_CONCRETE = 160;
const MAX_GLASS = 120;
const MAX_DUST = 72;
const MAX_SPARKS = 120;
const MAX_PROJECTILES = 16;

// Module-level scratch objects (zero per-frame GC allocations)
const _mat4 = new THREE.Matrix4();
const _quat = new THREE.Quaternion();
const _euler = new THREE.Euler();
const _scale = new THREE.Vector3();
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _zeroPos = new THREE.Vector3(0, -100, 0);
const _zeroScale = new THREE.Vector3(0, 0, 0);

interface ProjectileSlot {
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  age: number;
  maxAge: number;
}

interface DebrisSlot {
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  rot: THREE.Vector3;
  angVel: THREE.Vector3;
  scale: THREE.Vector3;
  age: number;
  maxAge: number;
  bounces: number;
  grabbedBy: 'left' | 'right' | null;
  thrownWeapon: boolean;
  radius: number;
}

interface DustSlot {
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  age: number;
  maxAge: number;
  startScale: number;
}

interface SparkSlot {
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  age: number;
  maxAge: number;
  scale: number;
}

interface ShockwaveSlot {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  active: boolean;
  age: number;
  maxAge: number;
  maxScale: number;
}

interface ImpactFlashSlot {
  light: THREE.PointLight;
  age: number;
  maxAge: number;
  peakIntensity: number;
}

interface SecondaryTrickle {
  origin: THREE.Vector3;
  normal: THREE.Vector3;
  isGlass: boolean;
  isCeiling: boolean;
  remaining: number;
  timer: number;
}

interface ManagedSliceMat {
  mat: THREE.ShaderMaterial;
  createdAt: number;
}

function createGlassCrackTexture(seedOffset: number): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const cx = size / 2;
  const cy = size / 2;

  ctx.clearRect(0, 0, size, size);

  const centerGrad = ctx.createRadialGradient(cx, cy, 2, cx, cy, 78);
  centerGrad.addColorStop(0, 'rgba(242, 252, 255, 0.94)');
  centerGrad.addColorStop(0.28, 'rgba(175, 234, 255, 0.42)');
  centerGrad.addColorStop(1, 'rgba(175, 234, 255, 0.0)');
  ctx.fillStyle = centerGrad;
  ctx.beginPath();
  ctx.arc(cx, cy, 78, 0, Math.PI * 2);
  ctx.fill();

  const rays = 16 + (seedOffset % 3);
  const rayAngles: number[] = [];
  for (let i = 0; i < rays; i++) {
    const angle = (i / rays) * Math.PI * 2 + (Math.random() - 0.5) * 0.22;
    rayAngles.push(angle);
    const maxLen = 148 + Math.random() * 94;

    ctx.strokeStyle = i % 3 === 0 ? 'rgba(255, 255, 255, 0.96)' : 'rgba(195, 242, 255, 0.82)';
    ctx.lineWidth = i % 3 === 0 ? 2.6 : 1.4;
    ctx.beginPath();
    ctx.moveTo(cx, cy);

    const segs = 6;
    for (let s = 1; s <= segs; s++) {
      const t = s / segs;
      const jitter = (Math.random() - 0.5) * 0.13;
      ctx.lineTo(
        cx + Math.cos(angle + jitter) * (maxLen * t),
        cy + Math.sin(angle + jitter) * (maxLen * t)
      );
    }
    ctx.stroke();
  }

  rayAngles.sort((a, b) => a - b);
  const ringRadii = [30, 60, 100, 146, 190];
  ctx.lineWidth = 1.3;
  for (const r of ringRadii) {
    ctx.strokeStyle = `rgba(225, 250, 255, ${0.76 - r / 330})`;
    for (let i = 0; i < rayAngles.length; i++) {
      if (Math.random() < 0.2) continue;
      const a1 = rayAngles[i];
      const a2 = rayAngles[(i + 1) % rayAngles.length];
      const r1 = r + (Math.random() - 0.5) * 9;
      const r2 = r + (Math.random() - 0.5) * 9;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a1) * r1, cy + Math.sin(a1) * r1);
      ctx.lineTo(cx + Math.cos(a2) * r2, cy + Math.sin(a2) * r2);
      ctx.stroke();
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Clean Stylized Pitch-Black Surface Impact / Scorch Spot Shader (ZERO wireframe
 * or rebar mesh grid!):
 * Renders a crisp charred black blast spot with organic jagged anime crater edges,
 * radiating ink fracture veins, soft fading soot halo, and subtle cooling embers
 * directly on floors, walls, mountains, and buildings.
 */
function createParallaxBreachMaterial(isCeilingSkyRift: boolean): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    uniforms: {
      uTime: { value: 0 },
      uSeed: { value: Math.random() * 100 },
      uIsCeiling: { value: isCeilingSkyRift ? 1.0 : 0.0 },
      uAge: { value: 0.0 }
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying vec3 vWorldTangent;
      varying vec3 vWorldBitangent;

      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        mat3 nMat = mat3(modelMatrix);
        vWorldNormal = normalize(nMat * normal);
        vWorldTangent = normalize(nMat * vec3(1.0, 0.0, 0.0));
        vWorldBitangent = normalize(nMat * vec3(0.0, 1.0, 0.0));
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uSeed;
      uniform float uIsCeiling;
      uniform float uAge;

      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying vec3 vWorldTangent;
      varying vec3 vWorldBitangent;

      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
      }

      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash(i + vec2(0.0, 0.0)), hash(i + vec2(1.0, 0.0)), u.x),
          mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }

      void main() {
        vec2 p = vUv * 2.0 - 1.0;
        float angle = atan(p.y, p.x);
        float dist = length(p);

        // Organic jagged anime scorch silhouette
        float jag =
          0.13 * sin(angle * 7.0 + uSeed) +
          0.075 * cos(angle * 13.0 - uSeed * 1.6) +
          0.045 * sin(angle * 21.0 + uSeed * 0.7);
        float coreRadius = 0.56 + jag * 0.85;
        float sootRadius = 0.86 + jag * 0.5;

        if (dist > sootRadius + 0.12) discard;

        // Clean Room-AR ceiling rift (smooth starfield without any grid bars)
        if (uIsCeiling > 0.5 && dist < coreRadius) {
          vec3 viewDir = normalize(vWorldPos - cameraPosition);
          float vn = max(0.25, abs(dot(viewDir, vWorldNormal)));
          vec2 parallax = vec2(dot(viewDir, vWorldTangent), dot(viewDir, vWorldBitangent)) / vn;
          vec2 skyUv = p + parallax * 0.55;
          float neb = noise(skyUv * 3.8 + vec2(uTime * 0.04, -uTime * 0.03));
          vec3 sky = mix(vec3(0.015, 0.02, 0.055), vec3(0.08, 0.22, 0.36), neb);
          vec2 starGrid = floor((skyUv + 4.0) * 30.0);
          float star = step(0.965, hash(starGrid)) * (0.65 + 0.35 * sin(uTime * 3.0 + hash(starGrid) * 20.0));
          sky += vec3(0.95, 0.98, 1.0) * star;
          gl_FragColor = vec4(sky, 0.98);
          return;
        }

        // Solid pitch-black stylized blast spot core (NO rebar, NO wireframe, NO grid mesh!)
        float grain = noise(p * 11.0 + uSeed);
        float innerSpot = 1.0 - smoothstep(coreRadius - 0.05, coreRadius + 0.04, dist);

        // Crisp radial manga fracture fissures extending subtly outside the black blast spot
        float fissureWave = abs(sin(angle * 8.0 + uSeed + noise(p * 6.0) * 1.4));
        float fissures = smoothstep(0.94, 0.995, fissureWave) * (1.0 - smoothstep(coreRadius * 0.85, sootRadius, dist));

        // Soft charcoal soot ring fading smoothly to 0 alpha
        float sootHalo = (1.0 - smoothstep(coreRadius * 0.72, sootRadius, dist)) * (0.34 + grain * 0.22);

        // Brief warm ember kiss on the outer charred lip that cools quickly to pure black
        float cool = exp(-uAge * 1.6);
        float rimBand = smoothstep(coreRadius - 0.14, coreRadius, dist) * (1.0 - smoothstep(coreRadius, coreRadius + 0.08, dist));

        vec3 pitchBlack = vec3(0.018, 0.020, 0.026);
        vec3 sootDark = vec3(0.055, 0.058, 0.070);
        vec3 ember = vec3(0.95, 0.42, 0.14) * cool * rimBand * 0.55;

        vec3 col = mix(sootDark, pitchBlack, clamp(innerSpot + fissures, 0.0, 1.0)) + ember;
        float alpha = clamp(innerSpot * 0.96 + fissures * 0.86 + sootHalo, 0.0, 0.96);
        if (alpha < 0.015) discard;

        gl_FragColor = vec4(col, alpha);
      }
    `
  });
}

/**
 * Custom GLSL Tapered Straight Dimensional Slice Shader:
 * Renders a razor-straight, needle-tapered sword-wind split seamlessly across
 * any wall, window, or ceiling — with stereoscopic parallax depth inside the
 * cut and a luminous white-cyan ionized plasma rim that cools organically!
 */
function createStraightSliceSeamMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uAge: { value: 0 },
      uTime: { value: 0 },
      uSeed: { value: Math.random() * 50 }
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying vec3 vWorldTangent;
      varying vec3 vWorldBitangent;

      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        mat3 nMat = mat3(modelMatrix);
        vWorldNormal = normalize(nMat * normal);
        vWorldTangent = normalize(nMat * vec3(1.0, 0.0, 0.0));
        vWorldBitangent = normalize(nMat * vec3(0.0, 1.0, 0.0));
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uAge;
      uniform float uTime;
      uniform float uSeed;

      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying vec3 vWorldTangent;
      varying vec3 vWorldBitangent;

      void main() {
        // x along straight slice [-1..1], y across seam [-1..1]
        float x = vUv.x * 2.0 - 1.0;
        float y = vUv.y * 2.0 - 1.0;

        // Perfectly straight razor profile tapering smoothly to needle points at x = +/- 1
        float lengthMask = smoothstep(1.0, 0.05, abs(x));
        float taper = pow(max(0.0, 1.0 - x * x), 0.72);
        if (taper < 0.01) discard;

        // Subtle high-frequency crystalline micro-chip along cut edge (kept razor-straight!)
        float microChip = 0.025 * sin(x * 46.0 + uSeed) * taper;
        float distFromCenter = abs(y + microChip);

        // Open deep cut split width vs glowing ionized bevel rim
        float splitHalfW = 0.14 * taper;
        float glowHalfW = 0.56 * taper;

        if (distFromCenter > glowHalfW) discard;

        // Per-eye stereoscopic parallax inside the thin straight split!
        vec3 viewDir = normalize(vWorldPos - cameraPosition);
        float vn = max(0.28, abs(dot(viewDir, vWorldNormal)));
        vec2 parallax = vec2(
          dot(viewDir, vWorldTangent),
          dot(viewDir, vWorldBitangent)
        ) / vn;

        // Heat cools organically from blinding white-cyan -> glacier cyan -> ember silver
        float heat = exp(-uAge * 0.75);
        float warmResidual = exp(-uAge * 0.16);

        // Inner dark straight dimensional void split
        if (distFromCenter < splitHalfW) {
          float innerWall = smoothstep(0.0, splitHalfW, distFromCenter);
          // Parallax interior shimmer
          float depthStreak = 0.5 + 0.5 * sin((x + parallax.x * 0.45) * 18.0 - uTime * 2.0);
          vec3 voidCol = mix(vec3(0.015, 0.022, 0.036), vec3(0.08, 0.18, 0.24), innerWall * 0.65);
          voidCol += vec3(0.65, 0.96, 1.0) * (heat * 0.85 + innerWall * 0.25 * depthStreak * warmResidual);
          gl_FragColor = vec4(voidCol, 0.99);
          return;
        }

        // Outer glowing razor rim tapering smoothly to transparent
        float rimT = (distFromCenter - splitHalfW) / max(0.001, glowHalfW - splitHalfW);
        float sharpLip = exp(-rimT * 5.2);
        float aura = pow(max(0.0, 1.0 - rimT), 2.4);

        vec3 hotCore = vec3(0.95, 1.0, 1.0);
        vec3 cyanEdge = vec3(0.32, 0.94, 1.0);
        vec3 cooledEdge = vec3(0.75, 0.46, 0.24);

        vec3 edgeColor = mix(cooledEdge, cyanEdge, clamp(heat * 1.4 + 0.25, 0.0, 1.0));
        edgeColor = mix(edgeColor, hotCore, sharpLip * (0.45 + heat * 0.55));

        float alpha = (sharpLip * (0.65 + heat * 0.35) + aura * (0.14 + heat * 0.55)) * lengthMask;
        if (alpha < 0.01) discard;
        gl_FragColor = vec4(edgeColor, clamp(alpha, 0.0, 1.0));
      }
    `
  });
}

/**
 * High-Performance, Zero-Lag GPU-Instanced Semantic Destruction Engine:
 * - Renders ALL concrete rubble, glass shards, dust plumes, glowing sparks, and
 *   kinetic projectiles across just 5 InstancedMesh draw calls total!
 * - Zero runtime MeshPhysicalMaterial or canvas stalls — pre-warmed shaders &
 *   cached crack textures make every shot, shatter, and straight slice feel
 *   instantaneous and real-time at 90Hz on Meta Quest 3.
 * - Features dynamic impact flash PointLights, expanding surface shockwave rings,
 *   real-time secondary crumbling rubble trickles, throwable debris that shatters
 *   surfaces on impact, and razor-straight parallax dimensional slice seams!
 */
export class DestructionSystem {
  public readonly effectsGroup = new THREE.Group();

  // GPU-Instanced pools (1 draw call each!)
  private concreteInst: THREE.InstancedMesh;
  private glassInst: THREE.InstancedMesh;
  private dustInst: THREE.InstancedMesh;
  private sparkInst: THREE.InstancedMesh;
  private projectileInst: THREE.InstancedMesh;

  private concreteSlots: DebrisSlot[] = [];
  private glassSlots: DebrisSlot[] = [];
  private dustSlots: DustSlot[] = [];
  private sparkSlots: SparkSlot[] = [];
  private projectileSlots: ProjectileSlot[] = [];

  private shockwaves: ShockwaveSlot[] = [];
  private impactFlashes: ImpactFlashSlot[] = [];
  private trickles: SecondaryTrickle[] = [];

  // Anchored surface fractures & straight slice seams
  private breaches: THREE.Object3D[] = [];
  private breachMaterials: THREE.ShaderMaterial[] = [];
  private sliceMaterials: ManagedSliceMat[] = [];

  // Pre-warmed templates & textures
  private glassCrackTextures: THREE.CanvasTexture[];
  private wallBreachTemplate: THREE.ShaderMaterial;
  private ceilingBreachTemplate: THREE.ShaderMaterial;
  private straightSliceTemplate: THREE.ShaderMaterial;
  private sharedPlaneGeo = new THREE.PlaneGeometry(1, 1);

  private grabbedSlot: Record<'left' | 'right', { pool: 'concrete' | 'glass'; index: number } | null> = {
    left: null,
    right: null
  };
  private grabbedProp: Record<'left' | 'right', THREE.Mesh | null> = {
    left: null,
    right: null
  };

  private concreteCursor = 0;
  private glassCursor = 0;
  private dustCursor = 0;
  private sparkCursor = 0;
  private projCursor = 0;
  private flashCursor = 0;
  private totalHits = 0;

  constructor(
    scene: THREE.Scene,
    private readonly room: RoomUnderstanding,
    private readonly anchors: SpatialAnchorManager,
    private readonly sound: SoundEngine
  ) {
    this.effectsGroup.name = 'DestroyXR_Destruction';
    scene.add(this.effectsGroup);

    // Pre-generate 3 glass fracture variants once at startup (zero hit-time stalls)
    this.glassCrackTextures = [
      createGlassCrackTexture(0),
      createGlassCrackTexture(1),
      createGlassCrackTexture(2)
    ];

    // Pre-build reusable shader templates
    this.wallBreachTemplate = createParallaxBreachMaterial(false);
    this.ceilingBreachTemplate = createParallaxBreachMaterial(true);
    this.straightSliceTemplate = createStraightSliceSeamMaterial();

    // 1. Concrete / Plaster Rubble Pool (1 draw call)
    const concreteGeo = new THREE.DodecahedronGeometry(0.062, 0);
    const concreteMat = new THREE.MeshLambertMaterial({ color: 0xffffff });
    this.concreteInst = new THREE.InstancedMesh(concreteGeo, concreteMat, MAX_CONCRETE);
    this.concreteInst.frustumCulled = false;
    const rubblePalette = [new THREE.Color(0x525968), new THREE.Color(0x6c5a4a), new THREE.Color(0x414754)];
    for (let i = 0; i < MAX_CONCRETE; i++) {
      this.concreteInst.setColorAt(i, rubblePalette[i % rubblePalette.length]);
      this.concreteSlots.push(this.createEmptyDebrisSlot());
      this.hideInstance(this.concreteInst, i);
    }
    this.concreteInst.instanceMatrix.needsUpdate = true;
    if (this.concreteInst.instanceColor) this.concreteInst.instanceColor.needsUpdate = true;
    this.effectsGroup.add(this.concreteInst);

    // 2. Refractive Glass Shards Pool (1 draw call — crisp additive/transparent tint, NO MeshPhysicalMaterial lag!)
    const glassGeo = new THREE.TetrahedronGeometry(0.068, 0);
    const glassMat = new THREE.MeshBasicMaterial({
      color: 0xdaf7ff,
      transparent: true,
      opacity: 0.78,
      side: THREE.DoubleSide
    });
    this.glassInst = new THREE.InstancedMesh(glassGeo, glassMat, MAX_GLASS);
    this.glassInst.frustumCulled = false;
    const glassPalette = [new THREE.Color(0xe6fbff), new THREE.Color(0x9ce9ff), new THREE.Color(0xc8f4ff)];
    for (let i = 0; i < MAX_GLASS; i++) {
      this.glassInst.setColorAt(i, glassPalette[i % glassPalette.length]);
      this.glassSlots.push(this.createEmptyDebrisSlot());
      this.hideInstance(this.glassInst, i);
    }
    this.glassInst.instanceMatrix.needsUpdate = true;
    if (this.glassInst.instanceColor) this.glassInst.instanceColor.needsUpdate = true;
    this.effectsGroup.add(this.glassInst);

    // 3. Dust / Smoke Puffs Pool (1 draw call)
    const dustGeo = new THREE.IcosahedronGeometry(0.11, 0);
    const dustMat = new THREE.MeshBasicMaterial({
      color: 0x9aa4b2,
      transparent: true,
      opacity: 0.26,
      depthWrite: false
    });
    this.dustInst = new THREE.InstancedMesh(dustGeo, dustMat, MAX_DUST);
    this.dustInst.frustumCulled = false;
    for (let i = 0; i < MAX_DUST; i++) {
      this.dustSlots.push({
        active: false,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        age: 0,
        maxAge: 1,
        startScale: 1
      });
      this.hideInstance(this.dustInst, i);
    }
    this.dustInst.instanceMatrix.needsUpdate = true;
    this.effectsGroup.add(this.dustInst);

    // 4. Impact Sparks Pool (1 draw call — ember amber, glass white, cyan slice sparks!)
    const sparkGeo = new THREE.OctahedronGeometry(0.022, 0);
    const sparkMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    });
    this.sparkInst = new THREE.InstancedMesh(sparkGeo, sparkMat, MAX_SPARKS);
    this.sparkInst.frustumCulled = false;
    for (let i = 0; i < MAX_SPARKS; i++) {
      this.sparkInst.setColorAt(i, new THREE.Color(0xffc978));
      this.sparkSlots.push({
        active: false,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        age: 0,
        maxAge: 0.5,
        scale: 1
      });
      this.hideInstance(this.sparkInst, i);
    }
    this.sparkInst.instanceMatrix.needsUpdate = true;
    if (this.sparkInst.instanceColor) this.sparkInst.instanceColor.needsUpdate = true;
    this.effectsGroup.add(this.sparkInst);

    // 5. Kinetic Pulse Projectiles Pool (1 draw call)
    const projGeo = new THREE.SphereGeometry(0.042, 10, 10);
    const projMat = new THREE.MeshBasicMaterial({
      color: 0xffd082,
      transparent: true,
      opacity: 0.96
    });
    this.projectileInst = new THREE.InstancedMesh(projGeo, projMat, MAX_PROJECTILES);
    this.projectileInst.frustumCulled = false;
    for (let i = 0; i < MAX_PROJECTILES; i++) {
      this.projectileSlots.push({
        active: false,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        age: 0,
        maxAge: 2
      });
      this.hideInstance(this.projectileInst, i);
    }
    this.projectileInst.instanceMatrix.needsUpdate = true;
    this.effectsGroup.add(this.projectileInst);

    // 6. Pooled Dynamic Impact Flash PointLights (instant real-time wall lighting flash!)
    for (let i = 0; i < 2; i++) {
      const light = new THREE.PointLight(0xffb454, 0, 5.5, 1.5);
      this.effectsGroup.add(light);
      this.impactFlashes.push({ light, age: 1, maxAge: 0.24, peakIntensity: 4.5 });
    }
  }

  /**
   * Pre-compiles black-blast & straight-slice shaders off-camera at startup so the
   * very first impact has ZERO frame-drop stutter!
   */
  public warmUp(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera): void {
    const dummies = [
      new THREE.Mesh(this.sharedPlaneGeo, this.wallBreachTemplate),
      new THREE.Mesh(this.sharedPlaneGeo, this.ceilingBreachTemplate),
      new THREE.Mesh(this.sharedPlaneGeo, this.straightSliceTemplate)
    ];
    dummies.forEach((m) => {
      m.position.set(0, -40, 0);
      m.scale.setScalar(0.01);
      scene.add(m);
    });
    renderer.compile(scene, camera);
    dummies.forEach((m) => scene.remove(m));
  }

  private createEmptyDebrisSlot(): DebrisSlot {
    return {
      active: false,
      pos: new THREE.Vector3(),
      vel: new THREE.Vector3(),
      rot: new THREE.Vector3(),
      angVel: new THREE.Vector3(),
      scale: new THREE.Vector3(1, 1, 1),
      age: 0,
      maxAge: 22,
      bounces: 0,
      grabbedBy: null,
      thrownWeapon: false,
      radius: 0.05
    };
  }

  private hideInstance(inst: THREE.InstancedMesh, idx: number): void {
    _quat.identity();
    _mat4.compose(_zeroPos, _quat, _zeroScale);
    inst.setMatrixAt(idx, _mat4);
  }

  public getTotalDestructionCount(): number {
    return this.totalHits;
  }

  public fireProjectile(origin: THREE.Vector3, direction: THREE.Vector3): void {
    const slot = this.projectileSlots[this.projCursor];
    this.projCursor = (this.projCursor + 1) % MAX_PROJECTILES;

    slot.active = true;
    slot.pos.copy(origin);
    slot.vel.copy(direction).normalize().multiplyScalar(17.5);
    slot.age = 0;
    slot.maxAge = 2.0;

    this.triggerImpactFlash(origin, 0xffbe66, 2.2, 0.12);
    this.sound.playShot(origin);
  }

  private triggerImpactFlash(
    pos: THREE.Vector3,
    colorHex: number,
    intensity = 4.6,
    duration = 0.24
  ): void {
    const flash = this.impactFlashes[this.flashCursor];
    this.flashCursor = (this.flashCursor + 1) % this.impactFlashes.length;
    flash.light.position.copy(pos);
    flash.light.color.setHex(colorHex);
    flash.light.intensity = intensity;
    flash.peakIntensity = intensity;
    flash.age = 0;
    flash.maxAge = duration;
  }

  /**
   * Emits bright anime slice sparks, flying chips, and slash audio WITHOUT
   * leaving floating quads on dynamic 3D blocks that split & fly apart.
   */
  public spawnSliceSparkBurst(
    pos: THREE.Vector3,
    normal: THREE.Vector3,
    tangentCut: THREE.Vector3,
    length = 1.6
  ): void {
    const burstPoints = [-0.36, 0, 0.36];
    for (const frac of burstPoints) {
      const bp = pos.clone().addScaledVector(tangentCut, frac * length);
      this.spawnSparkBurst(bp, normal, 8, 0x8efaff);
    }
    this.spawnDebrisBurst(pos, normal, 10, false, false);
    this.spawnDustBurst(pos, normal, 4);
    this.triggerImpactFlash(pos.clone().addScaledVector(normal, 0.25), 0x7ef8ff, 4.4, 0.18);
    this.sound.playWallBlast(pos);
  }

  /**
   * Places a clean pitch-black charred blast spot on any static surface
   * (floor, grass meadow, road, room wall) — zero mesh/wireframe artifacts!
   */
  public spawnBlackSurfaceSpot(pos: THREE.Vector3, normal: THREE.Vector3, radius = 0.72): void {
    const n = normal.clone().normalize();
    const spawnPos = pos.clone().addScaledVector(n, 0.02 + (this.totalHits % 6) * 0.002);
    this.spawnParallaxBreach(spawnPos, n, radius, false);
  }

  /**
   * Real-time semantic surface destruction: clean pitch-black blast spots on
   * floors/static surfaces (NO rebar wireframe mesh, NO flat rings!) + rich
   * GPU-instanced debris, sparks, dust puffs, and secondary crumbling rubble.
   */
  public damageSurface(
    surface: RoomSurface,
    hitPoint: THREE.Vector3,
    hitNormal: THREE.Vector3,
    intensity = 1.0
  ): void {
    this.totalHits++;
    surface.hitCount++;
    surface.damage = Math.min(1, surface.damage + 0.28 * intensity);

    const normal = hitNormal.clone().normalize();
    const spawnPos = hitPoint.clone().addScaledVector(normal, 0.02 + (surface.hitCount % 5) * 0.002);
    const isDynamicIslandBlock = Boolean(surface.mesh.userData.islandBlock);

    if (surface.semanticType === 'window' && !isDynamicIslandBlock) {
      this.spawnWindowCrack(spawnPos, normal, intensity);
      if (surface.hitCount >= 2) {
        this.spawnParallaxBreach(spawnPos, normal, 0.42 * intensity, false);
      }
      this.spawnDebrisBurst(spawnPos, normal, Math.round(18 * intensity), true, false);
      this.spawnSparkBurst(spawnPos, normal, 16, 0xb8f5ff);
      this.triggerImpactFlash(spawnPos.clone().addScaledVector(normal, 0.25), 0xa8f2ff, 4.2, 0.2);
      this.queueTrickle(spawnPos, normal, true, false, 6);
      this.sound.playGlassCrack(hitPoint);
    } else if (surface.semanticType === 'ceiling' && !isDynamicIslandBlock) {
      this.spawnParallaxBreach(spawnPos, normal, 0.78 * intensity, true);
      this.spawnDebrisBurst(spawnPos, new THREE.Vector3(0, -1, 0), Math.round(20 * intensity), false, true);
      this.spawnDustBurst(spawnPos, new THREE.Vector3(0, -1, 0), 9);
      this.spawnSparkBurst(spawnPos, new THREE.Vector3(0, -1, 0), 14, 0xffd182);
      this.triggerImpactFlash(spawnPos.clone().add(new THREE.Vector3(0, -0.3, 0)), 0xffc872, 4.8, 0.24);
      this.queueTrickle(spawnPos, new THREE.Vector3(0, -1, 0), false, true, 10);
      this.sound.playCeilingCollapse(hitPoint);
    } else if (surface.semanticType === 'furniture' && surface.mesh.userData.isProp) {
      const impulse = normal.clone().negate().multiplyScalar(5.4 * intensity);
      impulse.y += 2.8;
      this.room.impulseProp(surface.mesh, impulse);
      this.spawnDebrisBurst(spawnPos, normal, 12, false, false);
      this.spawnSparkBurst(spawnPos, normal, 14, 0xffb85c);
      this.triggerImpactFlash(spawnPos, 0xffb04f, 3.8, 0.18);
      this.sound.playWallBlast(hitPoint);
    } else {
      // On floors & static walls -> clean pitch-black anime scorch blast spot + debris!
      // On moving/exploding Anime Island blocks -> pure debris + sparks + ground scorch (zero floating quads!)
      if (!isDynamicIslandBlock) {
        const radius = (surface.semanticType === 'floor' ? 0.72 : 0.64) * intensity;
        this.spawnParallaxBreach(spawnPos, normal, radius, false);
      } else {
        const groundSpot = new THREE.Vector3(hitPoint.x, 0.024, hitPoint.z);
        this.spawnParallaxBreach(groundSpot, new THREE.Vector3(0, 1, 0), 0.78 * intensity, false);
      }
      this.spawnDebrisBurst(spawnPos, normal, Math.round(20 * intensity), false, false);
      this.spawnDustBurst(spawnPos, normal, 10);
      this.spawnSparkBurst(spawnPos, normal, 18, 0xffa84c);
      this.triggerImpactFlash(spawnPos.clone().addScaledVector(normal, 0.25), 0xff9f40, 4.6, 0.22);
      this.queueTrickle(spawnPos, normal, false, false, 6);
      this.sound.playWallBlast(hitPoint);
    }
  }

  /**
   * Razor-Straight Wind Slice Cut Seam for static surfaces (Room AR walls & ground).
   */
  public applyWindSlashCut(
    surface: RoomSurface,
    hitPoint: THREE.Vector3,
    hitNormal: THREE.Vector3,
    cutPlaneNormal: THREE.Vector3,
    fallbackTangent: THREE.Vector3,
    sliceLength = 1.95
  ): void {
    this.totalHits++;
    surface.hitCount++;
    surface.damage = Math.min(1, surface.damage + 0.44);

    const normal = hitNormal.clone().normalize();
    const pos = hitPoint.clone().addScaledVector(normal, 0.02 + (surface.hitCount % 4) * 0.002);

    const tangentCut = new THREE.Vector3().crossVectors(cutPlaneNormal, normal);
    if (tangentCut.lengthSq() < 0.004) {
      tangentCut.copy(fallbackTangent).addScaledVector(normal, -fallbackTangent.dot(normal));
      if (tangentCut.lengthSq() < 0.001) {
        tangentCut.set(1, 0, 0).cross(normal);
        if (tangentCut.lengthSq() < 0.001) tangentCut.set(0, 1, 0);
      }
    }
    tangentCut.normalize();
    const bitangent = new THREE.Vector3().crossVectors(normal, tangentCut).normalize();

    const sliceMat = this.straightSliceTemplate.clone();
    sliceMat.uniforms = {
      uAge: { value: 0 },
      uTime: { value: 0 },
      uSeed: { value: Math.random() * 50 }
    };

    const clampedLen = Math.min(sliceLength, Math.max(1.2, Math.max(surface.width, surface.height) * 0.92));
    const sliceMesh = new THREE.Mesh(this.sharedPlaneGeo, sliceMat);
    sliceMesh.scale.set(clampedLen, 0.22, 1);
    sliceMesh.position.copy(pos);
    const basis = new THREE.Matrix4().makeBasis(tangentCut, bitangent, normal);
    sliceMesh.quaternion.setFromRotationMatrix(basis);

    this.pushDecalMesh(sliceMesh);
    this.sliceMaterials.push({ mat: sliceMat, createdAt: performance.now() * 0.001 });
    this.anchors.anchorObject(sliceMesh, 'slash-scar', false, true);

    const burstPoints = [-0.36, 0, 0.36];
    for (const frac of burstPoints) {
      const bp = pos.clone().addScaledVector(tangentCut, frac * clampedLen);
      this.spawnSparkBurst(bp, normal, 7, 0x8efaff);
    }

    this.triggerImpactFlash(pos.clone().addScaledVector(normal, 0.28), 0x7ef8ff, 4.8, 0.2);

    if (surface.semanticType === 'window') {
      this.spawnWindowCrack(pos, normal, 1.15);
      this.spawnDebrisBurst(pos, normal, 20, true, false);
      this.queueTrickle(pos, normal, true, false, 6);
      this.sound.playGlassCrack(hitPoint);
    } else if (surface.semanticType === 'ceiling') {
      this.spawnDebrisBurst(pos, new THREE.Vector3(0, -1, 0), 18, false, true);
      this.queueTrickle(pos, new THREE.Vector3(0, -1, 0), false, true, 7);
      this.sound.playCeilingCollapse(hitPoint);
    } else {
      this.spawnDebrisBurst(pos, normal, 16, false, false);
      this.spawnDustBurst(pos, normal, 6);
      if (surface.mesh.userData.isProp) {
        this.room.impulseProp(
          surface.mesh,
          normal.clone().multiplyScalar(6.0).add(new THREE.Vector3(0, 3.4, 0))
        );
      }
      this.sound.playWallBlast(hitPoint);
    }
  }

  private pushDecalMesh(mesh: THREE.Mesh): void {
    this.effectsGroup.add(mesh);
    this.breaches.push(mesh);
    // Strict Quest 3 decal budget cap (recycle oldest scorch/scar cleanly)
    if (this.breaches.length > 48) {
      const oldest = this.breaches.shift();
      if (oldest) {
        this.anchors.removeAnchorForObject(oldest);
        this.effectsGroup.remove(oldest);
        if (oldest instanceof THREE.Mesh && oldest.material instanceof THREE.Material) {
          oldest.material.dispose();
        }
      }
    }
  }

  private queueTrickle(
    origin: THREE.Vector3,
    normal: THREE.Vector3,
    isGlass: boolean,
    isCeiling: boolean,
    count: number
  ): void {
    this.trickles.push({
      origin: origin.clone(),
      normal: normal.clone(),
      isGlass,
      isCeiling,
      remaining: count,
      timer: 0.1
    });
  }

  private spawnWindowCrack(pos: THREE.Vector3, normal: THREE.Vector3, scale: number): void {
    const size = (0.86 + Math.random() * 0.32) * scale;
    const tex = this.glassCrackTextures[this.totalHits % this.glassCrackTextures.length];
    const mat = new THREE.MeshBasicMaterial({
      map: tex,
      transparent: true,
      opacity: 0.94,
      depthWrite: false,
      side: THREE.DoubleSide
    });
    const crack = new THREE.Mesh(this.sharedPlaneGeo, mat);
    crack.scale.set(size, size, 1);
    crack.position.copy(pos);
    crack.lookAt(pos.clone().add(normal));
    crack.rotateZ(Math.random() * Math.PI * 2);

    this.pushDecalMesh(crack);
    this.anchors.anchorObject(crack, 'window-crack', false, true);
  }

  private spawnParallaxBreach(
    pos: THREE.Vector3,
    normal: THREE.Vector3,
    radius: number,
    isCeiling: boolean
  ): void {
    const template = isCeiling ? this.ceilingBreachTemplate : this.wallBreachTemplate;
    const mat = template.clone();
    mat.uniforms = {
      uTime: { value: 0 },
      uSeed: { value: Math.random() * 100 },
      uIsCeiling: { value: isCeiling ? 1.0 : 0.0 },
      uAge: { value: 0.0 }
    };
    const size = radius * 2.25;
    const mesh = new THREE.Mesh(this.sharedPlaneGeo, mat);
    mesh.scale.set(size, size, 1);
    mesh.position.copy(pos);
    mesh.lookAt(pos.clone().add(normal));
    mesh.rotateZ(Math.random() * Math.PI * 2);

    this.pushDecalMesh(mesh);
    this.breachMaterials.push(mat);
    if (this.breachMaterials.length > 48) {
      this.breachMaterials.shift();
    }
    this.anchors.anchorObject(mesh, 'breach', false, true);
  }

  private spawnDebrisBurst(
    origin: THREE.Vector3,
    normal: THREE.Vector3,
    count: number,
    isGlass: boolean,
    isCeilingSlab: boolean
  ): void {
    const slots = isGlass ? this.glassSlots : this.concreteSlots;
    const maxLen = isGlass ? MAX_GLASS : MAX_CONCRETE;

    for (let i = 0; i < count; i++) {
      const idx = isGlass
        ? (this.glassCursor = (this.glassCursor + 1) % maxLen)
        : (this.concreteCursor = (this.concreteCursor + 1) % maxLen);
      const d = slots[idx];

      const s = isGlass
        ? 0.55 + Math.random() * 1.15
        : isCeilingSlab
          ? 0.85 + Math.random() * 1.35
          : 0.62 + Math.random() * 1.15;

      d.active = true;
      d.grabbedBy = null;
      d.thrownWeapon = false;
      d.age = 0;
      d.maxAge = 20;
      d.bounces = 0;
      d.radius = 0.052 * s;
      d.pos.set(
        origin.x + (Math.random() - 0.5) * 0.3,
        origin.y + (Math.random() - 0.5) * 0.3,
        origin.z + (Math.random() - 0.5) * 0.3
      );
      d.scale.set(
        s * (0.68 + Math.random() * 0.65),
        s * (isGlass ? 0.22 : 0.65 + Math.random() * 0.65),
        s * (0.68 + Math.random() * 0.65)
      );
      d.rot.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
      d.angVel.set(
        (Math.random() - 0.5) * 11,
        (Math.random() - 0.5) * 11,
        (Math.random() - 0.5) * 11
      );

      const speed = isCeilingSlab ? 1.2 + Math.random() * 2.1 : 2.5 + Math.random() * 3.8;
      d.vel.set(
        normal.x * speed + (Math.random() - 0.5) * 2.5,
        normal.y * speed + (Math.random() - 0.25) * 2.2,
        normal.z * speed + (Math.random() - 0.5) * 2.5
      );
    }
  }

  private spawnDustBurst(origin: THREE.Vector3, normal: THREE.Vector3, count: number): void {
    for (let i = 0; i < count; i++) {
      const d = this.dustSlots[this.dustCursor];
      this.dustCursor = (this.dustCursor + 1) % MAX_DUST;

      d.active = true;
      d.age = 0;
      d.maxAge = 1.05 + Math.random() * 0.5;
      d.startScale = 0.65 + Math.random() * 0.85;
      d.pos.set(
        origin.x + normal.x * (0.08 + Math.random() * 0.14),
        origin.y + normal.y * (0.08 + Math.random() * 0.14),
        origin.z + normal.z * (0.08 + Math.random() * 0.14)
      );
      d.vel.set(
        normal.x * (0.6 + Math.random() * 1.1) + (Math.random() - 0.5) * 0.85,
        normal.y * (0.6 + Math.random() * 1.1) + 0.25 + Math.random() * 0.4,
        normal.z * (0.6 + Math.random() * 1.1) + (Math.random() - 0.5) * 0.85
      );
    }
  }

  private spawnSparkBurst(
    origin: THREE.Vector3,
    normal: THREE.Vector3,
    count: number,
    colorHex: number
  ): void {
    const col = new THREE.Color(colorHex);
    let colorDirty = false;

    for (let i = 0; i < count; i++) {
      const idx = this.sparkCursor;
      this.sparkCursor = (this.sparkCursor + 1) % MAX_SPARKS;
      const s = this.sparkSlots[idx];

      s.active = true;
      s.age = 0;
      s.maxAge = 0.34 + Math.random() * 0.28;
      s.scale = 0.65 + Math.random() * 1.1;
      s.pos.copy(origin);
      const speed = 3.2 + Math.random() * 5.2;
      s.vel.set(
        normal.x * speed + (Math.random() - 0.5) * 4.2,
        normal.y * speed + (Math.random() - 0.2) * 3.8,
        normal.z * speed + (Math.random() - 0.5) * 4.2
      );
      this.sparkInst.setColorAt(idx, col);
      colorDirty = true;
    }

    if (colorDirty && this.sparkInst.instanceColor) {
      this.sparkInst.instanceColor.needsUpdate = true;
    }
  }

  /**
   * Fist-Grab ("rack things out"): grabs nearest instanced debris or studio prop,
   * or rips a fresh chunk directly off the aimed wall/window!
   */
  public startGrab(
    handPos: THREE.Vector3,
    aimDir: THREE.Vector3,
    side: 'left' | 'right'
  ): boolean {
    let bestPool: 'concrete' | 'glass' | null = null;
    let bestIdx = -1;
    let bestDist = 1.65;

    for (let i = 0; i < MAX_CONCRETE; i++) {
      const d = this.concreteSlots[i];
      if (!d.active || d.grabbedBy) continue;
      const dist = d.pos.distanceTo(handPos);
      if (dist < bestDist) {
        bestDist = dist;
        bestPool = 'concrete';
        bestIdx = i;
      }
    }
    for (let i = 0; i < MAX_GLASS; i++) {
      const d = this.glassSlots[i];
      if (!d.active || d.grabbedBy) continue;
      const dist = d.pos.distanceTo(handPos);
      if (dist < bestDist) {
        bestDist = dist;
        bestPool = 'glass';
        bestIdx = i;
      }
    }

    if (bestPool && bestIdx !== -1) {
      const target = bestPool === 'concrete' ? this.concreteSlots[bestIdx] : this.glassSlots[bestIdx];
      target.grabbedBy = side;
      this.grabbedSlot[side] = { pool: bestPool, index: bestIdx };
      this.sound.playGrabTear(handPos);
      return true;
    }

    const hit = this.room.raycastSurfaces(handPos, aimDir, 4.8);
    if (hit && hit.surface.mesh.userData.isProp) {
      this.grabbedProp[side] = hit.surface.mesh;
      hit.surface.mesh.userData.isDynamic = true;
      this.sound.playGrabTear(hit.point);
      return true;
    }

    if (hit) {
      this.damageSurface(hit.surface, hit.point, hit.normal, 0.85);
      const isGlass = hit.surface.semanticType === 'window';
      const idx = isGlass ? this.glassCursor : this.concreteCursor;
      const target = isGlass ? this.glassSlots[idx] : this.concreteSlots[idx];
      if (target.active) {
        target.grabbedBy = side;
        this.grabbedSlot[side] = { pool: isGlass ? 'glass' : 'concrete', index: idx };
        this.sound.playGrabTear(hit.point);
        return true;
      }
    }

    return false;
  }

  public moveGrab(handPos: THREE.Vector3, side: 'left' | 'right'): void {
    const ref = this.grabbedSlot[side];
    if (ref) {
      const slot = ref.pool === 'concrete' ? this.concreteSlots[ref.index] : this.glassSlots[ref.index];
      slot.pos.lerp(handPos, 0.35);
      slot.vel.set(0, 0, 0);
    }
    const prop = this.grabbedProp[side];
    if (prop) {
      prop.position.lerp(handPos, 0.28);
      (prop.userData.velocity as THREE.Vector3).set(0, 0, 0);
    }
  }

  public releaseGrab(handVelocity: THREE.Vector3, side: 'left' | 'right'): void {
    const ref = this.grabbedSlot[side];
    if (ref) {
      const slot = ref.pool === 'concrete' ? this.concreteSlots[ref.index] : this.glassSlots[ref.index];
      slot.grabbedBy = null;
      slot.thrownWeapon = true;
      slot.vel.copy(handVelocity).multiplyScalar(2.6);
      if (slot.vel.length() < 2.5) {
        slot.vel.set((Math.random() - 0.5) * 1.8, 1.5, -5.2);
      }
      this.grabbedSlot[side] = null;
    }
    const prop = this.grabbedProp[side];
    if (prop) {
      const vel = prop.userData.velocity as THREE.Vector3;
      vel.copy(handVelocity).multiplyScalar(2.4);
      if (vel.length() < 2.2) vel.set(0, 1.5, -4.5);
      this.grabbedProp[side] = null;
    }
  }

  /** Emits a dramatic burst of GPU-instanced boulders & sparks for Quake Fist and Hollow explosions. */
  public spawnExplosionRubble(origin: THREE.Vector3, count = 24, colorHex = 0xff6230): void {
    const upNorm = new THREE.Vector3(0, 0.75, 0.35).normalize();
    this.spawnDebrisBurst(origin, upNorm, count, false, false);
    this.spawnSparkBurst(origin, upNorm, 26, colorHex);
    this.spawnDustBurst(origin, upNorm, 10);
    this.triggerImpactFlash(origin, colorHex, 6.2, 0.28);
  }

  /**
   * Zero-allocation high-frequency update stepping all GPU-instanced pools,
   * dynamic flashes, shockwaves, secondary crumbling trickles, and Black Hole
   * vortex suction.
   */
  public update(
    dt: number,
    elapsedTime: number,
    blackHolePos: THREE.Vector3 | null,
    blackHolePull = 0,
    onImpact?: (surface: RoomSurface) => void,
    openWorld = false,
    customRaycast?: (
      origin: THREE.Vector3,
      direction: THREE.Vector3,
      maxDist: number
    ) => { surface: RoomSurface; point: THREE.Vector3; normal: THREE.Vector3; distance: number } | null
  ): void {
    const rayFn = customRaycast ?? ((o, d, dist) => this.room.raycastSurfaces(o, d, dist));

    // 1. Update black scorch spots & cooling straight-slice shader uniforms
    for (let i = 0; i < this.breachMaterials.length; i++) {
      const m = this.breachMaterials[i];
      m.uniforms.uTime.value = elapsedTime;
      if (m.uniforms.uAge) m.uniforms.uAge.value += dt;
    }
    const nowSec = performance.now() * 0.001;
    for (let i = 0; i < this.sliceMaterials.length; i++) {
      const entry = this.sliceMaterials[i];
      entry.mat.uniforms.uTime.value = elapsedTime;
      entry.mat.uniforms.uAge.value = nowSec - entry.createdAt;
    }

    // 2. Decay dynamic impact flash lights
    for (let i = 0; i < this.impactFlashes.length; i++) {
      const f = this.impactFlashes[i];
      if (f.age >= f.maxAge) continue;
      f.age += dt;
      const t = Math.min(1, f.age / f.maxAge);
      f.light.intensity = f.peakIntensity * (1 - t) * (1 - t);
    }

    // 3. Animate pooled surface shockwave rings
    for (let i = 0; i < this.shockwaves.length; i++) {
      const sw = this.shockwaves[i];
      if (!sw.active) continue;
      sw.age += dt;
      const t = sw.age / sw.maxAge;
      if (t >= 1) {
        sw.active = false;
        sw.mesh.visible = false;
      } else {
        const ease = 1 - Math.pow(1 - t, 3);
        sw.mesh.scale.setScalar(0.2 + ease * sw.maxScale);
        sw.mat.opacity = 0.8 * (1 - t);
      }
    }

    // 4. Staged secondary rubble trickles (makes wall/ceiling destruction feel alive!)
    for (let i = this.trickles.length - 1; i >= 0; i--) {
      const tr = this.trickles[i];
      tr.timer -= dt;
      if (tr.timer <= 0) {
        tr.timer = 0.09 + Math.random() * 0.09;
        tr.remaining--;
        this.spawnDebrisBurst(tr.origin, tr.normal, 1, tr.isGlass, tr.isCeiling);
        if (tr.remaining <= 0) {
          this.trickles.splice(i, 1);
        }
      }
    }

    // 5. Update instanced kinetic projectiles
    let projDirty = false;
    for (let i = 0; i < MAX_PROJECTILES; i++) {
      const p = this.projectileSlots[i];
      if (!p.active) continue;
      projDirty = true;
      p.age += dt;
      const speed = p.vel.length();
      _v1.copy(p.vel).divideScalar(Math.max(0.001, speed));
      const hit = rayFn(p.pos, _v1, speed * dt + 0.25);

      if (hit) {
        this.damageSurface(hit.surface, hit.point, hit.normal, 1.0);
        onImpact?.(hit.surface);
        p.active = false;
        this.hideInstance(this.projectileInst, i);
        continue;
      }

      p.pos.addScaledVector(p.vel, dt);
      if (p.age >= p.maxAge) {
        p.active = false;
        this.hideInstance(this.projectileInst, i);
      } else {
        _quat.identity();
        _scale.set(1, 1, 1.8);
        _mat4.compose(p.pos, _quat, _scale);
        this.projectileInst.setMatrixAt(i, _mat4);
      }
    }
    if (projDirty) this.projectileInst.instanceMatrix.needsUpdate = true;

    // 6. Update GPU-instanced Concrete & Glass debris pools
    this.stepDebrisPool(this.concreteSlots, this.concreteInst, false, dt, blackHolePos, blackHolePull, openWorld, rayFn, onImpact);
    this.stepDebrisPool(this.glassSlots, this.glassInst, true, dt, blackHolePos, blackHolePull, openWorld, rayFn, onImpact);

    // 7. Update GPU-instanced Dust plumes
    let dustDirty = false;
    for (let i = 0; i < MAX_DUST; i++) {
      const puff = this.dustSlots[i];
      if (!puff.active) continue;
      dustDirty = true;
      puff.age += dt;
      const t = puff.age / puff.maxAge;
      if (t >= 1) {
        puff.active = false;
        this.hideInstance(this.dustInst, i);
      } else {
        puff.pos.addScaledVector(puff.vel, dt);
        puff.vel.multiplyScalar(0.95);
        const s = puff.startScale * (1 + t * 2.2) * (1 - t * 0.55);
        _quat.identity();
        _scale.setScalar(Math.max(0.01, s));
        _mat4.compose(puff.pos, _quat, _scale);
        this.dustInst.setMatrixAt(i, _mat4);
      }
    }
    if (dustDirty) this.dustInst.instanceMatrix.needsUpdate = true;

    // 8. Update GPU-instanced Sparks
    let sparkDirty = false;
    for (let i = 0; i < MAX_SPARKS; i++) {
      const sp = this.sparkSlots[i];
      if (!sp.active) continue;
      sparkDirty = true;
      sp.age += dt;
      const t = sp.age / sp.maxAge;
      if (t >= 1) {
        sp.active = false;
        this.hideInstance(this.sparkInst, i);
      } else {
        sp.vel.y -= 7.2 * dt;
        sp.pos.addScaledVector(sp.vel, dt);
        _quat.identity();
        _scale.setScalar(sp.scale * (1 - t));
        _mat4.compose(sp.pos, _quat, _scale);
        this.sparkInst.setMatrixAt(i, _mat4);
      }
    }
    if (sparkDirty) this.sparkInst.instanceMatrix.needsUpdate = true;
  }

  private stepDebrisPool(
    slots: DebrisSlot[],
    inst: THREE.InstancedMesh,
    isGlass: boolean,
    dt: number,
    blackHolePos: THREE.Vector3 | null,
    blackHolePull: number,
    openWorld: boolean,
    rayFn: (
      origin: THREE.Vector3,
      direction: THREE.Vector3,
      maxDist: number
    ) => { surface: RoomSurface; point: THREE.Vector3; normal: THREE.Vector3; distance: number } | null,
    onImpact?: (surface: RoomSurface) => void
  ): void {
    const { floorY, height: ceilingY, minX, maxX, minZ, maxZ } = this.room.roomBounds;
    let dirty = false;

    for (let i = 0; i < slots.length; i++) {
      const d = slots[i];
      if (!d.active) continue;
      dirty = true;
      d.age += dt;

      if (d.grabbedBy) {
        d.rot.x += dt * 2.4;
        d.rot.y += dt * 3.0;
      } else if (blackHolePos && blackHolePull > 0) {
        _v1.copy(blackHolePos).sub(d.pos);
        const dist = Math.max(0.15, _v1.length());
        _v1.divideScalar(dist);
        _v2.set(-_v1.z, 0.3, _v1.x).normalize();

        d.vel.addScaledVector(_v1, blackHolePull * dt * (2.8 / Math.max(0.4, dist)));
        d.vel.addScaledVector(_v2, blackHolePull * 0.72 * dt);
        d.vel.multiplyScalar(0.965);
        d.pos.addScaledVector(d.vel, dt);
        d.rot.x += d.angVel.x * dt * 1.7;
        d.rot.y += d.angVel.y * dt * 1.7;

        if (dist < 0.28) {
          d.active = false;
          this.hideInstance(inst, i);
          continue;
        }
      } else {
        if (d.thrownWeapon && d.vel.lengthSq() > 6.5) {
          const speed = d.vel.length();
          _v3.copy(d.vel).divideScalar(speed);
          const impact = rayFn(d.pos, _v3, speed * dt + d.radius * 2.2);
          if (impact) {
            d.thrownWeapon = false;
            this.damageSurface(impact.surface, impact.point, impact.normal, 0.72);
            onImpact?.(impact.surface);
            d.vel.reflect(impact.normal).multiplyScalar(0.35);
          }
        }

        d.vel.y -= 9.5 * dt;
        d.pos.addScaledVector(d.vel, dt);
        d.rot.x += d.angVel.x * dt;
        d.rot.y += d.angVel.y * dt;
        d.rot.z += d.angVel.z * dt;

        const activeFloor = openWorld ? 0 : floorY;
        if (d.pos.y < activeFloor + d.radius) {
          d.pos.y = activeFloor + d.radius;
          const speed = Math.abs(d.vel.y);
          if (speed > 1.3 && d.bounces < 2) {
            this.sound.playDebrisBounce(d.pos, speed / 5.5, isGlass);
          }
          d.vel.y = speed * (isGlass ? 0.36 : 0.42);
          d.vel.x *= 0.8;
          d.vel.z *= 0.8;
          d.angVel.multiplyScalar(0.75);
          d.bounces++;
          d.thrownWeapon = false;
        }

        if (!openWorld) {
          if (d.pos.y > ceilingY - d.radius) {
            d.pos.y = ceilingY - d.radius;
            d.vel.y = -Math.abs(d.vel.y) * 0.45;
          }
          if (d.pos.x < minX + d.radius) {
            d.pos.x = minX + d.radius;
            d.vel.x = Math.abs(d.vel.x) * 0.5;
          } else if (d.pos.x > maxX - d.radius) {
            d.pos.x = maxX - d.radius;
            d.vel.x = -Math.abs(d.vel.x) * 0.5;
          }
          if (d.pos.z < minZ + d.radius) {
            d.pos.z = minZ + d.radius;
            d.vel.z = Math.abs(d.vel.z) * 0.5;
          } else if (d.pos.z > maxZ - d.radius) {
            d.pos.z = maxZ - d.radius;
            d.vel.z = -Math.abs(d.vel.z) * 0.5;
          }
        }
      }

      if (d.age >= d.maxAge) {
        d.active = false;
        this.hideInstance(inst, i);
      } else {
        const fadeOut = d.age > d.maxAge - 1.5 ? Math.max(0.01, (d.maxAge - d.age) / 1.5) : 1;
        _euler.set(d.rot.x, d.rot.y, d.rot.z);
        _quat.setFromEuler(_euler);
        _scale.copy(d.scale).multiplyScalar(fadeOut);
        _mat4.compose(d.pos, _quat, _scale);
        inst.setMatrixAt(i, _mat4);
      }
    }

    if (dirty) inst.instanceMatrix.needsUpdate = true;
  }

  public setBreachesVisible(visible: boolean): void {
    for (let i = 0; i < this.breaches.length; i++) {
      this.breaches[i].visible = visible;
    }
  }

  public clearAll(): void {
    for (let i = 0; i < MAX_PROJECTILES; i++) {
      this.projectileSlots[i].active = false;
      this.hideInstance(this.projectileInst, i);
    }
    this.projectileInst.instanceMatrix.needsUpdate = true;

    for (let i = 0; i < MAX_CONCRETE; i++) {
      this.concreteSlots[i].active = false;
      this.concreteSlots[i].grabbedBy = null;
      this.hideInstance(this.concreteInst, i);
    }
    this.concreteInst.instanceMatrix.needsUpdate = true;

    for (let i = 0; i < MAX_GLASS; i++) {
      this.glassSlots[i].active = false;
      this.glassSlots[i].grabbedBy = null;
      this.hideInstance(this.glassInst, i);
    }
    this.glassInst.instanceMatrix.needsUpdate = true;

    for (let i = 0; i < MAX_DUST; i++) {
      this.dustSlots[i].active = false;
      this.hideInstance(this.dustInst, i);
    }
    this.dustInst.instanceMatrix.needsUpdate = true;

    for (let i = 0; i < MAX_SPARKS; i++) {
      this.sparkSlots[i].active = false;
      this.hideInstance(this.sparkInst, i);
    }
    this.sparkInst.instanceMatrix.needsUpdate = true;

    for (const sw of this.shockwaves) {
      sw.active = false;
      sw.mesh.visible = false;
    }
    for (const f of this.impactFlashes) {
      f.light.intensity = 0;
      f.age = f.maxAge;
    }
    this.trickles = [];

    for (const obj of this.breaches) {
      this.anchors.removeAnchorForObject(obj);
      this.effectsGroup.remove(obj);
      if (obj instanceof THREE.Mesh && obj.material instanceof THREE.Material) {
        obj.material.dispose();
      }
    }
    this.breaches = [];
    this.breachMaterials = [];
    this.sliceMaterials = [];
    this.grabbedSlot.left = null;
    this.grabbedSlot.right = null;
    this.grabbedProp.left = null;
    this.grabbedProp.right = null;
    this.totalHits = 0;
  }
}
