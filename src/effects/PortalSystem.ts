import * as THREE from 'three';
import type { SoundEngine } from '../audio/SoundEngine';
import type { SpatialAnchorManager } from '../xr/SpatialAnchorManager';

interface SpatialPortal {
  id: string;
  group: THREE.Group;
  interiorMat: THREE.ShaderMaterial;
  ringMesh: THREE.Mesh;
  sparkPoints: THREE.Points;
  sparkAngles: Float32Array;
  sparkRadii: Float32Array;
  openProgress: number;
  targetScale: number;
  tintVariant: number;
}

/**
 * Custom GLSL Stereoscopic Raymarched Dimensional Portal Shader:
 * Renders a parallax cosmic crystal cavern receding deep behind any physical
 * Quest 3 wall, floor, or ceiling — zero stencil glitches across stereo XR views!
 */
function createPortalInteriorMaterial(variant: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 },
      uOpen: { value: 0 },
      uVariant: { value: variant }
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
      uniform float uOpen;
      uniform float uVariant;

      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying vec3 vWorldTangent;
      varying vec3 vWorldBitangent;

      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
      }

      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
          mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }

      void main() {
        vec2 p = vUv * 2.0 - 1.0;
        // Elliptical portal proportions
        vec2 ep = vec2(p.x * 1.15, p.y * 0.92);
        float r = length(ep);
        if (r > 1.0) discard;

        // Per-eye stereoscopic parallax vector into the dimensional corridor
        vec3 viewDir = normalize(vWorldPos - cameraPosition);
        float vn = max(0.28, abs(dot(viewDir, vWorldNormal)));
        vec2 parallax = vec2(
          dot(viewDir, vWorldTangent),
          dot(viewDir, vWorldBitangent)
        ) / vn;

        // Palette: Portal A = warm molten amber & teal rift; Portal B = glacier cyan & solar gold
        vec3 rimColor = uVariant < 0.5 ? vec3(1.0, 0.62, 0.22) : vec3(0.32, 0.92, 0.98);
        vec3 deepColorA = uVariant < 0.5 ? vec3(0.03, 0.10, 0.16) : vec3(0.04, 0.14, 0.18);
        vec3 deepColorB = uVariant < 0.5 ? vec3(0.16, 0.36, 0.44) : vec3(0.38, 0.22, 0.08);

        // Multi-layer infinite parallax tunnel rings inside the portal
        vec3 col = deepColorA;
        for (int i = 1; i <= 5; i++) {
          float fi = float(i);
          float depth = fi * 0.26;
          vec2 lp = ep * (1.0 + depth * 0.7) + parallax * depth * 0.48;
          float lr = length(lp);
          float ang = atan(lp.y, lp.x) + uTime * (0.28 + fi * 0.12) * (mod(fi, 2.0) == 0.0 ? 1.0 : -1.0);
          float wave = 0.05 * sin(ang * 5.0 + uTime * 2.0);
          float ring = smoothstep(0.06, 0.0, abs(lr - (0.68 - fi * 0.07) + wave));
          float fog = noise(lp * 2.6 + vec2(uTime * 0.15, -fi));
          col += mix(deepColorB, rimColor, fi / 5.5) * ring * (0.34 / fi);
          col += deepColorB * fog * 0.08;
        }

        // Deep parallax starfield at infinity
        vec2 starUv = ep + parallax * 1.15;
        vec2 starCell = floor((starUv + 5.0) * 28.0);
        float star = step(0.955, hash(starCell)) * (0.6 + 0.4 * sin(uTime * 4.0 + hash(starCell) * 30.0));
        col += vec3(0.95, 0.98, 1.0) * star * smoothstep(0.95, 0.35, r);

        // Swirling plasma event horizon rim
        float angle = atan(ep.y, ep.x);
        float swirl = noise(vec2(angle * 3.5 + uTime * 2.6, r * 7.0 - uTime * 1.8));
        float rimBand = smoothstep(0.74, 0.96, r) * (0.75 + 0.45 * swirl);
        float outerFeather = 1.0 - smoothstep(0.93, 1.0, r);

        col = mix(col, rimColor * 1.55, rimBand);
        // Subtle bright white-hot inner lip
        col += vec3(1.0, 0.96, 0.88) * smoothstep(0.88, 0.95, r) * outerFeather * 0.85;

        gl_FragColor = vec4(col, outerFeather * smoothstep(0.0, 0.25, uOpen));
      }
    `
  });
}

/**
 * Manages spatially anchored dimensional portals across real-world walls,
 * floors, and ceilings — including Quest 3 persistent anchor support.
 */
export class PortalSystem {
  public readonly portalsGroup = new THREE.Group();
  private portals: SpatialPortal[] = [];
  private idCounter = 0;
  private readonly maxPortals = 6;
  private portalTemplate: THREE.ShaderMaterial;
  private sharedDiscGeo = new THREE.PlaneGeometry(1, 1);

  constructor(
    scene: THREE.Scene,
    private readonly anchors: SpatialAnchorManager,
    private readonly sound: SoundEngine
  ) {
    this.portalsGroup.name = 'DestroyXR_Portals';
    this.portalTemplate = createPortalInteriorMaterial(0);
    scene.add(this.portalsGroup);
  }

  public warmUp(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera): void {
    const dummy = new THREE.Mesh(this.sharedDiscGeo, this.portalTemplate);
    dummy.position.set(0, -40, 0);
    dummy.scale.setScalar(0.01);
    scene.add(dummy);
    renderer.compile(scene, camera);
    scene.remove(dummy);
  }

  public getPortalCount(): number {
    return this.portals.length;
  }

  /**
   * Opens a new spatially anchored portal flush against a surface (or floating
   * in space facing the user).
   */
  public spawnPortal(
    position: THREE.Vector3,
    normal: THREE.Vector3,
    radius = 0.68,
    persistAnchor = true
  ): THREE.Group {
    // Keep portal count tidy so persistent anchor budget stays within Quest's limit of 8
    if (this.portals.length >= this.maxPortals) {
      const oldest = this.portals.shift()!;
      this.disposePortal(oldest);
    }

    const variant = this.idCounter % 2;
    const id = `portal-${++this.idCounter}`;
    const group = new THREE.Group();
    group.position.copy(position).addScaledVector(normal, 0.028);
    group.lookAt(group.position.clone().add(normal));

    // Clone from pre-warmed stereoscopic parallax interior template
    const interiorMat = this.portalTemplate.clone();
    interiorMat.uniforms = {
      uTime: { value: 0 },
      uOpen: { value: 0 },
      uVariant: { value: variant }
    };
    const disc = new THREE.Mesh(this.sharedDiscGeo, interiorMat);
    disc.scale.set(radius * 2.1, radius * 2.45, 1);
    group.add(disc);

    // Sculpted glowing outer torus rim
    const rimColor = variant === 0 ? 0xff9e44 : 0x52e5f5;
    const ringMesh = new THREE.Mesh(
      new THREE.TorusGeometry(radius * 0.94, 0.022, 10, 36),
      new THREE.MeshBasicMaterial({
        color: rimColor,
        transparent: true,
        opacity: 0.85
      })
    );
    ringMesh.scale.set(0.87, 1.09, 1);
    group.add(ringMesh);

    // Orbiting dimensional spark ring particles
    const sparkCount = 44;
    const sparkPositions = new Float32Array(sparkCount * 3);
    const sparkAngles = new Float32Array(sparkCount);
    const sparkRadii = new Float32Array(sparkCount);
    for (let i = 0; i < sparkCount; i++) {
      sparkAngles[i] = (i / sparkCount) * Math.PI * 2;
      sparkRadii[i] = radius * (0.86 + Math.random() * 0.2);
      sparkPositions[i * 3] = Math.cos(sparkAngles[i]) * sparkRadii[i] * 0.88;
      sparkPositions[i * 3 + 1] = Math.sin(sparkAngles[i]) * sparkRadii[i] * 1.1;
      sparkPositions[i * 3 + 2] = (Math.random() - 0.5) * 0.08;
    }
    const sparkGeo = new THREE.BufferGeometry();
    sparkGeo.setAttribute('position', new THREE.BufferAttribute(sparkPositions, 3));
    const sparkPoints = new THREE.Points(
      sparkGeo,
      new THREE.PointsMaterial({
        color: variant === 0 ? 0xffd28a : 0xa6f9ff,
        size: 0.036,
        transparent: true,
        opacity: 0.9,
        blending: THREE.AdditiveBlending,
        depthWrite: false
      })
    );
    group.add(sparkPoints);

    group.scale.setScalar(0.02);
    this.portalsGroup.add(group);
    this.anchors.anchorObject(group, 'portal', persistAnchor);

    this.portals.push({
      id,
      group,
      interiorMat,
      ringMesh,
      sparkPoints,
      sparkAngles,
      sparkRadii,
      openProgress: 0,
      targetScale: 1,
      tintVariant: variant
    });

    this.sound.playPortalOpen(position);
    return group;
  }

  public update(
    dt: number,
    elapsedTime: number,
    blackHolePos: THREE.Vector3 | null,
    blackHolePull = 0
  ): void {
    for (let i = this.portals.length - 1; i >= 0; i--) {
      const portal = this.portals[i];
      portal.openProgress = Math.min(1, portal.openProgress + dt * 2.8);
      portal.interiorMat.uniforms.uTime.value = elapsedTime;
      portal.interiorMat.uniforms.uOpen.value = portal.openProgress;

      // Elastic scale-in curve
      const easeOut = 1 - Math.pow(1 - portal.openProgress, 3);
      if (blackHolePos && blackHolePull > 0) {
        // Portals destabilize & get pulled into the Black Hole!
        portal.group.position.lerp(blackHolePos, Math.min(1, dt * 0.85 * blackHolePull));
        portal.group.rotation.z += dt * 4.2;
        portal.targetScale = Math.max(0.02, portal.targetScale - dt * 0.32 * blackHolePull);
        portal.group.scale.setScalar(portal.targetScale);
        if (portal.targetScale <= 0.05) {
          this.disposePortal(portal);
          this.portals.splice(i, 1);
          continue;
        }
      } else {
        portal.group.scale.setScalar(easeOut * portal.targetScale);
      }

      // Orbit sparks around portal perimeter
      const posAttr = portal.sparkPoints.geometry.attributes.position as THREE.BufferAttribute;
      for (let s = 0; s < portal.sparkAngles.length; s++) {
        portal.sparkAngles[s] += dt * (portal.tintVariant === 0 ? 1.8 : -1.8);
        const a = portal.sparkAngles[s];
        const r = portal.sparkRadii[s] + Math.sin(elapsedTime * 5 + s) * 0.025;
        posAttr.setXYZ(
          s,
          Math.cos(a) * r * 0.88,
          Math.sin(a) * r * 1.1,
          Math.sin(elapsedTime * 3 + s) * 0.05
        );
      }
      posAttr.needsUpdate = true;
    }
  }

  private disposePortal(portal: SpatialPortal): void {
    this.anchors.removeAnchorForObject(portal.group);
    this.portalsGroup.remove(portal.group);
    portal.interiorMat.dispose();
    portal.ringMesh.geometry.dispose();
    (portal.ringMesh.material as THREE.Material).dispose();
    portal.sparkPoints.geometry.dispose();
    (portal.sparkPoints.material as THREE.Material).dispose();
  }

  public clearAll(): void {
    for (const p of this.portals) {
      this.disposePortal(p);
    }
    this.portals = [];
  }
}
