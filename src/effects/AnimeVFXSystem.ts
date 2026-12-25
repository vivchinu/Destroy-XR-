import * as THREE from 'three';
import type { SoundEngine } from '../audio/SoundEngine';

interface StarburstSlot {
  group: THREE.Group;
  starMat: THREE.ShaderMaterial;
  airDomeMesh: THREE.Mesh;
  airDomeMat: THREE.ShaderMaterial;
  lightningCyan: THREE.LineSegments;
  lightningBlack: THREE.LineSegments;
  active: boolean;
  age: number;
  maxAge: number;
  maxScale: number;
}

interface FireballSlot {
  group: THREE.Group;
  innerCore: THREE.Mesh;
  outerShell: THREE.Mesh;
  smokePuffs: Array<{ mesh: THREE.Mesh; vel: THREE.Vector3; baseScale: number }>;
  active: boolean;
  age: number;
  maxAge: number;
}

interface PinchBlastSlot {
  group: THREE.Group;
  domeMesh: THREE.Mesh;
  domeMat: THREE.ShaderMaterial;
  starMesh: THREE.Mesh;
  starMat: THREE.ShaderMaterial;
  bolts: THREE.LineSegments;
  active: boolean;
  age: number;
  maxAge: number;
  maxScale: number;
}

interface SnapFlashSlot {
  group: THREE.Group;
  mesh: THREE.Mesh;
  mat: THREE.ShaderMaterial;
  active: boolean;
  age: number;
  maxAge: number;
}

export interface HollowOrb {
  group: THREE.Group;
  coreMat: THREE.ShaderMaterial;
  tailMesh: THREE.Mesh;
  arcs: THREE.LineSegments;
  velocity: THREE.Vector3;
  age: number;
  maxAge: number;
  power: number;
  portalRedirectCooldown: number;
  supercharged: boolean;
}

/**
 * Custom GLSL Manga Ink Impact-Frame Shader:
 * Single-beat high-contrast black-and-white manga flash with radial speed lines
 * and blazing diagonal slash/impact accent.
 */
function createMangaImpactFrameMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthTest: false,
    depthWrite: false,
    uniforms: {
      uProgress: { value: 1.0 },
      uSlashAngle: { value: 0.25 },
      uAccentColor: { value: new THREE.Color(0xff245c) },
      uSeed: { value: 1.0 }
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uProgress;
      uniform float uSlashAngle;
      uniform vec3 uAccentColor;
      uniform float uSeed;
      varying vec2 vUv;

      float hash(float n) {
        return fract(sin(n) * 43758.5453123);
      }

      void main() {
        if (uProgress >= 1.0) discard;

        vec2 p = vUv * 2.0 - 1.0;
        float r = length(p);
        float angle = atan(p.y, p.x);

        float sector = floor((angle + 3.14159) * 14.0 + uSeed * 7.0);
        float spike = hash(sector);
        float speedLines = step(0.58, sin(angle * 36.0 + spike * 6.0) * 0.5 + 0.5)
                         * smoothstep(0.24, 0.78, r);

        float rings = step(0.74, sin(r * 28.0 - uProgress * 22.0) * 0.5 + 0.5)
                    * smoothstep(0.18, 0.92, r);

        float cs = cos(uSlashAngle);
        float sn = sin(uSlashAngle);
        vec2 rp = vec2(p.x * cs - p.y * sn, p.x * sn + p.y * cs);
        float slashTaper = pow(max(0.0, 1.0 - abs(rp.x) * 0.75), 0.7);
        float slashCore = exp(-abs(rp.y) * 28.0 / max(0.15, slashTaper));
        float slashRim = exp(-abs(rp.y) * 9.0 / max(0.15, slashTaper));

        float inkIntensity = (1.0 - smoothstep(0.35, 0.72, uProgress));
        float monoPattern = clamp(speedLines * 0.85 + rings * 0.55, 0.0, 1.0);
        vec3 mangaBw = mix(vec3(0.02, 0.02, 0.03), vec3(0.98, 0.98, 1.0), step(0.46, monoPattern));

        vec3 slashCol = mix(uAccentColor * 1.45, vec3(1.0, 0.98, 0.99), clamp(slashCore * 1.3, 0.0, 1.0));
        vec3 col = mix(mangaBw, slashCol, clamp(slashRim, 0.0, 1.0));

        float edgeMask = smoothstep(0.08, 0.65, r);
        float alpha = max(
          inkIntensity * (0.46 + edgeMask * 0.44),
          slashRim * (1.0 - smoothstep(0.5, 1.0, uProgress))
        );

        if (alpha < 0.01) discard;
        gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.94));
      }
    `
  });
}

/**
 * Custom GLSL Jagged Manga Starburst & Halftone Air-Fracture Shader for Quake Fist!
 */
function createQuakeStarburstMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 },
      uProgress: { value: 0 },
      uColorOuter: { value: new THREE.Color(0xff204e) },
      uColorInner: { value: new THREE.Color(0x52e5ff) }
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uProgress;
      uniform vec3 uColorOuter;
      uniform vec3 uColorInner;
      varying vec2 vUv;

      void main() {
        vec2 p = vUv * 2.0 - 1.0;
        float r = length(p);
        float a = atan(p.y, p.x);

        float spikes = 0.68 + 0.25 * abs(sin(a * 7.0 + uTime * 3.0)) + 0.08 * sin(a * 19.0);
        if (r > spikes) discard;

        vec2 hatch = abs(fract((p * 14.0)) - 0.5);
        float crosshatch = step(0.36, max(hatch.x, hatch.y));
        float crackLines = smoothstep(0.90, 0.99, abs(sin(a * 11.0 + r * 6.0)));

        float ringBand = smoothstep(spikes - 0.16, spikes - 0.02, r);
        float coreGlow = smoothstep(0.38, 0.02, r);

        vec3 mangaInterior = mix(vec3(0.04, 0.05, 0.09), vec3(0.97, 0.98, 1.0), crosshatch * 0.7 + crackLines);
        vec3 col = mix(mangaInterior, uColorInner * 1.45, coreGlow);
        col = mix(col, uColorOuter * 1.45, ringBand * 0.88);
        col = mix(col, vec3(1.0), smoothstep(0.18, 0.0, r));

        float fade = 1.0 - smoothstep(0.52, 1.0, uProgress);
        gl_FragColor = vec4(col, fade * 0.94);
      }
    `
  });
}

/**
 * Custom GLSL 3D Shattered Air-Glass Dome Shader for Quake Fist ("Gura-Gura / Black Flash"):
 * Cracks the air itself around the punch into crystalline white-cyan fractured panes!
 */
function createAirFractureDomeMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uProgress: { value: 0 },
      uTime: { value: 0 }
    },
    vertexShader: /* glsl */ `
      varying vec3 vNormal;
      varying vec3 vViewDir;
      varying vec3 vPos;
      void main() {
        vPos = normalize(position);
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vNormal = normalize(mat3(modelMatrix) * normal);
        vViewDir = normalize(cameraPosition - wp.xyz);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uProgress;
      uniform float uTime;
      varying vec3 vNormal;
      varying vec3 vViewDir;
      varying vec3 vPos;

      float hash2(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
      }

      float noise2(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash2(i), hash2(i + vec2(1.0, 0.0)), u.x),
          mix(hash2(i + vec2(0.0, 1.0)), hash2(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }

      void main() {
        float ndv = abs(dot(normalize(vNormal), normalize(vViewDir)));
        float fresnel = pow(1.0 - ndv, 2.1);

        // Organic jagged Voronoi-like shattered air-glass fracture veins (zero uniform grid!)
        vec2 sp = vec2(atan(vPos.z, vPos.x), asin(clamp(vPos.y, -1.0, 1.0)));
        float warp = noise2(sp * 4.2 + 1.7) * 0.65;
        float rAngle = atan(vPos.y, vPos.x + 0.001) + warp;
        float spoke = smoothstep(0.955, 0.996, abs(sin(rAngle * 5.0 + noise2(sp * 7.0) * 1.4)));
        float ridgeA = smoothstep(0.95, 0.995, 1.0 - abs(noise2(sp * 5.5 + vec2(warp, -warp)) - 0.5) * 2.0);
        float ridgeB = smoothstep(0.96, 0.996, 1.0 - abs(noise2(sp * 9.5 + vec2(3.1, 1.9)) - 0.5) * 2.0);
        float fractures = clamp(spoke * 0.95 + ridgeA * 0.85 + ridgeB * 0.7, 0.0, 1.0);

        float inkSeam = smoothstep(0.45, 0.82, fractures) * (1.0 - smoothstep(0.84, 1.0, fractures));
        vec3 glassCol = mix(vec3(0.42, 0.92, 1.0), vec3(1.0, 0.99, 1.0), fractures * 0.9 + fresnel * 0.45);
        glassCol = mix(glassCol, vec3(0.05, 0.07, 0.12), inkSeam * 0.75);
        glassCol += vec3(1.0, 0.16, 0.44) * fresnel * (1.0 - uProgress) * 1.05;

        float fade = 1.0 - smoothstep(0.42, 1.0, uProgress);
        float alpha = (fractures * 0.88 + fresnel * 0.52) * fade;
        if (alpha < 0.015) discard;
        gl_FragColor = vec4(glassCol, clamp(alpha, 0.0, 0.92));
      }
    `
  });
}

/**
 * Custom GLSL Swirling Twin-Polarity Anime Plasma Core for Pinch Blast ("Hollow"):
 * Blinding white core, spiraling crimson-magenta & electric-cyan bands, crisp cel edge!
 */
function createPinchBlastOrbMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uSupercharged: { value: 0 }
    },
    vertexShader: /* glsl */ `
      varying vec3 vNormal;
      varying vec3 vViewDir;
      varying vec3 vLocal;
      void main() {
        vLocal = normalize(position);
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vNormal = normalize(mat3(modelMatrix) * normal);
        vViewDir = normalize(cameraPosition - wp.xyz);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uSupercharged;
      varying vec3 vNormal;
      varying vec3 vViewDir;
      varying vec3 vLocal;

      void main() {
        float ndv = clamp(abs(dot(normalize(vNormal), normalize(vViewDir))), 0.0, 1.0);
        float ang = atan(vLocal.y, vLocal.x);
        float swirl = sin(ang * 5.0 + vLocal.z * 10.0 - uTime * 16.0) * 0.5 + 0.5;
        float bands = step(0.46, swirl);

        vec3 crimson = mix(vec3(1.0, 0.16, 0.46), vec3(1.0, 0.65, 0.16), uSupercharged);
        vec3 cyan = vec3(0.24, 0.94, 1.0);
        vec3 coreWhite = vec3(1.0, 0.99, 1.0);

        vec3 plasma = mix(crimson, cyan, bands);
        vec3 col = mix(plasma * 1.35, coreWhite * 1.6, smoothstep(0.42, 0.85, ndv));
        // Bold crisp anime ink rim around the plasma sphere
        float inkRim = smoothstep(0.28, 0.12, ndv);
        col = mix(col, vec3(0.04, 0.05, 0.10), inkRim * 0.85);

        gl_FragColor = vec4(col, 1.0);
      }
    `
  });
}

/**
 * Custom GLSL Cel-Shaded Pinch Blast Detonation Dome Shader:
 * Expanding ink-rimmed plasma shock dome with concentric manga blast stripes!
 */
function createPinchBlastDomeMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uProgress: { value: 0 },
      uTime: { value: 0 },
      uSupercharged: { value: 0 }
    },
    vertexShader: /* glsl */ `
      varying vec3 vNormal;
      varying vec3 vViewDir;
      varying vec3 vLocal;
      void main() {
        vLocal = normalize(position);
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vNormal = normalize(mat3(modelMatrix) * normal);
        vViewDir = normalize(cameraPosition - wp.xyz);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uProgress;
      uniform float uTime;
      uniform float uSupercharged;
      varying vec3 vNormal;
      varying vec3 vViewDir;
      varying vec3 vLocal;

      void main() {
        float ndv = clamp(abs(dot(normalize(vNormal), normalize(vViewDir))), 0.0, 1.0);
        float fresnel = pow(1.0 - ndv, 1.8);
        float bands = step(0.45, sin(vLocal.y * 16.0 - uTime * 18.0 + vLocal.x * 8.0) * 0.5 + 0.5);

        vec3 colA = mix(vec3(1.0, 0.18, 0.52), vec3(1.0, 0.68, 0.18), uSupercharged);
        vec3 colB = vec3(0.26, 0.95, 1.0);
        vec3 col = mix(colA, colB, bands);
        col = mix(col, vec3(1.0, 0.99, 1.0), smoothstep(0.65, 0.95, fresnel) * (1.0 - uProgress));

        // Crisp dark manga rim outline
        float inkEdge = smoothstep(0.24, 0.08, ndv);
        col = mix(col, vec3(0.05, 0.06, 0.12), inkEdge * 0.78);

        float fade = 1.0 - smoothstep(0.45, 1.0, uProgress);
        float alpha = (0.28 + fresnel * 0.72) * fade;
        if (alpha < 0.015) discard;
        gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.94));
      }
    `
  });
}

/**
 * Custom GLSL Pinch-Snap Fingertip Flash Shader (4-point anime star snap!).
 */
function createSnapFlashMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uProgress: { value: 0 }
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uProgress;
      varying vec2 vUv;
      void main() {
        vec2 p = vUv * 2.0 - 1.0;
        float r = length(p);
        float starH = exp(-abs(p.y) * 16.0) * exp(-abs(p.x) * 2.4);
        float starV = exp(-abs(p.x) * 16.0) * exp(-abs(p.y) * 2.4);
        float core = exp(-r * 6.5);
        float intensity = clamp(starH + starV + core * 1.4, 0.0, 1.6);

        vec3 col = mix(vec3(1.0, 0.22, 0.54), vec3(0.32, 0.96, 1.0), step(0.0, p.x * p.y));
        col = mix(col, vec3(1.0), clamp(core * 1.2, 0.0, 1.0));

        float fade = 1.0 - uProgress;
        float alpha = intensity * fade;
        if (alpha < 0.015) discard;
        gl_FragColor = vec4(col * 1.4, clamp(alpha, 0.0, 1.0));
      }
    `
  });
}

const _upAxis = new THREE.Vector3(0, 1, 0);
const _camWorldPos = new THREE.Vector3();

/**
 * High-Impact Cel-Shaded Anime VFX Engine:
 * 1) Stereo-safe monochrome Manga Impact Frame
 * 2) Overhauled QUAKE FIST ("Gura-Gura + Black Flash"): 3D Air-Fracture Glass Dome,
 *    dual-layer crimson/black 3D lightning arcs, jagged manga starburst, and
 *    multi-tone cel-shaded cartoon fireball + 10 billowing ink-outlined smoke puffs!
 * 3) Overhauled PINCH BLAST ("Hollow"): fingertip star-snap flash, GLSL twin-polarity
 *    cel plasma orb with ink rim + tapered energy wake + crackling arcs, and
 *    expanding cel-shaded plasma shock dome detonation!
 */
export class AnimeVFXSystem {
  public readonly vfxGroup = new THREE.Group();

  private impactMesh: THREE.Mesh;
  private impactMat: THREE.ShaderMaterial;
  private impactAge = 1;
  private impactDuration = 0.175;
  private lastImpactTime = -10;
  private reducedMotion = false;

  private starbursts: StarburstSlot[] = [];
  private fireballs: FireballSlot[] = [];
  private pinchBlasts: PinchBlastSlot[] = [];
  private snapFlashes: SnapFlashSlot[] = [];
  public readonly hollowOrbs: HollowOrb[] = [];

  // Hand Quake Charge Aura (ring-free crackling anime energy sphere!)
  private quakeChargeGroup = new THREE.Group();
  private quakeCoreMesh: THREE.Mesh;
  private quakeArcsMesh: THREE.LineSegments;

  private sharedPlaneGeo = new THREE.PlaneGeometry(1, 1);
  private orbGeo = new THREE.IcosahedronGeometry(0.24, 2);
  private tailGeo = new THREE.ConeGeometry(0.18, 1.45, 7);
  private outlineMat = new THREE.MeshBasicMaterial({ color: 0x0e121c, side: THREE.BackSide });
  private pinchOrbTemplate: THREE.ShaderMaterial;

  constructor(
    scene: THREE.Scene,
    camera: THREE.Camera,
    private readonly sound: SoundEngine
  ) {
    this.vfxGroup.name = 'DestroyXR_AnimeVFX';
    scene.add(this.vfxGroup);

    const mq = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    this.reducedMotion = Boolean(mq?.matches);
    mq?.addEventListener?.('change', (ev) => {
      this.reducedMotion = ev.matches;
    });

    this.pinchOrbTemplate = createPinchBlastOrbMaterial();

    // 1. Stereo-safe Manga Impact Frame quad
    this.impactMat = createMangaImpactFrameMaterial();
    this.impactMesh = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 1.8), this.impactMat);
    this.impactMesh.position.set(0, 0, -0.45);
    this.impactMesh.renderOrder = 999;
    this.impactMesh.frustumCulled = false;
    this.impactMesh.visible = false;
    camera.add(this.impactMesh);

    // 2. Pooled Overhauled Quake Fist Starbursts + 3D Air-Fracture Glass Domes + Black Flash Arcs
    const airDomeGeo = new THREE.IcosahedronGeometry(0.95, 1);
    for (let i = 0; i < 4; i++) {
      const group = new THREE.Group();
      const starMat = createQuakeStarburstMaterial();
      const starMesh = new THREE.Mesh(this.sharedPlaneGeo, starMat);
      group.add(starMesh);

      const airDomeMat = createAirFractureDomeMaterial();
      const airDomeMesh = new THREE.Mesh(airDomeGeo, airDomeMat);
      group.add(airDomeMesh);

      const makeBoltLines = (colorHex: number) => {
        const buf = new Float32Array(14 * 4 * 2 * 3);
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(buf, 3));
        return new THREE.LineSegments(
          geo,
          new THREE.LineBasicMaterial({ color: colorHex, transparent: true, opacity: 0.96 })
        );
      };
      const lightningCyan = makeBoltLines(0xff245c); // Crimson Black-Flash sparks
      const lightningBlack = makeBoltLines(0x0b0d14); // Pitch-black ink bolts!
      group.add(lightningCyan, lightningBlack);

      group.visible = false;
      this.vfxGroup.add(group);
      this.starbursts.push({
        group,
        starMat,
        airDomeMesh,
        airDomeMat,
        lightningCyan,
        lightningBlack,
        active: false,
        age: 0,
        maxAge: 0.78,
        maxScale: 4.8
      });
    }

    // 3. Pooled Multi-Tone Cel-Shaded Cartoon Fireballs + 10 Billowing Smoke Puffs
    const smokeGeo = new THREE.IcosahedronGeometry(0.46, 1);
    const outerFireGeo = new THREE.IcosahedronGeometry(1.0, 1);
    const innerFireGeo = new THREE.IcosahedronGeometry(0.68, 1);
    for (let i = 0; i < 4; i++) {
      const group = new THREE.Group();
      const outerShell = new THREE.Mesh(outerFireGeo, new THREE.MeshBasicMaterial({ color: 0xff541c }));
      const shellOutline = new THREE.Mesh(outerFireGeo, this.outlineMat);
      shellOutline.scale.setScalar(1.07);
      outerShell.add(shellOutline);

      const innerCore = new THREE.Mesh(innerFireGeo, new THREE.MeshBasicMaterial({ color: 0xffe46b }));
      group.add(outerShell, innerCore);

      const smokePuffs: FireballSlot['smokePuffs'] = [];
      for (let p = 0; p < 10; p++) {
        const puff = new THREE.Mesh(
          smokeGeo,
          new THREE.MeshBasicMaterial({
            color: p % 3 === 0 ? 0xf2f4f8 : p % 3 === 1 ? 0xc8ceda : 0x8d95a6,
            transparent: true,
            opacity: 0.94
          })
        );
        const puffOutline = new THREE.Mesh(smokeGeo, this.outlineMat);
        puffOutline.scale.setScalar(1.08);
        puff.add(puffOutline);
        group.add(puff);
        smokePuffs.push({
          mesh: puff,
          vel: new THREE.Vector3(),
          baseScale: 0.65 + (p % 3) * 0.38
        });
      }

      group.visible = false;
      this.vfxGroup.add(group);
      this.fireballs.push({
        group,
        innerCore,
        outerShell,
        smokePuffs,
        active: false,
        age: 0,
        maxAge: 1.4
      });
    }

    // 4. Pooled Pinch Blast Detonation Domes (expanding cel-shaded magenta-cyan plasma blast!)
    const blastDomeGeo = new THREE.IcosahedronGeometry(1.0, 2);
    for (let i = 0; i < 5; i++) {
      const group = new THREE.Group();
      const domeMat = createPinchBlastDomeMaterial();
      const domeMesh = new THREE.Mesh(blastDomeGeo, domeMat);
      const starMat = createQuakeStarburstMaterial();
      starMat.uniforms.uColorOuter.value.setHex(0xff1e62);
      starMat.uniforms.uColorInner.value.setHex(0x3af0ff);
      const starMesh = new THREE.Mesh(this.sharedPlaneGeo, starMat);
      starMesh.scale.setScalar(1.6);

      const boltBuf = new Float32Array(12 * 3 * 2 * 3);
      const boltGeo = new THREE.BufferGeometry();
      boltGeo.setAttribute('position', new THREE.BufferAttribute(boltBuf, 3));
      const bolts = new THREE.LineSegments(
        boltGeo,
        new THREE.LineBasicMaterial({ color: 0x62f4ff, transparent: true, opacity: 0.96 })
      );

      group.add(domeMesh, starMesh, bolts);
      group.visible = false;
      this.vfxGroup.add(group);
      this.pinchBlasts.push({
        group,
        domeMesh,
        domeMat,
        starMesh,
        starMat,
        bolts,
        active: false,
        age: 0,
        maxAge: 0.62,
        maxScale: 3.4
      });
    }

    // 5. Pooled Fingertip Pinch-Snap Flashes
    for (let i = 0; i < 6; i++) {
      const group = new THREE.Group();
      const mat = createSnapFlashMaterial();
      const mesh = new THREE.Mesh(this.sharedPlaneGeo, mat);
      group.add(mesh);
      group.visible = false;
      this.vfxGroup.add(group);
      this.snapFlashes.push({ group, mesh, mat, active: false, age: 0, maxAge: 0.22 });
    }

    // 6. Stylized Quake Fist Charge Aura (zero rings — crackling Black Flash + Cyan arcs!)
    this.quakeCoreMesh = new THREE.Mesh(
      new THREE.IcosahedronGeometry(0.085, 1),
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9 })
    );
    const arcPositions = new Float32Array(10 * 3 * 2 * 3);
    const arcGeo = new THREE.BufferGeometry();
    arcGeo.setAttribute('position', new THREE.BufferAttribute(arcPositions, 3));
    this.quakeArcsMesh = new THREE.LineSegments(
      arcGeo,
      new THREE.LineBasicMaterial({ color: 0x52e5ff, transparent: true, opacity: 0.95 })
    );
    this.quakeChargeGroup.add(this.quakeCoreMesh, this.quakeArcsMesh);
    this.quakeChargeGroup.visible = false;
    this.vfxGroup.add(this.quakeChargeGroup);
  }

  public warmUp(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera): void {
    this.impactMesh.visible = true;
    this.impactMat.uniforms.uProgress.value = 0.99;
    const dummy = new THREE.Mesh(this.orbGeo, this.pinchOrbTemplate);
    dummy.position.set(0, -40, 0);
    scene.add(dummy);
    renderer.compile(scene, camera);
    scene.remove(dummy);
    this.impactMesh.visible = false;
    this.impactMat.uniforms.uProgress.value = 1.0;
  }

  public triggerImpactFrame(slashAngleRad = 0.22, accentHex = 0xff245c): void {
    if (this.reducedMotion) return;
    const now = performance.now() * 0.001;
    if (now - this.lastImpactTime < 0.65) return;
    this.lastImpactTime = now;

    this.impactAge = 0;
    this.impactMat.uniforms.uProgress.value = 0;
    this.impactMat.uniforms.uSlashAngle.value = slashAngleRad;
    this.impactMat.uniforms.uAccentColor.value.setHex(accentHex);
    this.impactMat.uniforms.uSeed.value = Math.random() * 100;
    this.impactMesh.visible = true;
  }

  public setQuakeChargeVisual(active: boolean, ratio: number, pos: THREE.Vector3): void {
    this.quakeChargeGroup.visible = active;
    if (!active) return;
    this.quakeChargeGroup.position.copy(pos);
    const s = 0.48 + ratio * 1.35;
    this.quakeChargeGroup.scale.setScalar(s);
    const arcMat = this.quakeArcsMesh.material as THREE.LineBasicMaterial;
    if (ratio < 0.48) arcMat.color.setHex(0x47e2ff);
    else if (ratio < 0.82) arcMat.color.setHex(0xffa63d);
    else arcMat.color.setHex(0xff1e56);

    const posAttr = this.quakeArcsMesh.geometry.attributes.position as THREE.BufferAttribute;
    let idx = 0;
    for (let b = 0; b < 10; b++) {
      const a = (b / 10) * Math.PI * 2 + Math.random() * 0.5;
      const elev = (Math.random() - 0.5) * 1.5;
      let cx = Math.cos(a) * 0.06;
      let cy = Math.sin(elev) * 0.06;
      let cz = Math.sin(a) * 0.06;
      for (let seg = 1; seg <= 3; seg++) {
        const r = 0.08 + seg * (0.06 + ratio * 0.045);
        const nx = Math.cos(a + (Math.random() - 0.5) * 0.6) * r;
        const ny = Math.sin(elev + (Math.random() - 0.5) * 0.6) * r;
        const nz = Math.sin(a + (Math.random() - 0.5) * 0.6) * r;
        posAttr.setXYZ(idx++, cx, cy, cz);
        posAttr.setXYZ(idx++, nx, ny, nz);
        cx = nx;
        cy = ny;
        cz = nz;
      }
    }
    posAttr.needsUpdate = true;
  }

  private fill3DBoltLines(lines: THREE.LineSegments, boltCount: number, segs: number, baseR: number, stepR: number): void {
    const posAttr = lines.geometry.attributes.position as THREE.BufferAttribute;
    let idx = 0;
    for (let b = 0; b < boltCount; b++) {
      const theta = (b / boltCount) * Math.PI * 2 + (Math.random() - 0.5) * 0.3;
      const phi = (Math.random() - 0.5) * 1.3;
      let cx = Math.cos(theta) * Math.cos(phi) * baseR;
      let cy = Math.sin(phi) * baseR;
      let cz = Math.sin(theta) * Math.cos(phi) * baseR;
      for (let seg = 1; seg <= segs; seg++) {
        const len = baseR + seg * stepR;
        const jt = theta + (Math.random() - 0.5) * 0.42;
        const jp = phi + (Math.random() - 0.5) * 0.42;
        const nx = Math.cos(jt) * Math.cos(jp) * len;
        const ny = Math.sin(jp) * len;
        const nz = Math.sin(jt) * Math.cos(jp) * len;
        posAttr.setXYZ(idx++, cx, cy, cz);
        posAttr.setXYZ(idx++, nx, ny, nz);
        cx = nx;
        cy = ny;
        cz = nz;
      }
    }
    posAttr.needsUpdate = true;
  }

  /**
   * OVERHAULED QUAKE FIST ("Gura-Gura Air-Shatter + Black Flash"):
   * 3D Shattered Air-Glass Dome + Crimson & Pitch-Black 3D Lightning Bolts +
   * Jagged Manga Starburst + Multi-Tone Cel Fireball + 10 Billowing Smoke Puffs!
   */
  public spawnQuakeBurst(
    position: THREE.Vector3,
    camera: THREE.Camera,
    power = 1.0,
    withFireball = true
  ): void {
    const slot = this.starbursts.find((s) => !s.active) ?? this.starbursts[0];
    slot.active = true;
    slot.age = 0;
    slot.maxAge = 0.78;
    slot.maxScale = 3.8 + power * 3.0;
    slot.group.position.copy(position);
    slot.group.scale.setScalar(0.35);
    slot.group.visible = true;
    slot.airDomeMat.uniforms.uProgress.value = 0;

    camera.getWorldPosition(_camWorldPos);
    slot.group.lookAt(_camWorldPos);

    this.fill3DBoltLines(slot.lightningCyan, 14, 4, 0.2, 0.28);
    this.fill3DBoltLines(slot.lightningBlack, 14, 4, 0.22, 0.3);

    if (withFireball) {
      this.spawnCartoonFireball(position, 1.0 + power * 0.35);
    }

    this.triggerImpactFrame((Math.random() - 0.5) * 0.65, 0xff1e56);
    this.sound.playQuakeBoom(position);
  }

  public spawnCartoonFireball(position: THREE.Vector3, scale = 1.0): void {
    const fb = this.fireballs.find((f) => !f.active) ?? this.fireballs[0];
    fb.active = true;
    fb.age = 0;
    fb.maxAge = 1.38;
    fb.group.position.copy(position);
    fb.group.visible = true;
    fb.outerShell.scale.setScalar(0.45 * scale);
    fb.innerCore.scale.setScalar(0.35 * scale);

    fb.smokePuffs.forEach((p, idx) => {
      const ang = (idx / fb.smokePuffs.length) * Math.PI * 2;
      const ringR = 0.45 + (idx % 2) * 0.35;
      p.mesh.position.set(Math.cos(ang) * ringR, 0.18, Math.sin(ang) * ringR);
      p.vel.set(
        Math.cos(ang) * (2.2 + Math.random() * 2.0),
        1.4 + Math.random() * 2.6,
        Math.sin(ang) * (2.2 + Math.random() * 2.0)
      );
      p.mesh.scale.setScalar(p.baseScale * scale);
      (p.mesh.material as THREE.MeshBasicMaterial).opacity = 0.94;
    });
  }

  /**
   * OVERHAULED PINCH BLAST DETONATION:
   * Expanding cel-shaded twin-polarity plasma dome + manga starburst +
   * crackling 3D cyan-crimson lightning + billowing cartoon smoke!
   */
  public spawnPinchDetonation(
    position: THREE.Vector3,
    camera: THREE.Camera,
    power = 1.0,
    supercharged = false
  ): void {
    const slot = this.pinchBlasts.find((b) => !b.active) ?? this.pinchBlasts[0];
    slot.active = true;
    slot.age = 0;
    slot.maxAge = 0.62;
    slot.maxScale = (supercharged ? 4.4 : 3.2) * (0.85 + power * 0.35);
    slot.group.position.copy(position);
    slot.group.scale.setScalar(0.25);
    slot.group.visible = true;
    slot.domeMat.uniforms.uProgress.value = 0;
    slot.domeMat.uniforms.uSupercharged.value = supercharged ? 1.0 : 0.0;
    slot.starMat.uniforms.uProgress.value = 0;
    slot.starMat.uniforms.uColorOuter.value.setHex(supercharged ? 0xffaa2b : 0xff1e62);
    (slot.bolts.material as THREE.LineBasicMaterial).color.setHex(supercharged ? 0xffe066 : 0x56f0ff);

    this.fill3DBoltLines(slot.bolts, 12, 3, 0.25, 0.35);

    this.spawnCartoonFireball(position, supercharged ? 1.15 : 0.8);
    this.triggerImpactFrame((Math.random() - 0.5) * 0.8, supercharged ? 0xffa62b : 0x45f0ff);
    void camera;
  }

  private spawnSnapFlash(origin: THREE.Vector3, scale = 0.65): void {
    const slot = this.snapFlashes.find((s) => !s.active) ?? this.snapFlashes[0];
    slot.active = true;
    slot.age = 0;
    slot.maxAge = 0.22;
    slot.group.position.copy(origin);
    slot.group.scale.setScalar(scale);
    slot.group.visible = true;
    slot.mat.uniforms.uProgress.value = 0;
  }

  /**
   * OVERHAULED PINCH BLAST LAUNCH:
   * Fires a swirling GLSL twin-polarity anime plasma orb with bold black ink
   * rim, supersonic tapered plasma wake tail, crackling 3D arcs, and fingertip star-snap!
   */
  public launchHollowOrb(origin: THREE.Vector3, direction: THREE.Vector3, power = 1.0): void {
    const dir = direction.clone().normalize();
    const group = new THREE.Group();
    group.position.copy(origin);

    const coreMat = this.pinchOrbTemplate.clone();
    coreMat.uniforms = {
      uTime: { value: 0 },
      uSupercharged: { value: 0 }
    };
    const core = new THREE.Mesh(this.orbGeo, coreMat);
    const s = 0.85 + power * 0.4;
    core.scale.setScalar(s);

    // Tapered glowing plasma tail streaming behind the orb!
    const tailMat = new THREE.MeshBasicMaterial({
      color: 0xff2b6d,
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    });
    const tailMesh = new THREE.Mesh(this.tailGeo, tailMat);
    tailMesh.quaternion.setFromUnitVectors(_upAxis, dir.clone().negate());
    tailMesh.position.copy(dir).multiplyScalar(-0.75);

    // Crackling miniature electric arcs wrapping the flying Pinch Blast orb!
    const arcBuf = new Float32Array(6 * 3 * 2 * 3);
    const arcGeo = new THREE.BufferGeometry();
    arcGeo.setAttribute('position', new THREE.BufferAttribute(arcBuf, 3));
    const arcs = new THREE.LineSegments(
      arcGeo,
      new THREE.LineBasicMaterial({ color: 0x62f6ff, transparent: true, opacity: 0.92 })
    );
    this.fill3DBoltLines(arcs, 6, 3, 0.16, 0.16);

    group.add(core, tailMesh, arcs);
    this.vfxGroup.add(group);

    this.spawnSnapFlash(origin, 0.75);

    this.hollowOrbs.push({
      group,
      coreMat,
      tailMesh,
      arcs,
      velocity: dir.multiplyScalar(27.0),
      age: 0,
      maxAge: 2.6,
      power,
      portalRedirectCooldown: 0,
      supercharged: false
    });
    this.sound.playHollowSnap(origin);
  }

  /**
   * Called by PortalSystem when a Pinch Blast orb enters Portal A and warps
   * supercharged out of Portal B!
   */
  public redirectHollowOrb(
    orb: HollowOrb,
    exitPos: THREE.Vector3,
    exitDir: THREE.Vector3,
    speedMultiplier = 1.45
  ): void {
    const speed = Math.min(48, orb.velocity.length() * speedMultiplier);
    const dir = exitDir.clone().normalize();
    orb.group.position.copy(exitPos).addScaledVector(dir, 0.45);
    orb.velocity.copy(dir).multiplyScalar(speed);
    orb.age = Math.min(orb.age, 0.4);
    orb.power = Math.min(1.6, orb.power * 1.35);
    orb.supercharged = true;
    orb.portalRedirectCooldown = 0.28;
    orb.coreMat.uniforms.uSupercharged.value = 1.0;
    (orb.tailMesh.material as THREE.MeshBasicMaterial).color.setHex(0xffb838);
    orb.tailMesh.quaternion.setFromUnitVectors(_upAxis, dir.clone().negate());
    orb.tailMesh.position.copy(dir).multiplyScalar(-0.85);
    orb.group.scale.setScalar(1.32);
    this.spawnSnapFlash(orb.group.position, 1.35);
  }

  public update(
    dt: number,
    elapsedTime: number,
    camera: THREE.Camera,
    onHollowOrbCheck: (orb: HollowOrb, stepDist: number) => boolean
  ): void {
    camera.getWorldPosition(_camWorldPos);

    // 1. Update single-beat Manga Impact Frame
    if (this.impactMesh.visible) {
      this.impactAge += dt;
      const t = Math.min(1, this.impactAge / this.impactDuration);
      this.impactMat.uniforms.uProgress.value = t;
      if (t >= 1) this.impactMesh.visible = false;
    }

    // 2. Animate Quake Fist Charge Aura
    if (this.quakeChargeGroup.visible) {
      this.quakeCoreMesh.rotation.y += dt * 7;
      this.quakeCoreMesh.rotation.x += dt * 5;
      this.quakeArcsMesh.rotation.z -= dt * 11;
      this.quakeArcsMesh.rotation.x += dt * 5;
    }

    // 3. Animate Quake Fist Starbursts + 3D Air-Fracture Glass Domes + Black Flash Arcs
    for (let i = 0; i < this.starbursts.length; i++) {
      const s = this.starbursts[i];
      if (!s.active) continue;
      s.age += dt;
      const t = s.age / s.maxAge;
      if (t >= 1) {
        s.active = false;
        s.group.visible = false;
      } else {
        const ease = 1 - Math.pow(1 - t, 3);
        s.group.scale.setScalar(0.35 + ease * s.maxScale);
        s.group.lookAt(_camWorldPos);
        s.starMat.uniforms.uTime.value = elapsedTime;
        s.starMat.uniforms.uProgress.value = t;
        s.airDomeMat.uniforms.uTime.value = elapsedTime;
        s.airDomeMat.uniforms.uProgress.value = t;
        s.airDomeMesh.rotation.y += dt * 1.8;
        s.airDomeMesh.rotation.z -= dt * 1.1;
        const boltOp = Math.max(0, 1 - t * 1.35);
        (s.lightningCyan.material as THREE.LineBasicMaterial).opacity = boltOp;
        (s.lightningBlack.material as THREE.LineBasicMaterial).opacity = boltOp;
      }
    }

    // 4. Animate Cel-Shaded Cartoon Fireballs & 10 Billowing Smoke Puffs
    for (let i = 0; i < this.fireballs.length; i++) {
      const fb = this.fireballs[i];
      if (!fb.active) continue;
      fb.age += dt;
      const t = fb.age / fb.maxAge;
      if (t >= 1) {
        fb.active = false;
        fb.group.visible = false;
      } else {
        const outerS = t < 0.32 ? 0.5 + (t / 0.32) * 2.4 : Math.max(0.01, 2.9 * (1 - (t - 0.32) / 0.68));
        const innerS = t < 0.25 ? 0.4 + (t / 0.25) * 2.1 : Math.max(0.01, 2.5 * (1 - (t - 0.25) / 0.55));
        fb.outerShell.scale.setScalar(outerS);
        fb.innerCore.scale.setScalar(innerS);
        fb.outerShell.rotation.y += dt * 3.5;

        for (let p = 0; p < fb.smokePuffs.length; p++) {
          const puff = fb.smokePuffs[p];
          puff.mesh.position.addScaledVector(puff.vel, dt);
          puff.vel.multiplyScalar(0.94);
          puff.mesh.scale.setScalar(puff.baseScale * (1 + t * 1.8) * (1 - t * 0.45));
          (puff.mesh.material as THREE.MeshBasicMaterial).opacity = Math.max(0, 0.94 * (1 - t * 1.08));
        }
      }
    }

    // 5. Animate Pinch Blast Detonation Domes
    for (let i = 0; i < this.pinchBlasts.length; i++) {
      const b = this.pinchBlasts[i];
      if (!b.active) continue;
      b.age += dt;
      const t = b.age / b.maxAge;
      if (t >= 1) {
        b.active = false;
        b.group.visible = false;
      } else {
        const ease = 1 - Math.pow(1 - t, 3);
        b.group.scale.setScalar(0.28 + ease * b.maxScale);
        b.domeMat.uniforms.uTime.value = elapsedTime;
        b.domeMat.uniforms.uProgress.value = t;
        b.domeMesh.rotation.y += dt * 4.2;
        b.starMesh.lookAt(_camWorldPos);
        b.starMat.uniforms.uTime.value = elapsedTime;
        b.starMat.uniforms.uProgress.value = t;
        (b.bolts.material as THREE.LineBasicMaterial).opacity = Math.max(0, 1 - t * 1.45);
      }
    }

    // 6. Animate Fingertip Pinch-Snap Flashes
    for (let i = 0; i < this.snapFlashes.length; i++) {
      const sf = this.snapFlashes[i];
      if (!sf.active) continue;
      sf.age += dt;
      const t = sf.age / sf.maxAge;
      if (t >= 1) {
        sf.active = false;
        sf.group.visible = false;
      } else {
        sf.mat.uniforms.uProgress.value = t;
        sf.group.lookAt(_camWorldPos);
        sf.group.scale.multiplyScalar(1 + dt * 6.5);
      }
    }

    // 7. Step Swirling GLSL Pinch Blast Orbs
    for (let i = this.hollowOrbs.length - 1; i >= 0; i--) {
      const orb = this.hollowOrbs[i];
      orb.age += dt;
      if (orb.portalRedirectCooldown > 0) orb.portalRedirectCooldown -= dt;
      orb.coreMat.uniforms.uTime.value = elapsedTime;

      const stepDist = orb.velocity.length() * dt;
      const hit = onHollowOrbCheck(orb, stepDist);
      if (hit || orb.age >= orb.maxAge) {
        this.vfxGroup.remove(orb.group);
        orb.coreMat.dispose();
        (orb.tailMesh.material as THREE.Material).dispose();
        orb.arcs.geometry.dispose();
        (orb.arcs.material as THREE.Material).dispose();
        this.hollowOrbs.splice(i, 1);
      } else {
        orb.group.position.addScaledVector(orb.velocity, dt);
        orb.arcs.rotation.z += dt * 18;
        orb.arcs.rotation.x += dt * 12;
      }
    }
  }

  public clearAll(): void {
    this.impactMesh.visible = false;
    this.quakeChargeGroup.visible = false;
    for (const s of this.starbursts) {
      s.active = false;
      s.group.visible = false;
    }
    for (const f of this.fireballs) {
      f.active = false;
      f.group.visible = false;
    }
    for (const b of this.pinchBlasts) {
      b.active = false;
      b.group.visible = false;
    }
    for (const sf of this.snapFlashes) {
      sf.active = false;
      sf.group.visible = false;
    }
    for (const orb of this.hollowOrbs) {
      this.vfxGroup.remove(orb.group);
      orb.coreMat.dispose();
    }
    this.hollowOrbs.length = 0;
  }
}
