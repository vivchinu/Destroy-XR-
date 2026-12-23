import * as THREE from 'three';
import type { SoundEngine } from '../audio/SoundEngine';
import type { RoomUnderstanding } from '../xr/RoomUnderstanding';
import type { SpatialAnchorManager } from '../xr/SpatialAnchorManager';
import type { RoomSurface } from '../types/xr';

interface Projectile {
  mesh: THREE.Mesh;
  velocity: THREE.Vector3;
  age: number;
  maxAge: number;
}

interface DebrisPiece {
  mesh: THREE.Mesh;
  velocity: THREE.Vector3;
  angularVelocity: THREE.Vector3;
  isGlass: boolean;
  age: number;
  maxAge: number;
  bounces: number;
  grabbedBy: 'left' | 'right' | null;
  radius: number;
}

interface DustPuff {
  mesh: THREE.Mesh;
  velocity: THREE.Vector3;
  age: number;
  maxAge: number;
  startScale: number;
}

/**
 * Generates a high-contrast procedural spiderweb shattered glass decal texture
 * for window cracks.
 */
function createGlassCrackTexture(): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const cx = size / 2;
  const cy = size / 2;

  ctx.clearRect(0, 0, size, size);

  // Subtle frosted impact center
  const centerGrad = ctx.createRadialGradient(cx, cy, 2, cx, cy, 80);
  centerGrad.addColorStop(0, 'rgba(235, 250, 255, 0.92)');
  centerGrad.addColorStop(0.28, 'rgba(180, 232, 255, 0.42)');
  centerGrad.addColorStop(1, 'rgba(180, 232, 255, 0.0)');
  ctx.fillStyle = centerGrad;
  ctx.beginPath();
  ctx.arc(cx, cy, 80, 0, Math.PI * 2);
  ctx.fill();

  // Radial jagged fracture lines
  const rays = 17;
  const rayAngles: number[] = [];
  for (let i = 0; i < rays; i++) {
    const angle = (i / rays) * Math.PI * 2 + (Math.random() - 0.5) * 0.24;
    rayAngles.push(angle);
    const maxLen = 145 + Math.random() * 98;

    ctx.strokeStyle = i % 3 === 0 ? 'rgba(255, 255, 255, 0.95)' : 'rgba(195, 240, 255, 0.8)';
    ctx.lineWidth = i % 3 === 0 ? 2.6 : 1.5;
    ctx.beginPath();
    ctx.moveTo(cx, cy);

    let px = cx;
    let py = cy;
    const segs = 6;
    for (let s = 1; s <= segs; s++) {
      const t = s / segs;
      const jitter = (Math.random() - 0.5) * 0.14;
      px = cx + Math.cos(angle + jitter) * (maxLen * t);
      py = cy + Math.sin(angle + jitter) * (maxLen * t);
      ctx.lineTo(px, py);
    }
    ctx.stroke();
  }

  // Concentric spiderweb stress rings between adjacent rays
  rayAngles.sort((a, b) => a - b);
  const ringRadii = [32, 62, 102, 148, 192];
  ctx.lineWidth = 1.3;
  for (const r of ringRadii) {
    ctx.strokeStyle = `rgba(220, 248, 255, ${0.72 - r / 340})`;
    for (let i = 0; i < rayAngles.length; i++) {
      if (Math.random() < 0.22) continue;
      const a1 = rayAngles[i];
      const a2 = rayAngles[(i + 1) % rayAngles.length];
      const r1 = r + (Math.random() - 0.5) * 10;
      const r2 = r + (Math.random() - 0.5) * 10;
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
 * Custom GLSL Stereoscopic Parallax Depth Breach Shader:
 * Makes a flat decal anchored on a real Meta Quest 3 passthrough wall or ceiling
 * appear to open into a genuine 3D shattered cavity (recessed concrete + rebar
 * for walls, or open starry twilight/cosmos rift for ceiling collapses).
 */
function createParallaxBreachMaterial(isCeilingSkyRift: boolean): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 },
      uSeed: { value: Math.random() * 100 },
      uIsCeiling: { value: isCeilingSkyRift ? 1.0 : 0.0 }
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

        // Jagged fractured polygon silhouette
        float jag =
          0.14 * sin(angle * 7.0 + uSeed) +
          0.08 * cos(angle * 13.0 - uSeed * 1.7) +
          0.05 * sin(angle * 23.0 + uSeed * 0.5);
        float outerRadius = 0.78 + jag;
        float innerRadius = outerRadius - 0.14;

        if (dist > outerRadius + 0.12) discard;

        // Stereoscopic view-ray parallax in tangent space (works per-eye in WebXR!)
        vec3 viewDir = normalize(vWorldPos - cameraPosition);
        float vn = max(0.25, abs(dot(viewDir, vWorldNormal)));
        vec2 parallax = vec2(
          dot(viewDir, vWorldTangent),
          dot(viewDir, vWorldBitangent)
        ) / vn;

        // Cracked plaster halo around breach edge
        if (dist > outerRadius) {
          float crackLines = smoothstep(0.68, 0.92, sin(angle * 19.0 + uSeed) * 0.5 + 0.5);
          float fade = 1.0 - smoothstep(outerRadius, outerRadius + 0.12, dist);
          vec3 edgeColor = mix(vec3(0.24, 0.22, 0.20), vec3(0.95, 0.55, 0.22), crackLines * 0.35);
          gl_FragColor = vec4(edgeColor, fade * (0.45 + crackLines * 0.45));
          return;
        }

        // Exposed thick broken concrete rim
        if (dist > innerRadius) {
          float rimT = (dist - innerRadius) / (outerRadius - innerRadius);
          float grain = noise(p * 18.0 + uSeed);
          vec3 concrete = mix(vec3(0.11, 0.10, 0.11), vec3(0.36, 0.33, 0.30), grain);
          // Warm glowing ember fracture along innermost broken lip
          float ember = (1.0 - rimT) * smoothstep(0.45, 0.9, noise(p * 9.0 - uTime * 0.4));
          concrete += vec3(0.95, 0.46, 0.14) * ember * 0.65;
          gl_FragColor = vec4(concrete, 0.98);
          return;
        }

        // Interior depth cavity
        if (uIsCeiling > 0.5) {
          // Ceiling collapse opens into a deep night/cosmic twilight sky!
          vec2 skyUv = p + parallax * 0.65;
          float nebula = noise(skyUv * 3.5 + vec2(uTime * 0.04, -uTime * 0.03));
          float nebula2 = noise(skyUv * 7.2 - vec2(uTime * 0.06, uTime * 0.02));
          vec3 sky = mix(vec3(0.02, 0.04, 0.09), vec3(0.09, 0.24, 0.36), nebula);
          sky += vec3(0.42, 0.24, 0.10) * smoothstep(0.58, 0.95, nebula2) * 0.5;
          // Crisp starfield inside ceiling opening
          vec2 starGrid = floor((skyUv + 4.0) * 32.0);
          float star = step(0.965, hash(starGrid)) * (0.65 + 0.35 * sin(uTime * 3.0 + hash(starGrid) * 20.0));
          sky += vec3(0.92, 0.96, 1.0) * star;
          // Broken ceiling joists silhouette
          float beam = smoothstep(0.055, 0.035, abs(fract((p.x + parallax.x * 0.18) * 2.2 + 0.3) - 0.5));
          sky = mix(sky, vec3(0.08, 0.07, 0.06), beam * 0.85);
          gl_FragColor = vec4(sky, 0.99);
        } else {
          // Recessed structural wall void with parallax rebar grid & glowing rift embers
          vec2 deepUv = p + parallax * 0.38;
          float n = noise(deepUv * 6.5 + uSeed);
          vec3 cavity = mix(vec3(0.02, 0.025, 0.035), vec3(0.11, 0.09, 0.08), n);

          // Parallax steel rebar bars inside the shattered wall
          vec2 rebarUv = p + parallax * 0.14;
          float rebarV = smoothstep(0.042, 0.022, abs(fract(rebarUv.x * 2.4 + 0.2) - 0.5));
          float rebarH = smoothstep(0.042, 0.022, abs(fract(rebarUv.y * 2.4 + 0.6) - 0.5));
          float rebar = max(rebarV, rebarH);
          cavity = mix(cavity, vec3(0.24, 0.22, 0.21), rebar * 0.88);

          // Subtle depth vignette + glowing structural heat deep inside
          float glow = (1.0 - dist / innerRadius) * (0.3 + 0.2 * sin(uTime * 2.2 + uSeed));
          cavity += vec3(0.65, 0.28, 0.09) * glow * 0.35;
          gl_FragColor = vec4(cavity, 0.99);
        }
      }
    `
  });
}

/**
 * Semantic room destruction engine:
 * - Kinetic pulse shots from index pinch / desktop click
 * - Material-aware damage for windows (spiderweb glass cracks + falling shards),
 *   walls (stereoscopic parallax depth cavities + rubble), ceilings (overhead sky-rift
 *   collapses + falling plaster), floors & furniture
 * - Interactive hand grab, tear ("rack things out"), and hurl physics
 */
export class DestructionSystem {
  public readonly effectsGroup = new THREE.Group();

  private projectiles: Projectile[] = [];
  private debris: DebrisPiece[] = [];
  private dust: DustPuff[] = [];
  private breaches: THREE.Object3D[] = [];
  private breachMaterials: THREE.ShaderMaterial[] = [];

  private glassCrackTex: THREE.CanvasTexture;
  private debrisGeoConcrete: THREE.DodecahedronGeometry;
  private debrisGeoShard: THREE.TetrahedronGeometry;
  private dustGeo: THREE.IcosahedronGeometry;
  private projectileGeo: THREE.SphereGeometry;

  private grabbedDebris: Record<'left' | 'right', DebrisPiece | null> = {
    left: null,
    right: null
  };
  private grabbedProp: Record<'left' | 'right', THREE.Mesh | null> = {
    left: null,
    right: null
  };

  private totalHits = 0;

  constructor(
    scene: THREE.Scene,
    private readonly room: RoomUnderstanding,
    private readonly anchors: SpatialAnchorManager,
    private readonly sound: SoundEngine
  ) {
    this.effectsGroup.name = 'DestroyXR_Destruction';
    scene.add(this.effectsGroup);

    this.glassCrackTex = createGlassCrackTexture();
    this.debrisGeoConcrete = new THREE.DodecahedronGeometry(0.065, 0);
    this.debrisGeoShard = new THREE.TetrahedronGeometry(0.068, 0);
    this.dustGeo = new THREE.IcosahedronGeometry(0.11, 1);
    this.projectileGeo = new THREE.SphereGeometry(0.034, 12, 12);
  }

  public getTotalDestructionCount(): number {
    return this.totalHits;
  }

  public getDebrisCount(): number {
    return this.debris.length;
  }

  /**
   * Fires a glowing kinetic energy pulse along `direction` that detonates on
   * whichever semantic surface or prop it strikes.
   */
  public fireProjectile(origin: THREE.Vector3, direction: THREE.Vector3): void {
    const mat = new THREE.MeshBasicMaterial({
      color: 0xffc876
    });
    const mesh = new THREE.Mesh(this.projectileGeo, mat);
    mesh.position.copy(origin);

    // Sleek glowing outer halo
    const halo = new THREE.Mesh(
      new THREE.SphereGeometry(0.062, 10, 10),
      new THREE.MeshBasicMaterial({
        color: 0xff7b29,
        transparent: true,
        opacity: 0.45
      })
    );
    mesh.add(halo);

    this.effectsGroup.add(mesh);
    this.projectiles.push({
      mesh,
      velocity: direction.clone().normalize().multiplyScalar(15.5),
      age: 0,
      maxAge: 2.2
    });
    this.sound.playShot(origin);
  }

  /**
   * Directly applies semantic-aware destruction at a specific surface & impact point.
   * Used by kinetic shots, voice commands ("crack the window", "destroy my wall",
   * "destroy my ceiling"), and quick spatial triggers.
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
    const spawnPos = hitPoint.clone().addScaledVector(normal, 0.014 + (surface.hitCount % 4) * 0.002);

    if (surface.semanticType === 'window') {
      this.spawnWindowCrack(spawnPos, normal, intensity);
      this.spawnDebrisBurst(spawnPos, normal, Math.round(16 * intensity), true);
      this.sound.playGlassCrack(hitPoint);
    } else if (surface.semanticType === 'ceiling') {
      this.spawnParallaxBreach(spawnPos, normal, 0.72 * intensity, true);
      this.spawnDebrisBurst(spawnPos, new THREE.Vector3(0, -1, 0), Math.round(18 * intensity), false, true);
      this.spawnDustCloud(spawnPos, new THREE.Vector3(0, -1, 0), 8);
      this.sound.playCeilingCollapse(hitPoint);
    } else if (surface.semanticType === 'furniture' && surface.mesh.userData.isProp) {
      // Knock loose studio furniture/props flying!
      const impulse = normal.clone().negate().multiplyScalar(4.8 * intensity);
      impulse.y += 2.6;
      this.room.impulseProp(surface.mesh, impulse);
      this.spawnDebrisBurst(spawnPos, normal, 10, false);
      this.spawnDustCloud(spawnPos, normal, 5);
      this.sound.playWallBlast(hitPoint);
    } else {
      // Wall, door, floor, desk, couch -> recessed stereoscopic fracture cavity + masonry rubble
      const radius = (surface.semanticType === 'floor' ? 0.56 : 0.62) * intensity;
      this.spawnParallaxBreach(spawnPos, normal, radius, false);
      this.spawnDebrisBurst(spawnPos, normal, Math.round(15 * intensity), false);
      this.spawnDustCloud(spawnPos, normal, 7);
      this.sound.playWallBlast(hitPoint);
    }
  }

  /**
   * Applies a clean glowing slash gash and launches sliced fragments along
   * the Wind Cleave impact line!
   */
  public applyWindSlashCut(
    surface: RoomSurface,
    hitPoint: THREE.Vector3,
    hitNormal: THREE.Vector3,
    cutDirection: THREE.Vector3
  ): void {
    this.totalHits++;
    surface.hitCount++;
    surface.damage = Math.min(1, surface.damage + 0.42);

    const normal = hitNormal.clone().normalize();
    const pos = hitPoint.clone().addScaledVector(normal, 0.018);

    // Project cut vector onto the surface tangent plane
    const tangentCut = cutDirection
      .clone()
      .addScaledVector(normal, -cutDirection.dot(normal));
    if (tangentCut.lengthSq() < 0.001) {
      tangentCut.set(1, 0, 0).cross(normal);
      if (tangentCut.lengthSq() < 0.001) tangentCut.set(0, 1, 0);
    }
    tangentCut.normalize();
    const bitangent = new THREE.Vector3().crossVectors(normal, tangentCut).normalize();

    // Create a crisp ionized cleave scar + recessed dark cut slit
    const scarGroup = new THREE.Group();
    scarGroup.position.copy(pos);
    const basis = new THREE.Matrix4().makeBasis(tangentCut, bitangent, normal);
    scarGroup.quaternion.setFromRotationMatrix(basis);

    const slashLen = surface.semanticType === 'window' ? 1.55 : 1.75;
    const coreCut = new THREE.Mesh(
      new THREE.PlaneGeometry(slashLen, 0.055),
      new THREE.MeshBasicMaterial({
        color: 0x050910,
        transparent: true,
        opacity: 0.96,
        side: THREE.DoubleSide
      })
    );
    const glowCut = new THREE.Mesh(
      new THREE.PlaneGeometry(slashLen * 1.12, 0.14),
      new THREE.MeshBasicMaterial({
        color: 0x7ef7ff,
        transparent: true,
        opacity: 0.58,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide
      })
    );
    glowCut.position.z = 0.003;
    scarGroup.add(coreCut, glowCut);

    this.effectsGroup.add(scarGroup);
    this.breaches.push(scarGroup);
    this.anchors.anchorObject(scarGroup, 'slash-scar', false);

    if (surface.semanticType === 'window') {
      this.spawnWindowCrack(pos, normal, 1.25);
      this.spawnDebrisBurst(pos, normal, 22, true);
      this.sound.playGlassCrack(hitPoint);
    } else if (surface.semanticType === 'ceiling') {
      this.spawnParallaxBreach(pos, normal, 0.8, true);
      this.spawnDebrisBurst(pos, normal, 20, false, true);
      this.sound.playCeilingCollapse(hitPoint);
    } else {
      this.spawnDebrisBurst(pos, normal, 18, false);
      this.spawnDustCloud(pos, normal, 8);
      if (surface.mesh.userData.isProp) {
        this.room.impulseProp(surface.mesh, normal.clone().multiplyScalar(5.5).add(new THREE.Vector3(0, 3.2, 0)));
      }
      this.sound.playWallBlast(hitPoint);
    }
  }

  private spawnWindowCrack(pos: THREE.Vector3, normal: THREE.Vector3, scale: number): void {
    const size = (0.85 + Math.random() * 0.35) * scale;
    const mat = new THREE.MeshBasicMaterial({
      map: this.glassCrackTex,
      transparent: true,
      opacity: 0.94,
      depthWrite: false,
      side: THREE.DoubleSide
    });
    const crack = new THREE.Mesh(new THREE.PlaneGeometry(size, size), mat);
    crack.position.copy(pos);
    crack.lookAt(pos.clone().add(normal));
    crack.rotateZ(Math.random() * Math.PI * 2);

    this.effectsGroup.add(crack);
    this.breaches.push(crack);
    this.anchors.anchorObject(crack, 'window-crack', false);
  }

  private spawnParallaxBreach(
    pos: THREE.Vector3,
    normal: THREE.Vector3,
    radius: number,
    isCeiling: boolean
  ): void {
    const mat = createParallaxBreachMaterial(isCeiling);
    const size = radius * 2;
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(size, size), mat);
    mesh.position.copy(pos);
    mesh.lookAt(pos.clone().add(normal));
    mesh.rotateZ(Math.random() * Math.PI * 2);

    this.effectsGroup.add(mesh);
    this.breaches.push(mesh);
    this.breachMaterials.push(mat);
    this.anchors.anchorObject(mesh, 'breach', false);
  }

  private spawnDebrisBurst(
    origin: THREE.Vector3,
    normal: THREE.Vector3,
    count: number,
    isGlass: boolean,
    isCeilingSlab = false
  ): void {
    // Keep debris pool bounded for smooth 90Hz Meta Quest 3 performance
    const maxDebris = 140;
    while (this.debris.length + count > maxDebris && this.debris.length > 0) {
      const oldest = this.debris.shift()!;
      this.effectsGroup.remove(oldest.mesh);
      (oldest.mesh.material as THREE.Material).dispose();
    }

    for (let i = 0; i < count; i++) {
      const scale = isGlass
        ? 0.55 + Math.random() * 1.1
        : isCeilingSlab
          ? 0.85 + Math.random() * 1.45
          : 0.65 + Math.random() * 1.25;

      const mat = isGlass
        ? new THREE.MeshPhysicalMaterial({
            color: 0xcdf3ff,
            transparent: true,
            opacity: 0.72,
            roughness: 0.08,
            metalness: 0.2,
            side: THREE.DoubleSide
          })
        : new THREE.MeshStandardMaterial({
            color: isCeilingSlab ? 0x383e49 : i % 3 === 0 ? 0x5c4b3c : 0x363b45,
            roughness: 0.88,
            metalness: 0.1
          });

      const mesh = new THREE.Mesh(isGlass ? this.debrisGeoShard : this.debrisGeoConcrete, mat);
      mesh.position.copy(origin).add(
        new THREE.Vector3(
          (Math.random() - 0.5) * 0.32,
          (Math.random() - 0.5) * 0.32,
          (Math.random() - 0.5) * 0.32
        )
      );
      mesh.scale.set(
        scale * (0.65 + Math.random() * 0.7),
        scale * (isGlass ? 0.25 : 0.65 + Math.random() * 0.7),
        scale * (0.65 + Math.random() * 0.7)
      );
      mesh.rotation.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
      this.effectsGroup.add(mesh);

      const spread = new THREE.Vector3(
        (Math.random() - 0.5) * 2.4,
        (Math.random() - 0.3) * 2.2,
        (Math.random() - 0.5) * 2.4
      );
      const speed = isCeilingSlab ? 1.4 + Math.random() * 2.0 : 2.6 + Math.random() * 3.6;
      const velocity = normal.clone().multiplyScalar(speed).add(spread);

      this.debris.push({
        mesh,
        velocity,
        angularVelocity: new THREE.Vector3(
          (Math.random() - 0.5) * 11,
          (Math.random() - 0.5) * 11,
          (Math.random() - 0.5) * 11
        ),
        isGlass,
        age: 0,
        maxAge: 28,
        bounces: 0,
        grabbedBy: null,
        radius: 0.055 * scale
      });
    }
  }

  private spawnDustCloud(origin: THREE.Vector3, normal: THREE.Vector3, count: number): void {
    for (let i = 0; i < count; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0x9aa3ad,
        transparent: true,
        opacity: 0.34,
        depthWrite: false
      });
      const mesh = new THREE.Mesh(this.dustGeo, mat);
      mesh.position.copy(origin).addScaledVector(normal, 0.08 + Math.random() * 0.16);
      const startScale = 0.7 + Math.random() * 0.8;
      mesh.scale.setScalar(startScale);
      this.effectsGroup.add(mesh);

      const vel = normal
        .clone()
        .multiplyScalar(0.6 + Math.random() * 1.1)
        .add(new THREE.Vector3((Math.random() - 0.5) * 0.9, 0.25 + Math.random() * 0.45, (Math.random() - 0.5) * 0.9));

      this.dust.push({
        mesh,
        velocity: vel,
        age: 0,
        maxAge: 1.15 + Math.random() * 0.55,
        startScale
      });
    }
  }

  /**
   * Fist-Grab ("rack things out"):
   * Grabs the nearest loose debris chunk or studio prop — or rips a fresh slab
   * directly off a nearby/aimed wall or window so you can hurl it across the room!
   */
  public startGrab(
    handPos: THREE.Vector3,
    aimDir: THREE.Vector3,
    side: 'left' | 'right'
  ): boolean {
    // 1. Check nearby loose debris chunks first (generous telekinetic pull radius)
    let closestDebris: DebrisPiece | null = null;
    let bestDist = 1.65;
    for (const d of this.debris) {
      if (d.grabbedBy) continue;
      const dist = d.mesh.position.distanceTo(handPos);
      if (dist < bestDist) {
        bestDist = dist;
        closestDebris = d;
      }
    }
    if (closestDebris) {
      closestDebris.grabbedBy = side;
      this.grabbedDebris[side] = closestDebris;
      this.sound.playGrabTear(handPos);
      return true;
    }

    // 2. Check interactive room props along hand aim ray or nearby
    const hit = this.room.raycastSurfaces(handPos, aimDir, 4.5);
    if (hit && hit.surface.mesh.userData.isProp) {
      this.grabbedProp[side] = hit.surface.mesh;
      hit.surface.mesh.userData.isDynamic = true;
      this.sound.playGrabTear(hit.point);
      return true;
    }

    // 3. Otherwise rip a fresh chunk directly off the aimed room wall/window!
    if (hit) {
      this.damageSurface(hit.surface, hit.point, hit.normal, 0.82);
      const newest = this.debris[this.debris.length - 1];
      if (newest) {
        newest.grabbedBy = side;
        this.grabbedDebris[side] = newest;
        this.sound.playGrabTear(hit.point);
        return true;
      }
    }

    return false;
  }

  public moveGrab(handPos: THREE.Vector3, side: 'left' | 'right'): void {
    const piece = this.grabbedDebris[side];
    if (piece) {
      piece.mesh.position.lerp(handPos, 0.35);
      piece.velocity.set(0, 0, 0);
    }
    const prop = this.grabbedProp[side];
    if (prop) {
      prop.position.lerp(handPos, 0.25);
      (prop.userData.velocity as THREE.Vector3).set(0, 0, 0);
    }
  }

  public releaseGrab(handVelocity: THREE.Vector3, side: 'left' | 'right'): void {
    const piece = this.grabbedDebris[side];
    if (piece) {
      piece.grabbedBy = null;
      const throwVel = handVelocity.clone().multiplyScalar(2.4);
      if (throwVel.length() < 2.2) {
        throwVel.set((Math.random() - 0.5) * 2, 1.6, -4.5);
      }
      piece.velocity.copy(throwVel);
      this.grabbedDebris[side] = null;
    }
    const prop = this.grabbedProp[side];
    if (prop) {
      const vel = prop.userData.velocity as THREE.Vector3;
      vel.copy(handVelocity).multiplyScalar(2.2);
      if (vel.length() < 2.0) vel.set(0, 1.5, -4.0);
      this.grabbedProp[side] = null;
    }
  }

  /**
   * Steps projectiles, debris physics, dust plumes, parallax shaders, and
   * Black Hole orbital suction each animation frame.
   */
  public update(
    dt: number,
    elapsedTime: number,
    blackHolePos: THREE.Vector3 | null,
    blackHolePull = 0,
    onImpact?: (surface: RoomSurface) => void
  ): void {
    // Update parallax breach shader uniforms
    for (const mat of this.breachMaterials) {
      mat.uniforms.uTime.value = elapsedTime;
    }

    // 1. Update kinetic projectiles
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      p.age += dt;
      const stepDist = p.velocity.length() * dt;
      const dir = p.velocity.clone().normalize();
      const hit = this.room.raycastSurfaces(p.mesh.position, dir, stepDist + 0.14);

      if (hit) {
        this.damageSurface(hit.surface, hit.point, hit.normal, 1.0);
        onImpact?.(hit.surface);
        this.effectsGroup.remove(p.mesh);
        (p.mesh.material as THREE.Material).dispose();
        this.projectiles.splice(i, 1);
        continue;
      }

      p.mesh.position.addScaledVector(p.velocity, dt);
      if (p.age >= p.maxAge) {
        this.effectsGroup.remove(p.mesh);
        (p.mesh.material as THREE.Material).dispose();
        this.projectiles.splice(i, 1);
      }
    }

    // 2. Update loose debris pieces (gravity, floor/wall bounce, or Black Hole vortex!)
    const floorY = this.room.getFloorY();
    const { halfWidth: hw, halfDepth: hd, height: ceilingY } = this.room.roomBounds;

    for (let i = this.debris.length - 1; i >= 0; i--) {
      const d = this.debris[i];
      d.age += dt;
      if (d.grabbedBy) {
        d.mesh.rotation.x += dt * 2.5;
        d.mesh.rotation.y += dt * 3.1;
        continue;
      }

      if (blackHolePos && blackHolePull > 0) {
        // Relativistic vortex swirl into the black hole event horizon
        const toHole = blackHolePos.clone().sub(d.mesh.position);
        const dist = Math.max(0.15, toHole.length());
        const dir = toHole.divideScalar(dist);
        const tangent = new THREE.Vector3(-dir.z, 0.3, dir.x).normalize();

        d.velocity.addScaledVector(dir, blackHolePull * dt * (2.6 / Math.max(0.4, dist)));
        d.velocity.addScaledVector(tangent, blackHolePull * 0.72 * dt);
        d.velocity.multiplyScalar(0.965);
        d.mesh.position.addScaledVector(d.velocity, dt);
        d.mesh.rotation.x += d.angularVelocity.x * dt * 1.8;
        d.mesh.rotation.y += d.angularVelocity.y * dt * 1.8;

        if (dist < 0.28) {
          this.effectsGroup.remove(d.mesh);
          (d.mesh.material as THREE.Material).dispose();
          this.debris.splice(i, 1);
          continue;
        }
      } else {
        d.velocity.y -= 9.5 * dt;
        d.mesh.position.addScaledVector(d.velocity, dt);
        d.mesh.rotation.x += d.angularVelocity.x * dt;
        d.mesh.rotation.y += d.angularVelocity.y * dt;
        d.mesh.rotation.z += d.angularVelocity.z * dt;

        // Floor bounce
        if (d.mesh.position.y < floorY + d.radius) {
          d.mesh.position.y = floorY + d.radius;
          const speed = Math.abs(d.velocity.y);
          if (speed > 1.2 && d.bounces < 3) {
            this.sound.playDebrisBounce(d.mesh.position, speed / 5, d.isGlass);
          }
          d.velocity.y = speed * (d.isGlass ? 0.38 : 0.44);
          d.velocity.x *= 0.8;
          d.velocity.z *= 0.8;
          d.angularVelocity.multiplyScalar(0.75);
          d.bounces++;
        }

        // Keep inside approximate room boundaries
        if (d.mesh.position.y > ceilingY - d.radius) {
          d.mesh.position.y = ceilingY - d.radius;
          d.velocity.y = -Math.abs(d.velocity.y) * 0.45;
        }
        if (Math.abs(d.mesh.position.x) > hw - d.radius) {
          d.mesh.position.x = Math.sign(d.mesh.position.x) * (hw - d.radius);
          d.velocity.x *= -0.52;
        }
        if (Math.abs(d.mesh.position.z) > hd - d.radius) {
          d.mesh.position.z = Math.sign(d.mesh.position.z) * (hd - d.radius);
          d.velocity.z *= -0.52;
        }
      }

      if (d.age >= d.maxAge) {
        this.effectsGroup.remove(d.mesh);
        (d.mesh.material as THREE.Material).dispose();
        this.debris.splice(i, 1);
      }
    }

    // 3. Update expanding dust puffs
    for (let i = this.dust.length - 1; i >= 0; i--) {
      const puff = this.dust[i];
      puff.age += dt;
      const t = puff.age / puff.maxAge;
      puff.mesh.position.addScaledVector(puff.velocity, dt);
      puff.velocity.multiplyScalar(0.95);
      puff.mesh.scale.setScalar(puff.startScale * (1 + t * 2.4));
      (puff.mesh.material as THREE.MeshBasicMaterial).opacity = 0.34 * (1 - t);

      if (puff.age >= puff.maxAge) {
        this.effectsGroup.remove(puff.mesh);
        (puff.mesh.material as THREE.Material).dispose();
        this.dust.splice(i, 1);
      }
    }
  }

  public setBreachesVisible(visible: boolean): void {
    for (const obj of this.breaches) {
      obj.visible = visible;
    }
  }

  public clearAll(): void {
    for (const p of this.projectiles) {
      this.effectsGroup.remove(p.mesh);
      (p.mesh.material as THREE.Material).dispose();
    }
    this.projectiles = [];

    for (const d of this.debris) {
      this.effectsGroup.remove(d.mesh);
      (d.mesh.material as THREE.Material).dispose();
    }
    this.debris = [];

    for (const puff of this.dust) {
      this.effectsGroup.remove(puff.mesh);
      (puff.mesh.material as THREE.Material).dispose();
    }
    this.dust = [];

    // Remove all anchored breach meshes & slash scar groups
    while (this.effectsGroup.children.length > 0) {
      const child = this.effectsGroup.children[0];
      this.anchors.removeAnchorForObject(child);
      this.effectsGroup.remove(child);
    }
    for (const mat of this.breachMaterials) {
      mat.dispose();
    }
    this.breaches = [];
    this.breachMaterials = [];
    this.grabbedDebris.left = null;
    this.grabbedDebris.right = null;
    this.grabbedProp.left = null;
    this.grabbedProp.right = null;
    this.totalHits = 0;
  }
}
