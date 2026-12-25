import * as THREE from 'three';
import type { RoomSurface, SemanticSurfaceType } from '../types/xr';
import { AnimeTextureAtlas } from './AnimeTextureAtlas';
import { sliceGeometryByPlane } from './MeshSlicer';
import { ModelLibrary, type BakedModelTemplate, type BundledModelId } from './ModelLibrary';

const MAX_ACTIVE_BLOCKS = 240;
const MAX_CHOP_DEPTH = 3;
const MAX_SKY_RIFTS = 10;
const MAX_PETALS = 160;
const MAX_SKY_SHARDS = 96;

const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _invMat = new THREE.Matrix4();
const _localPlane = new THREE.Plane();
const _worldPlane = new THREE.Plane();
const _raycaster = new THREE.Raycaster();
const _camPos = new THREE.Vector3();
const _camDir = new THREE.Vector3();
const _mat4 = new THREE.Matrix4();
const _quat = new THREE.Quaternion();
const _euler = new THREE.Euler();
const _scale = new THREE.Vector3();
const _zeroPos = new THREE.Vector3(0, -100, 0);
const _zeroScale = new THREE.Vector3(0, 0, 0);

export type IslandBlockCategory = 'mountain' | 'building' | 'tree' | 'person' | 'prop' | 'foliage';

export interface OpenWorldPlace {
  id: string;
  name: string;
  subtitle: string;
  position: THREE.Vector3;
  portalDest: THREE.Vector3;
  portalNormal: THREE.Vector3;
  discoveryRadius: number;
  discovered: boolean;
  beaconColor: number;
  elevationY: number;
  beaconMesh?: THREE.Mesh;
}

export interface DestructibleStructureBlock {
  id: string;
  mesh: THREE.Mesh;
  outline: THREE.Mesh | null;
  surface: RoomSurface;
  structureGroup: string;
  category: IslandBlockCategory;
  chopDepth: number;
  canMeshSlice: boolean;
  canSliceAgainAt: number;
  tierY: number;
  isDynamic: boolean;
  isSleeping: boolean;
  isShattered: boolean;
  isExplosive: boolean;
  exploded: boolean;
  slicePauseTimer: number;
  pendingVelocity: THREE.Vector3;
  pendingAngular: THREE.Vector3;
  cutCapMat: THREE.MeshBasicMaterial | null;
  cutGlowAge: number;
  velocity: THREE.Vector3;
  angularVelocity: THREE.Vector3;
  baseY: number;
  halfHeight: number;
  radius: number;
  fractureMatTint: number;
  primaryMat: THREE.Material;
  createdAt: number;
  portalCooldown?: number;
}

interface RoamingPerson {
  groupKey: string;
  role: string;
  bodyBlock: DestructibleStructureBlock;
  headBlock: DestructibleStructureBlock;
  hatBlock: DestructibleStructureBlock;
  propBlock?: DestructibleStructureBlock;
  originX: number;
  originZ: number;
  groundY: number;
  patrolRadius: number;
  angle: number;
  speed: number;
  panicTimer: number;
  panicDir: THREE.Vector3;
  bobPhase: number;
  alive: boolean;
  isPanickedVisual: boolean;
}

interface PetalSlot {
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  rot: THREE.Vector3;
  angVel: THREE.Vector3;
  age: number;
  maxAge: number;
  scale: number;
}

interface SkyShardSlot {
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  rot: THREE.Vector3;
  angVel: THREE.Vector3;
  age: number;
  maxAge: number;
  scale: number;
}

export interface SliceWorldOutcome {
  choppedCount: number;
  hitLabel: string;
  category: IslandBlockCategory | 'sky' | 'floor';
  newPieceCount: number;
  explodedPositions: THREE.Vector3[];
}

function createShatterableAnimeSkyMaterial(): THREE.ShaderMaterial {
  const riftDirs = Array.from({ length: MAX_SKY_RIFTS }, () => new THREE.Vector4(0, 1, 0, 0));
  const riftAxes = Array.from({ length: MAX_SKY_RIFTS }, () => new THREE.Vector4(1, 0, 0, 0));

  return new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uTime: { value: 0 },
      uSeed: { value: 1.0 },
      uRiftDirs: { value: riftDirs },
      uRiftAxes: { value: riftAxes },
      uSkyDamage: { value: 0.0 }
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uSeed;
      uniform vec4 uRiftDirs[${MAX_SKY_RIFTS}];
      uniform vec4 uRiftAxes[${MAX_SKY_RIFTS}];
      uniform float uSkyDamage;
      varying vec3 vDir;

      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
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

      float fbm(vec2 p) {
        float v = 0.0;
        float a = 0.5;
        for (int i = 0; i < 4; i++) {
          v += a * noise(p);
          p = p * 2.06 + vec2(3.1, 1.7);
          a *= 0.5;
        }
        return v;
      }

      void main() {
        vec3 d = normalize(vDir);
        float y = clamp(d.y, 0.0, 1.0);

        vec3 horizon = vec3(0.70, 0.88, 0.99);
        vec3 midSky = vec3(0.22, 0.58, 0.94);
        vec3 zenith = vec3(0.09, 0.34, 0.78);

        vec3 sky = mix(horizon, midSky, smoothstep(0.0, 0.36, y));
        sky = mix(sky, zenith, smoothstep(0.30, 0.90, y));

        if (d.y > 0.02) {
          vec2 cloudUv = d.xz / (d.y + 0.24) * 1.15 + vec2(uTime * 0.011 + uSeed * 4.0, uSeed * 2.3);
          float cBase = fbm(cloudUv * 1.45);
          float cRim = fbm(cloudUv * 1.45 + vec2(0.12, 0.16));

          float cloudMask = smoothstep(0.49, 0.535, cBase) * smoothstep(0.02, 0.16, d.y);
          float highlight = smoothstep(0.44, 0.56, cRim);

          vec3 cloudShadow = vec3(0.64, 0.77, 0.93);
          vec3 cloudLight = vec3(0.99, 0.995, 1.0);
          vec3 cloudCol = mix(cloudShadow, cloudLight, step(0.42, highlight));

          float edgeRim = smoothstep(0.49, 0.525, cBase) * (1.0 - smoothstep(0.525, 0.57, cBase));
          cloudCol = mix(cloudCol, vec3(1.0), edgeRim * 0.8);
          sky = mix(sky, cloudCol, cloudMask);
        }

        if (d.y < 0.0) {
          sky = mix(horizon, vec3(0.15, 0.44, 0.72), smoothstep(0.0, -0.25, d.y));
        }

        float voidMask = 0.0;
        float crackInk = 0.0;
        float energyRim = 0.0;

        for (int i = 0; i < ${MAX_SKY_RIFTS}; i++) {
          vec4 rd = uRiftDirs[i];
          if (rd.w <= 0.001) continue;

          vec3 center = normalize(rd.xyz);
          vec4 ra = uRiftAxes[i];
          float strength = rd.w;
          float isSlash = ra.w;

          vec3 diff = d - center * dot(d, center);
          float frontGate = smoothstep(0.12, 0.35, dot(d, center));
          if (frontGate <= 0.001) continue;

          if (isSlash > 0.5) {
            vec3 axis = normalize(ra.xyz);
            vec3 perp = normalize(cross(center, axis));
            float along = dot(diff, axis);
            float across = dot(diff, perp);

            float lenLimit = 0.44 * strength;
            float taper = pow(max(0.0, 1.0 - abs(along) / max(0.05, lenLimit)), 0.85);
            float endFade = smoothstep(0.0, 0.28, taper);
            float jag = 0.022 * sin(along * 34.0 + float(i) * 3.1) + 0.011 * cos(along * 68.0);
            float distLine = abs(across + jag * taper);

            float openW = 0.048 * strength * taper;
            float inkW = openW + 0.015 * endFade;
            float crackW = openW + 0.085 * taper;

            float branch = smoothstep(0.92, 0.99, abs(sin(along * 48.0 + across * 32.0 + float(i))));

            voidMask = max(voidMask, smoothstep(openW, openW * 0.42, distLine) * frontGate * endFade);
            crackInk = max(crackInk, smoothstep(inkW, openW, distLine) * frontGate * endFade);
            crackInk = max(crackInk, branch * smoothstep(crackW, openW, distLine) * frontGate * endFade * 0.82);
            energyRim = max(energyRim, exp(-abs(distLine - openW) * 58.0) * frontGate * endFade);
          } else {
            float angDist = length(diff);
            float angle = atan(diff.y, diff.x + diff.z * 0.65);
            float jag = 0.045 * sin(angle * 7.0 + float(i) * 2.3) + 0.024 * cos(angle * 15.0);
            float holeR = 0.19 * strength + jag;
            float outerCrackR = holeR + 0.16 * strength;

            float spokes = smoothstep(0.92, 0.985, abs(sin(angle * 9.0 + angDist * 8.0 + float(i))));
            float ringCrack = smoothstep(0.93, 0.99, abs(sin(angDist * 38.0 + jag * 12.0)));

            voidMask = max(voidMask, smoothstep(holeR, holeR - 0.022, angDist) * frontGate);
            crackInk = max(crackInk, smoothstep(holeR + 0.018, holeR - 0.005, angDist) * (1.0 - voidMask) * frontGate);
            crackInk = max(crackInk, max(spokes, ringCrack * 0.7) * smoothstep(outerCrackR, holeR, angDist) * frontGate);
            energyRim = max(energyRim, exp(-abs(angDist - holeR) * 44.0) * frontGate);
          }
        }

        if (voidMask > 0.01 || energyRim > 0.01 || crackInk > 0.01) {
          vec2 starUv = vec2(atan(d.z, d.x), asin(clamp(d.y, -1.0, 1.0)));
          float neb = fbm(starUv * 4.5 + vec2(uTime * 0.05, -uTime * 0.03));
          vec3 voidCol = mix(vec3(0.02, 0.025, 0.07), vec3(0.11, 0.24, 0.44), neb);
          voidCol += vec3(0.42, 0.12, 0.34) * smoothstep(0.55, 0.92, fbm(starUv * 7.5 - uTime * 0.04));

          vec2 sCoord = (starUv + 6.0) * 52.0;
          vec2 sGrid = floor(sCoord);
          vec2 sCell = fract(sCoord) - 0.5;
          float starDot = smoothstep(0.28, 0.04, length(sCell));
          float star = step(0.92, hash(sGrid)) * starDot * (0.65 + 0.35 * sin(uTime * 4.0 + hash(sGrid) * 30.0));
          voidCol += vec3(0.96, 0.99, 1.0) * star * 1.5;

          sky = mix(sky, vec3(0.05, 0.07, 0.12), clamp(crackInk * 0.92, 0.0, 1.0));
          sky = mix(sky, voidCol, clamp(voidMask, 0.0, 1.0));
          sky += mix(vec3(0.45, 0.94, 1.0), vec3(1.0, 0.28, 0.56), 0.45 + 0.45 * sin(uTime * 6.0)) * energyRim * 1.15;
        }

        if (uSkyDamage > 0.01) {
          sky = mix(sky, sky * vec3(0.76, 0.72, 0.90), clamp(uSkyDamage * 0.35, 0.0, 0.38));
        }

        gl_FragColor = vec4(sky, 1.0);
      }
    `
  });
}

/**
 * Sprawling 160m Stylized Cel-Shaded Open World for Meta Quest 3 & Desktop:
 * - 6 Discoverable Places: Sakura Shrine Village, Whispering Forest, Harbor Dock
 *   & Sailboat Cove, Twin Dragon Mountain Fortress, Obsidian Duel Arena, and the
 *   elevated Floating Sky-Ruins Sanctuary (reachable via Spatial Portals!).
 * - Integrates 14 bundled CC0 stylized `.glb` models (Quaternius CC0-1.0) via
 *   `ModelLibrary` + live Sketchfab `.glb` drop-in support — auto-cel-shaded
 *   and physically multi-chop sliceable!
 * - Populated with expressive stylized anime people (calm -> panicked faces!),
 *   chain-reaction explosive barrels & bonfires, and a shatterable daytime sky!
 */
export class AnimeIslandWorld {
  public readonly worldGroup = new THREE.Group();
  public readonly islandGroup = new THREE.Group();
  public readonly blocks: DestructibleStructureBlock[] = [];
  public readonly places: OpenWorldPlace[] = [];

  private atlas: AnimeTextureAtlas;
  private modelLib: ModelLibrary;
  private loadedTemplates = new Map<BundledModelId, BakedModelTemplate>();
  private glbLoaded = false;
  private glbLoadedCallback?: (count: number) => void;

  private skyMesh: THREE.Mesh;
  private skyMat: THREE.ShaderMaterial;
  private oceanMesh: THREE.Mesh;
  private outlineMat: THREE.MeshBasicMaterial;
  private groundSurfaces: RoomSurface[] = [];

  private roamingPeople: RoamingPerson[] = [];
  private skyRiftCursor = 0;
  private skyDamageCount = 0;

  private petalInst: THREE.InstancedMesh;
  private petalSlots: PetalSlot[] = [];
  private petalCursor = 0;

  private skyShardInst: THREE.InstancedMesh;
  private skyShardSlots: SkyShardSlot[] = [];
  private skyShardCursor = 0;

  private sharedMaterials: Record<string, THREE.MeshToonMaterial> = {};
  private surfaceCache: RoomSurface[] = [];
  private meshCache: THREE.Mesh[] = [];
  private surfaceCacheDirty = true;

  private seed = 1;
  private idCounter = 0;
  private clockSec = 0;

  constructor(scene: THREE.Scene, onGLBPackReady?: (count: number) => void) {
    this.worldGroup.name = 'DestroyXR_AnimeOpenWorld';
    this.glbLoadedCallback = onGLBPackReady;
    this.atlas = new AnimeTextureAtlas();
    this.modelLib = new ModelLibrary(this.atlas);
    this.outlineMat = new THREE.MeshBasicMaterial({
      color: 0x101520,
      side: THREE.BackSide
    });

    this.initSharedMaterials();

    // Expansive 155m Shatterable Daytime Anime Sky Dome
    this.skyMat = createShatterableAnimeSkyMaterial();
    this.skyMesh = new THREE.Mesh(new THREE.SphereGeometry(155, 32, 20), this.skyMat);
    this.skyMesh.renderOrder = -10;
    this.worldGroup.add(this.skyMesh);

    // Wide cel-shaded ocean surrounding the open-world island archipelago
    this.oceanMesh = new THREE.Mesh(
      new THREE.CircleGeometry(148, 42),
      new THREE.MeshToonMaterial({
        color: 0xffffff,
        map: this.atlas.water,
        gradientMap: this.atlas.toonGradient
      })
    );
    this.oceanMesh.rotation.x = -Math.PI / 2;
    this.oceanMesh.position.y = -0.45;
    this.worldGroup.add(this.oceanMesh);

    // GPU-instanced fluttering Sakura blossoms & leaves
    const petalGeo = new THREE.PlaneGeometry(0.15, 0.1);
    const petalMat = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide });
    this.petalInst = new THREE.InstancedMesh(petalGeo, petalMat, MAX_PETALS);
    this.petalInst.frustumCulled = false;
    const petalColors = [new THREE.Color(0xffb4d2), new THREE.Color(0xff8eb8), new THREE.Color(0xffe6f0), new THREE.Color(0x9ce34d)];
    for (let i = 0; i < MAX_PETALS; i++) {
      this.petalInst.setColorAt(i, petalColors[i % petalColors.length]);
      this.petalSlots.push({
        active: false,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        rot: new THREE.Vector3(),
        angVel: new THREE.Vector3(),
        age: 0,
        maxAge: 3,
        scale: 1
      });
      this.hideInst(this.petalInst, i);
    }
    this.petalInst.instanceMatrix.needsUpdate = true;
    if (this.petalInst.instanceColor) this.petalInst.instanceColor.needsUpdate = true;
    this.worldGroup.add(this.petalInst);

    // GPU-instanced falling sky glass shards
    const shardGeo = new THREE.TetrahedronGeometry(0.3, 0);
    const shardMat = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide });
    this.skyShardInst = new THREE.InstancedMesh(shardGeo, shardMat, MAX_SKY_SHARDS);
    this.skyShardInst.frustumCulled = false;
    const skyColors = [new THREE.Color(0x52b0ff), new THREE.Color(0xa6dcff), new THREE.Color(0xf4fbff), new THREE.Color(0x2878d4)];
    for (let i = 0; i < MAX_SKY_SHARDS; i++) {
      this.skyShardInst.setColorAt(i, skyColors[i % skyColors.length]);
      this.skyShardSlots.push({
        active: false,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        rot: new THREE.Vector3(),
        angVel: new THREE.Vector3(),
        age: 0,
        maxAge: 4,
        scale: 1
      });
      this.hideInst(this.skyShardInst, i);
    }
    this.skyShardInst.instanceMatrix.needsUpdate = true;
    if (this.skyShardInst.instanceColor) this.skyShardInst.instanceColor.needsUpdate = true;
    this.worldGroup.add(this.skyShardInst);

    this.worldGroup.add(this.islandGroup);
    scene.add(this.worldGroup);

    this.generateIsland(1);
    void this.preloadGLBAssets();
  }

  private async preloadGLBAssets(): Promise<void> {
    const map = await this.modelLib.preloadAllBundled();
    this.loadedTemplates = map;
    this.glbLoaded = true;
    this.populateAllGLBModels();
    this.glbLoadedCallback?.(map.size);
  }

  /**
   * Imports ANY user-chosen Sketchfab / local `.glb` file directly into the open
   * world right in front of the player — cel-shaded and fully destructible/sliceable!
   */
  public async spawnCustomGLBFile(
    file: File,
    position: THREE.Vector3,
    yaw = 0
  ): Promise<{ name: string; parts: number } | null> {
    const tpl = await this.modelLib.loadFromFile(file);
    if (!tpl) return null;
    const cleanLabel = file.name.replace(/\.(glb|gltf)$/i, '');
    const count = this.instantiateTemplate(
      tpl,
      cleanLabel,
      `custom-glb-${++this.idCounter}`,
      'building',
      position,
      3.4,
      yaw,
      false
    );
    return { name: cleanLabel, parts: count };
  }

  private initSharedMaterials(): void {
    const g = this.atlas.toonGradient;
    this.sharedMaterials = {
      grass: new THREE.MeshToonMaterial({ color: 0xffffff, map: this.atlas.grass, gradientMap: g }),
      cobble: new THREE.MeshToonMaterial({ color: 0xffffff, map: this.atlas.cobble, gradientMap: g }),
      water: new THREE.MeshToonMaterial({ color: 0xffffff, map: this.atlas.water, gradientMap: g }),
      rockA: new THREE.MeshToonMaterial({ color: 0xe6edf5, map: this.atlas.rock, gradientMap: g }),
      rockB: new THREE.MeshToonMaterial({ color: 0xcfdbe8, map: this.atlas.rock, gradientMap: g }),
      mossRock: new THREE.MeshToonMaterial({ color: 0x7dc252, map: this.atlas.rock, gradientMap: g }),
      skyStone: new THREE.MeshToonMaterial({ color: 0xdbe9ff, map: this.atlas.rock, gradientMap: g }),
      roofBlue: new THREE.MeshToonMaterial({ color: 0xffffff, map: this.atlas.roofTile, gradientMap: g }),
      roofDark: new THREE.MeshToonMaterial({ color: 0xd0dffc, map: this.atlas.roofTile, gradientMap: g }),
      roofRed: new THREE.MeshToonMaterial({ color: 0xd94b3d, map: this.atlas.roofTile, gradientMap: g }),
      dojoWall: new THREE.MeshToonMaterial({ color: 0xffffff, map: this.atlas.dojoWall, gradientMap: g }),
      shojiGlass: new THREE.MeshToonMaterial({ color: 0xdcf5ff, gradientMap: g }),
      bark: new THREE.MeshToonMaterial({ color: 0xffffff, map: this.atlas.woodBark, gradientMap: g }),
      timber: new THREE.MeshToonMaterial({ color: 0x8f5b3a, map: this.atlas.woodBark, gradientMap: g }),
      crimsonWood: new THREE.MeshToonMaterial({ color: 0xd63c32, gradientMap: g }),
      explosiveBarrel: new THREE.MeshToonMaterial({ color: 0xe63530, map: this.atlas.woodBark, gradientMap: g }),
      darkCap: new THREE.MeshToonMaterial({ color: 0x1e2636, gradientMap: g }),
      gold: new THREE.MeshToonMaterial({ color: 0xf7c948, gradientMap: g }),
      sakura: new THREE.MeshToonMaterial({ color: 0xffffff, map: this.atlas.sakuraLeaves, gradientMap: g }),
      pine: new THREE.MeshToonMaterial({ color: 0xffffff, map: this.atlas.pineLeaves, gradientMap: g }),
      bushLime: new THREE.MeshToonMaterial({ color: 0xd8f564, map: this.atlas.pineLeaves, gradientMap: g }),
      stone: new THREE.MeshToonMaterial({ color: 0xb0bac7, map: this.atlas.rock, gradientMap: g }),
      lanternGlow: new THREE.MeshBasicMaterial({ color: 0xffe49e }) as unknown as THREE.MeshToonMaterial,
      faceCalm: new THREE.MeshToonMaterial({ color: 0xffffff, map: this.atlas.animeFaceCalm, gradientMap: g }),
      facePanic: new THREE.MeshToonMaterial({ color: 0xffffff, map: this.atlas.animeFacePanic, gradientMap: g }),
      strawHat: new THREE.MeshToonMaterial({ color: 0xe6c36e, map: this.atlas.woodBark, gradientMap: g }),
      sailorCap: new THREE.MeshToonMaterial({ color: 0xeef5ff, gradientMap: g }),
      kimonoIndigo: new THREE.MeshToonMaterial({ color: 0x4164a8, map: this.atlas.kimono, gradientMap: g }),
      kimonoCrimson: new THREE.MeshToonMaterial({ color: 0xd94c57, map: this.atlas.kimono, gradientMap: g }),
      kimonoJade: new THREE.MeshToonMaterial({ color: 0x49a67a, map: this.atlas.kimono, gradientMap: g }),
      kimonoAmber: new THREE.MeshToonMaterial({ color: 0xe59c42, map: this.atlas.kimono, gradientMap: g }),
      kimonoPlum: new THREE.MeshToonMaterial({ color: 0x8b5aa8, map: this.atlas.kimono, gradientMap: g }),
      awning: new THREE.MeshToonMaterial({ color: 0xe6483e, map: this.atlas.kimono, gradientMap: g })
    };
  }

  private hideInst(inst: THREE.InstancedMesh, idx: number): void {
    _quat.identity();
    _mat4.compose(_zeroPos, _quat, _zeroScale);
    inst.setMatrixAt(idx, _mat4);
  }

  public setVisible(visible: boolean): void {
    this.worldGroup.visible = visible;
  }

  public isVisible(): boolean {
    return this.worldGroup.visible;
  }

  public getSurfaces(): RoomSurface[] {
    this.ensureSurfaceCache();
    return this.surfaceCache;
  }

  public getSeed(): number {
    return this.seed;
  }

  public getSkyDamageCount(): number {
    return this.skyDamageCount;
  }

  public getPlaces(): OpenWorldPlace[] {
    return this.places;
  }

  public getDiscoveredCount(): number {
    return this.places.filter((p) => p.discovered).length;
  }

  /**
   * Returns floor elevation at `(x, z)` so the player can walk seamlessly on
   * BOTH the 160m main valley island AND up on the Floating Sky-Ruins Sanctuary!
   */
  public getGroundHeightAt(x: number, z: number, currentFootY: number): number {
    const skyDist = Math.hypot(x - 0, z + 30);
    if (skyDist < 12.2 && currentFootY > 11.0) {
      return 15.5;
    }
    return 0;
  }

  /**
   * Checks if the player has discovered a new Open-World Place by walking or
   * portaling into its region!
   */
  public checkPlaceDiscovery(viewerPos: THREE.Vector3): OpenWorldPlace | null {
    for (let i = 0; i < this.places.length; i++) {
      const p = this.places[i];
      if (p.discovered) continue;
      const dx = viewerPos.x - p.position.x;
      const dy = viewerPos.y - (p.elevationY + 1.6);
      const dz = viewerPos.z - p.position.z;
      if (Math.hypot(dx, dz) <= p.discoveryRadius && Math.abs(dy) <= 7.5) {
        p.discovered = true;
        if (p.beaconMesh) {
          const mat = p.beaconMesh.material as THREE.MeshBasicMaterial;
          mat.color.setHex(0xffd25a);
          mat.opacity = 0.12;
        }
        return p;
      }
    }
    return null;
  }

  public markPlaceDiscovered(placeId: string): OpenWorldPlace | null {
    const p = this.places.find((item) => item.id === placeId);
    if (!p) return null;
    if (!p.discovered) {
      p.discovered = true;
      if (p.beaconMesh) {
        const mat = p.beaconMesh.material as THREE.MeshBasicMaterial;
        mat.color.setHex(0xffd25a);
        mat.opacity = 0.12;
      }
    }
    return p;
  }

  public regenerateIsland(): number {
    this.seed += 1;
    this.generateIsland(this.seed);
    if (this.glbLoaded) {
      this.populateAllGLBModels();
    }
    return this.seed;
  }

  public restoreIsland(): void {
    this.generateIsland(this.seed);
    if (this.glbLoaded) {
      this.populateAllGLBModels();
    }
  }

  private resetSkyRifts(): void {
    this.skyRiftCursor = 0;
    this.skyDamageCount = 0;
    const dirs = this.skyMat.uniforms.uRiftDirs.value as THREE.Vector4[];
    const axes = this.skyMat.uniforms.uRiftAxes.value as THREE.Vector4[];
    for (let i = 0; i < MAX_SKY_RIFTS; i++) {
      dirs[i].set(0, 1, 0, 0);
      axes[i].set(1, 0, 0, 0);
    }
    this.skyMat.uniforms.uSkyDamage.value = 0;
  }

  public fractureSky(
    worldDirection: THREE.Vector3,
    bladeAxis: THREE.Vector3 | null,
    kind: 'slash' | 'shatter',
    power = 1.0,
    viewerPos?: THREE.Vector3
  ): number {
    const dir = worldDirection.clone().normalize();
    if (dir.y < 0.06) dir.y = 0.24;
    dir.normalize();

    const slotIdx = this.skyRiftCursor;
    this.skyRiftCursor = (this.skyRiftCursor + 1) % MAX_SKY_RIFTS;
    this.skyDamageCount++;

    const dirs = this.skyMat.uniforms.uRiftDirs.value as THREE.Vector4[];
    const axes = this.skyMat.uniforms.uRiftAxes.value as THREE.Vector4[];
    dirs[slotIdx].set(dir.x, dir.y, dir.z, 0.85 + Math.min(1, power) * 0.55);

    if (kind === 'slash' && bladeAxis) {
      const tangent = bladeAxis.clone().addScaledVector(dir, -bladeAxis.dot(dir));
      if (tangent.lengthSq() < 0.001) tangent.set(1, 0, 0).cross(dir);
      tangent.normalize();
      axes[slotIdx].set(tangent.x, tangent.y, tangent.z, 1.0);
    } else {
      axes[slotIdx].set(1, 0, 0, 0.0);
    }

    this.skyMat.uniforms.uSkyDamage.value = Math.min(1.0, this.skyDamageCount / 6);

    const origin = (viewerPos ?? new THREE.Vector3(0, 1.7, 2)).clone().addScaledVector(dir, 14);
    if (origin.y < 7) origin.y = 9.5;
    this.spawnSkyShards(origin, kind === 'slash' ? 18 : 26);

    return this.skyDamageCount;
  }

  public spawnSkyShards(origin: THREE.Vector3, count: number): void {
    for (let i = 0; i < count; i++) {
      const s = this.skyShardSlots[this.skyShardCursor];
      this.skyShardCursor = (this.skyShardCursor + 1) % MAX_SKY_SHARDS;
      s.active = true;
      s.age = 0;
      s.maxAge = 4.2 + Math.random() * 2.0;
      s.scale = 0.65 + Math.random() * 1.35;
      s.pos.set(
        origin.x + (Math.random() - 0.5) * 6.5,
        origin.y + (Math.random() - 0.5) * 3.0,
        origin.z + (Math.random() - 0.5) * 6.5
      );
      s.vel.set((Math.random() - 0.5) * 3.4, -1.5 - Math.random() * 3.2, (Math.random() - 0.5) * 3.4);
      s.rot.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
      s.angVel.set((Math.random() - 0.5) * 9, (Math.random() - 0.5) * 9, (Math.random() - 0.5) * 9);
    }
  }

  public spawnPetalBurst(origin: THREE.Vector3, count: number, isSakura = true): void {
    const colA = isSakura ? new THREE.Color(0xffa6cb) : new THREE.Color(0x95e34b);
    const colB = isSakura ? new THREE.Color(0xffe0ee) : new THREE.Color(0x52ad3c);
    let colorDirty = false;
    for (let i = 0; i < count; i++) {
      const idx = this.petalCursor;
      this.petalCursor = (this.petalCursor + 1) % MAX_PETALS;
      const p = this.petalSlots[idx];
      p.active = true;
      p.age = 0;
      p.maxAge = 2.8 + Math.random() * 2.2;
      p.scale = 0.8 + Math.random() * 1.15;
      p.pos.set(
        origin.x + (Math.random() - 0.5) * 1.6,
        origin.y + (Math.random() - 0.5) * 1.4,
        origin.z + (Math.random() - 0.5) * 1.6
      );
      p.vel.set((Math.random() - 0.5) * 3.6, 0.9 + Math.random() * 2.5, (Math.random() - 0.5) * 3.6);
      p.rot.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
      p.angVel.set((Math.random() - 0.5) * 7, (Math.random() - 0.5) * 7, (Math.random() - 0.5) * 7);
      this.petalInst.setColorAt(idx, i % 2 === 0 ? colA : colB);
      colorDirty = true;
    }
    if (colorDirty && this.petalInst.instanceColor) {
      this.petalInst.instanceColor.needsUpdate = true;
    }
  }

  private rand(n: number): number {
    const x = Math.sin(n * 127.1 + this.seed * 311.7) * 43758.5453;
    return x - Math.floor(x);
  }

  private addInkOutline(mesh: THREE.Mesh, thickness = 1.036): THREE.Mesh {
    const outline = new THREE.Mesh(mesh.geometry, this.outlineMat);
    outline.scale.setScalar(thickness);
    mesh.add(outline);
    return outline;
  }

  private registerBlock(
    mesh: THREE.Mesh,
    semanticType: SemanticSurfaceType,
    label: string,
    structureGroup: string,
    category: IslandBlockCategory,
    halfHeight: number,
    radius: number,
    withOutline = true,
    tint = 0x5c6878,
    chopDepth = 0,
    cutCapMat: THREE.MeshBasicMaterial | null = null,
    isExplosive = false,
    canMeshSlice = true
  ): DestructibleStructureBlock {
    const outline = withOutline && chopDepth <= 1 ? this.addInkOutline(mesh, 1.035) : null;
    const primaryMat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;

    const surface: RoomSurface = {
      id: `island-${category}-${++this.idCounter}`,
      semanticType,
      label,
      mesh,
      normal: new THREE.Vector3(0, 0, 1),
      width: radius * 2,
      height: halfHeight * 2,
      damage: 0,
      isRealXR: false,
      hitCount: 0
    };
    const block: DestructibleStructureBlock = {
      id: surface.id,
      mesh,
      outline,
      surface,
      structureGroup,
      category,
      chopDepth,
      canMeshSlice,
      canSliceAgainAt: this.clockSec + 0.085,
      tierY: mesh.position.y,
      isDynamic: false,
      isSleeping: false,
      isShattered: false,
      isExplosive,
      exploded: false,
      slicePauseTimer: 0,
      pendingVelocity: new THREE.Vector3(),
      pendingAngular: new THREE.Vector3(),
      cutCapMat,
      cutGlowAge: 0,
      velocity: new THREE.Vector3(),
      angularVelocity: new THREE.Vector3(),
      baseY: mesh.position.y,
      halfHeight,
      radius,
      fractureMatTint: tint,
      primaryMat,
      createdAt: this.clockSec
    };
    mesh.userData.surface = surface;
    mesh.userData.islandBlock = block;
    mesh.userData.semanticType = semanticType;
    this.islandGroup.add(mesh);
    this.blocks.push(block);
    this.surfaceCacheDirty = true;
    return block;
  }

  private removeBlock(block: DestructibleStructureBlock): void {
    const idx = this.blocks.indexOf(block);
    if (idx !== -1) this.blocks.splice(idx, 1);
    this.islandGroup.remove(block.mesh);
    if (block.chopDepth > 0) {
      block.mesh.geometry.dispose();
    }
    if (block.cutCapMat) block.cutCapMat.dispose();
    this.surfaceCacheDirty = true;
  }

  private pruneBlocksIfNeeded(): void {
    while (this.blocks.length > MAX_ACTIVE_BLOCKS) {
      let candidateIdx = -1;
      let oldest = Infinity;
      for (let i = 0; i < this.blocks.length; i++) {
        const b = this.blocks[i];
        if (b.chopDepth >= 2 && b.createdAt < oldest) {
          oldest = b.createdAt;
          candidateIdx = i;
        }
      }
      if (candidateIdx === -1) {
        for (let i = 0; i < this.blocks.length; i++) {
          const b = this.blocks[i];
          if (b.isDynamic && b.createdAt < oldest) {
            oldest = b.createdAt;
            candidateIdx = i;
          }
        }
      }
      if (candidateIdx === -1) break;
      this.removeBlock(this.blocks[candidateIdx]);
    }
  }

  private ensureSurfaceCache(): void {
    if (!this.surfaceCacheDirty) return;
    this.surfaceCache = [...this.groundSurfaces, ...this.blocks.map((b) => b.surface)];
    this.meshCache = this.surfaceCache.map((s) => s.mesh);
    this.surfaceCacheDirty = false;
  }

  private clearIsland(): void {
    for (const b of this.blocks) {
      this.islandGroup.remove(b.mesh);
      if (b.chopDepth > 0) b.mesh.geometry.dispose();
      if (b.cutCapMat) b.cutCapMat.dispose();
    }
    while (this.islandGroup.children.length > 0) {
      this.islandGroup.remove(this.islandGroup.children[0]);
    }
    this.blocks.length = 0;
    this.roamingPeople.length = 0;
    this.groundSurfaces = [];
    this.places.length = 0;
    this.surfaceCache = [];
    this.meshCache = [];
    this.surfaceCacheDirty = true;
    this.resetSkyRifts();

    for (let i = 0; i < MAX_PETALS; i++) {
      this.petalSlots[i].active = false;
      this.hideInst(this.petalInst, i);
    }
    this.petalInst.instanceMatrix.needsUpdate = true;
    for (let i = 0; i < MAX_SKY_SHARDS; i++) {
      this.skyShardSlots[i].active = false;
      this.hideInst(this.skyShardInst, i);
    }
    this.skyShardInst.instanceMatrix.needsUpdate = true;
  }

  private registerGroundSurface(mesh: THREE.Mesh, label: string, width: number, height: number): void {
    const surface: RoomSurface = {
      id: `island-floor-${++this.idCounter}`,
      semanticType: 'floor',
      label,
      mesh,
      normal: new THREE.Vector3(0, 1, 0),
      width,
      height,
      damage: 0,
      isRealXR: false,
      hitCount: 0
    };
    mesh.userData.surface = surface;
    mesh.userData.semanticType = 'floor';
    this.islandGroup.add(mesh);
    this.groundSurfaces.push(surface);
  }

  private setupOpenWorldPlaces(): void {
    const placeSpecs: Array<Omit<OpenWorldPlace, 'beaconMesh'>> = [
      {
        id: 'sakura-village',
        name: 'Sakura Shrine Village',
        subtitle: 'Grand Dojo · 3-Story Pagoda · Tea Stall & Torii Plaza',
        position: new THREE.Vector3(0, 0, -8),
        portalDest: new THREE.Vector3(0, 0, 1.5),
        portalNormal: new THREE.Vector3(0, 0, -1),
        discoveryRadius: 14,
        discovered: true,
        beaconColor: 0xffa6c9,
        elevationY: 0
      },
      {
        id: 'whispering-forest',
        name: 'Whispering Sakura Forest',
        subtitle: 'Ancient Shrine Gazebo · Campfires · Forest Scouts',
        position: new THREE.Vector3(-28, 0, -24),
        portalDest: new THREE.Vector3(-22, 0, -20),
        portalNormal: new THREE.Vector3(-0.7, 0, -0.7).normalize(),
        discoveryRadius: 14,
        discovered: false,
        beaconColor: 0x62f28e,
        elevationY: 0
      },
      {
        id: 'harbor-cove',
        name: 'Harbor Dock & Sailboat Cove',
        subtitle: 'Wooden Piers · Stylized Sailboats · Explosive Cargo',
        position: new THREE.Vector3(34, 0, -18),
        portalDest: new THREE.Vector3(28, 0, -15),
        portalNormal: new THREE.Vector3(0.8, 0, -0.5).normalize(),
        discoveryRadius: 15,
        discovered: false,
        beaconColor: 0x45e6ff,
        elevationY: 0
      },
      {
        id: 'dragon-peaks',
        name: 'Twin Dragon Mountain Peaks',
        subtitle: 'Sliceable Cliff Fortress · Giant Katana Relic · Knights',
        position: new THREE.Vector3(-4, 0, -48),
        portalDest: new THREE.Vector3(-4, 0, -39),
        portalNormal: new THREE.Vector3(0, 0, -1),
        discoveryRadius: 15,
        discovered: false,
        beaconColor: 0xff8a3d,
        elevationY: 0
      },
      {
        id: 'duel-arena',
        name: 'Obsidian Duel & Training Grounds',
        subtitle: 'Sparring Ring · Weapon Racks · Rival Warriors',
        position: new THREE.Vector3(22, 0, 16),
        portalDest: new THREE.Vector3(16, 0, 12),
        portalNormal: new THREE.Vector3(0.7, 0, 0.7).normalize(),
        discoveryRadius: 14,
        discovered: false,
        beaconColor: 0xff3b6b,
        elevationY: 0
      },
      {
        id: 'sky-ruins',
        name: 'Floating Sky-Ruins Sanctuary',
        subtitle: 'High in the Clouds — Reachable via Spatial Portals!',
        position: new THREE.Vector3(0, 15.5, -30),
        portalDest: new THREE.Vector3(0, 15.5, -24.5),
        portalNormal: new THREE.Vector3(0, 0, -1),
        discoveryRadius: 13,
        discovered: false,
        beaconColor: 0xffe066,
        elevationY: 15.5
      }
    ];

    const beaconGeo = new THREE.CylinderGeometry(0.18, 0.72, 26, 8, 1, true);
    for (const spec of placeSpecs) {
      let beaconMesh: THREE.Mesh | undefined;
      if (!spec.discovered) {
        const beaconMat = new THREE.MeshBasicMaterial({
          color: spec.beaconColor,
          transparent: true,
          opacity: 0.24,
          side: THREE.DoubleSide,
          blending: THREE.AdditiveBlending,
          depthWrite: false
        });
        beaconMesh = new THREE.Mesh(beaconGeo, beaconMat);
        beaconMesh.position.set(spec.position.x, spec.elevationY + 13, spec.position.z);
        this.islandGroup.add(beaconMesh);
      }
      this.places.push({ ...spec, beaconMesh });
    }
  }

  private generateIsland(seed: number): void {
    this.clearIsland();
    this.skyMat.uniforms.uSeed.value = seed * 1.37;

    this.setupOpenWorldPlaces();

    // 1. Sprawling 76m-radius Open-World Green Meadow Archipelago Platform
    const groundMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(64, 72, 0.9, 24),
      this.sharedMaterials.grass
    );
    groundMesh.position.set(0, -0.45, -12);
    this.registerGroundSurface(groundMesh, 'Emerald Open-World Meadow', 130, 130);

    // Main north-south cobblestone road (Sakura Village -> Twin Dragon Mountain Peaks)
    const mainRoad = new THREE.Mesh(new THREE.PlaneGeometry(3.6, 56), this.sharedMaterials.cobble);
    mainRoad.rotation.x = -Math.PI / 2;
    mainRoad.position.set(0, 0.018, -22);
    this.islandGroup.add(mainRoad);

    // East-west highway (Whispering Forest <-> Sakura Village <-> Harbor Dock Cove)
    const eastWestRoad = new THREE.Mesh(new THREE.PlaneGeometry(68, 3.0), this.sharedMaterials.cobble);
    eastWestRoad.rotation.x = -Math.PI / 2;
    eastWestRoad.position.set(2, 0.016, -16);
    this.islandGroup.add(eastWestRoad);

    // Diagonal road to Obsidian Duel Arena
    const arenaRoad = new THREE.Mesh(new THREE.PlaneGeometry(3.0, 28), this.sharedMaterials.cobble);
    arenaRoad.rotation.x = -Math.PI / 2;
    arenaRoad.rotation.z = -0.68;
    arenaRoad.position.set(11, 0.015, 7);
    this.islandGroup.add(arenaRoad);

    // Winding Cel-Shaded Valley Stream leading out to Harbor Cove
    const streamMesh = new THREE.Mesh(new THREE.PlaneGeometry(54, 3.2), this.sharedMaterials.water);
    streamMesh.rotation.x = -Math.PI / 2;
    streamMesh.rotation.z = 0.1;
    streamMesh.position.set(10, 0.012, -13.2);
    this.islandGroup.add(streamMesh);

    // 2. FLOATING SKY-RUINS SANCTUARY (High in the clouds at y = 15.5!)
    this.buildFloatingSkySanctuary(0, 15.5, -30);

    // 3. REGION 1: SAKURA SHRINE VILLAGE (Spawn Courtyard)
    this.buildJapaneseDojo('dojo-main', 6.4, -6.8, -0.52);
    this.buildThreeStoryPagoda('pagoda-west', -7.2, -9.8);
    this.buildVillageTeaStall('tea-stall', -4.2, -4.5, 0.42);
    this.buildToriiGate('torii-gate', -0.4, -8.6);
    this.buildWoodenBridge('arch-bridge', 0.1, -13.2);
    this.buildVillageProps();

    // 4. REGION 4: TWIN DRAGON MOUNTAIN PEAKS (North Fortress + Ring Peaks)
    this.buildSliceableCliffTower('cliff-left', 'Titan Spire Cliff', -12.5, -24, 5, 4.2);
    this.buildSliceableCliffTower('cliff-dragon-w', 'Dragon Peak West', -11.5, -49, 6, 5.0);
    this.buildSliceableCliffTower('cliff-dragon-e', 'Dragon Peak East', 4.5, -51, 6, 4.8);
    this.buildSliceableCliffTower('cliff-east', 'Eastern Crag Summit', 24.0, -34, 4, 4.0);
    this.buildSliceableCliffTower('cliff-west', 'Western Cliff Ridge', -38.0, -10, 4, 3.8);
    this.buildToriiGate('torii-peaks', -4.0, -40.5);

    // 5. REGION 5: OBSIDIAN DUEL & TRAINING GROUNDS (South-East Arena)
    this.buildDuelArena(22, 16);

    // 6. LUSH SLICEABLE FOREST (Sakura Village + Whispering Sakura Forest!)
    this.buildSliceableTrees();

    // 7. POPULATED STYLIZED ANIME PEOPLE WITH EXPRESSIVE FACES ACROSS ALL 6 PLACES!
    this.buildRoamingPeople();

    // 8. Foreground Foliage & Boulders
    this.buildFoliageAndBoulders();

    this.surfaceCacheDirty = true;
    this.ensureSurfaceCache();
  }

  /**
   * Populates all 6 open-world regions with our 14 real bundled CC0 stylized
   * `.glb` models — every single one auto-cel-shaded and sliceable!
   */
  private populateAllGLBModels(): void {
    const place = (
      id: BundledModelId,
      label: string,
      category: IslandBlockCategory,
      pos: [number, number, number],
      scaleMeters: number,
      yaw = 0,
      isExplosive = false
    ) => {
      const tpl = this.loadedTemplates.get(id);
      if (!tpl) return;
      this.instantiateTemplate(
        tpl,
        label,
        `glb-${id}-${++this.idCounter}`,
        category,
        new THREE.Vector3(pos[0], pos[1], pos[2]),
        scaleMeters,
        yaw,
        isExplosive
      );
    };

    // --- SAKURA SHRINE VILLAGE (hero foreground GLB props!) ---
    place('well', 'Village Wishing Well', 'prop', [3.2, 0, -4.4], 2.1, 0.4);
    place('market_stall', 'Village Market Stand', 'building', [5.2, 0, -11.4], 3.1, -0.7);
    place('cart', 'Merchant Wooden Cart', 'prop', [-2.8, 0, -11.2], 2.4, 0.65);
    place('bonfire', 'Village Shrine Bonfire', 'prop', [2.2, 0, -9.2], 1.35, 0, true);
    place('barrel', 'Explosive Sake Barrel', 'prop', [-2.5, 0, -5.6], 0.95, 0, true);
    place('barrel', 'Explosive Sake Barrel', 'prop', [3.8, 0, -5.8], 0.95, 0.5, true);
    place('crate', 'Village Supply Crate', 'prop', [-3.1, 0, -6.1], 0.9, 0.3);
    place('house', 'Timber Village Cottage', 'building', [-12.5, 0, -4.2], 5.6, 0.72);

    // --- WHISPERING SAKURA FOREST (-28, 0, -24) ---
    place('gazebo', 'Forest Spirit Gazebo', 'building', [-28, 0, -24], 4.4, 0.35);
    place('bonfire', 'Forest Campfire', 'prop', [-24.5, 0, -21.5], 1.5, 0, true);
    place('cart', 'Woodcutter Cart', 'prop', [-25.5, 0, -27.5], 2.5, -0.5);
    place('tree_1', 'Stylized Forest Tree', 'tree', [-32, 0, -20], 5.8, 0.4);
    place('tree_4', 'Ancient Maple Tree', 'tree', [-22, 0, -28], 6.4, 1.2);
    place('tree_1', 'Stylized Forest Tree', 'tree', [-34, 0, -28], 5.5, 2.1);
    place('tree_4', 'Ancient Maple Tree', 'tree', [-19, 0, -22], 5.4, 0.8);
    place('knight', 'Forest Ronin Guardian', 'person', [-26.2, 0, -22.5], 2.0, 0.6);

    // --- HARBOR DOCK & SAILBOAT COVE (34, 0, -18) ---
    place('dock', 'Harbor Timber Pier', 'building', [35.5, 0, -18], 5.8, -1.35);
    place('boat_sail', 'Stylized Harbor Sailboat', 'prop', [42.5, -0.25, -16.5], 5.4, -0.6);
    place('boat_sail', 'Coastal Fishing Boat', 'prop', [40.0, -0.25, -24.5], 4.8, 0.45);
    place('house', 'Harbor Lighthouse Cottage', 'building', [29.5, 0, -22.5], 5.8, -0.8);
    place('market_stall', 'Fish Market Stand', 'building', [30.5, 0, -13.5], 3.2, -1.2);
    place('crate', 'Harbor Cargo Crate', 'prop', [33.2, 0, -15.5], 1.1, 0.2);
    place('barrel', 'Explosive Powder Barrel', 'prop', [33.8, 0, -16.6], 1.0, 0, true);
    place('barrel', 'Explosive Powder Barrel', 'prop', [32.4, 0, -19.2], 1.0, 0.4, true);

    // --- TWIN DRAGON MOUNTAIN PEAKS (-4, 0, -48) ---
    place('katana', 'Giant Dragon Monument Katana', 'prop', [-4.0, 0.2, -48.0], 5.4, 0.2);
    place('bonfire', 'Summit Fire Brazier', 'prop', [-7.2, 0, -45.5], 1.6, 0, true);
    place('bonfire', 'Summit Fire Brazier', 'prop', [-0.8, 0, -45.5], 1.6, 0, true);
    place('knight', 'Dragon Peak Guardian', 'person', [-6.2, 0, -46.2], 2.3, 0.35);
    place('knight', 'Dragon Peak Sentinel', 'person', [-1.8, 0, -46.2], 2.3, -0.35);

    // --- OBSIDIAN DUEL & TRAINING GROUNDS (22, 0, 16) ---
    place('gazebo', 'Arena Spectator Pavilion', 'building', [28.5, 0, 19.5], 4.2, -2.2);
    place('katana', 'Arena Champion Blade', 'prop', [22.0, 0.2, 16.0], 2.6, 0.4);
    place('bonfire', 'Arena Torch Brazier', 'prop', [17.5, 0, 13.5], 1.45, 0, true);
    place('barrel', 'Explosive Arena Barrel', 'prop', [25.5, 0, 13.2], 1.0, 0, true);
    place('knight', 'Arena Champion Knight', 'person', [20.5, 0, 17.5], 2.15, -0.8);

    // --- FLOATING SKY-RUINS SANCTUARY (0, 15.5, -30) ---
    place('gazebo', 'Celestial Sky Shrine', 'building', [0, 15.5, -32.4], 4.6, 0);
    place('katana', 'Sky-Cleaver Relic Blade', 'prop', [0, 15.6, -31.8], 3.8, 0.25);
    place('bonfire', 'Celestial Flame Brazier', 'prop', [-3.8, 15.5, -30.5], 1.4, 0, true);
    place('bonfire', 'Celestial Flame Brazier', 'prop', [3.8, 15.5, -30.5], 1.4, 0, true);
    place('knight', 'Sky-Ruins Guardian', 'person', [3.2, 15.5, -31.2], 2.2, -0.6);

    this.surfaceCacheDirty = true;
    this.ensureSurfaceCache();
  }

  private instantiateTemplate(
    tpl: BakedModelTemplate,
    label: string,
    groupKey: string,
    category: IslandBlockCategory,
    worldPos: THREE.Vector3,
    scaleMeters: number,
    yaw: number,
    isExplosive: boolean
  ): number {
    const cos = Math.cos(yaw);
    const sin = Math.sin(yaw);
    let added = 0;

    for (let i = 0; i < tpl.parts.length; i++) {
      const part = tpl.parts[i];
      const lx = part.localCenter.x * scaleMeters;
      const ly = part.localCenter.y * scaleMeters;
      const lz = part.localCenter.z * scaleMeters;

      const mesh = new THREE.Mesh(part.geometry, part.material);
      mesh.position.set(
        worldPos.x + lx * cos - lz * sin,
        worldPos.y + ly,
        worldPos.z + lx * sin + lz * cos
      );
      mesh.rotation.y = yaw;
      mesh.scale.setScalar(scaleMeters);

      const halfH = Math.max(0.14, part.halfSize.y * scaleMeters);
      const rad = Math.max(0.18, part.radius * scaleMeters);
      const semantic: SemanticSurfaceType =
        category === 'building' ? 'wall' : category === 'tree' ? 'wall' : 'furniture';

      this.registerBlock(
        mesh,
        semantic,
        label,
        groupKey,
        category,
        halfH,
        rad,
        part.triCount < 900,
        part.tintHex,
        0,
        null,
        isExplosive,
        part.triCount <= 1400
      );
      added++;
    }
    return added;
  }

  private buildFloatingSkySanctuary(cx: number, cy: number, cz: number): void {
    // Main floating stone deck walkable at y = cy (15.5)
    const deck = new THREE.Mesh(new THREE.CylinderGeometry(11.5, 9.2, 1.4, 12), this.sharedMaterials.skyStone);
    deck.position.set(cx, cy - 0.7, cz);
    this.registerGroundSurface(deck, 'Floating Sky-Ruins Sanctuary', 23, 23);

    // Tapered floating island rocky underbelly hanging in the sky!
    const spireUnder = new THREE.Mesh(new THREE.ConeGeometry(8.8, 7.2, 9), this.sharedMaterials.rockA);
    spireUnder.rotation.x = Math.PI;
    spireUnder.position.set(cx, cy - 4.9, cz);
    this.addInkOutline(spireUnder, 1.03);
    this.islandGroup.add(spireUnder);

    // 6 ancient cel-shaded stone shrine columns circling the sky island (all sliceable!)
    for (let i = 0; i < 6; i++) {
      const ang = (i / 6) * Math.PI * 2 + 0.3;
      const px = cx + Math.cos(ang) * 8.4;
      const pz = cz + Math.sin(ang) * 8.4;
      const col = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.55, 4.2, 7), this.sharedMaterials.skyStone);
      col.position.set(px, cy + 2.1, pz);
      this.registerBlock(col, 'wall', 'Sky-Ruins Ancient Pillar', `sky-col-${i}`, 'building', 2.1, 0.55, true, 0xdbe9ff);
    }
  }

  private buildDuelArena(cx: number, cz: number): void {
    const ringFloor = new THREE.Mesh(new THREE.CylinderGeometry(10.5, 11.2, 0.24, 16), this.sharedMaterials.cobble);
    ringFloor.position.set(cx, 0.12, cz);
    this.registerGroundSurface(ringFloor, 'Obsidian Duel Arena Floor', 21, 21);

    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const px = cx + Math.cos(a) * 9.5;
      const pz = cz + Math.sin(a) * 9.5;
      const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.95, 3.2, 0.95), this.sharedMaterials.stone);
      pillar.position.set(px, 1.6, pz);
      this.registerBlock(pillar, 'wall', 'Duel Arena Pillar', `arena-p-${i}`, 'building', 1.6, 0.72, true, 0x9aa4b2);
    }
  }

  private buildSliceableCliffTower(
    groupKey: string,
    baseName: string,
    cx: number,
    cz: number,
    tiers: number,
    baseRadius: number
  ): void {
    let currentY = 0;
    const segs = 7;

    for (let t = 0; t < tiers; t++) {
      const ratio = t / tiers;
      const rBottom = baseRadius * (1.0 - ratio * 0.52);
      const rTop = baseRadius * (1.0 - (ratio + 0.85 / tiers) * 0.65);
      const tierH = 2.25 + (t === tiers - 1 ? 1.0 : 0.4);

      const geo = new THREE.CylinderGeometry(Math.max(0.5, rTop), rBottom, tierH, segs, 1);
      const pos = geo.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < pos.count; i++) {
        const vx = pos.getX(i);
        const vz = pos.getZ(i);
        const ang = Math.atan2(vz, vx);
        const crag = 0.88 + 0.24 * Math.sin(ang * 3.0 + t * 2.1 + this.seed);
        pos.setX(i, vx * crag);
        pos.setZ(i, vz * crag);
      }
      geo.computeVertexNormals();

      const mat =
        t === 0
          ? this.sharedMaterials.mossRock
          : t % 2 === 1
            ? this.sharedMaterials.rockA
            : this.sharedMaterials.rockB;
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(cx + (t % 2 === 0 ? 0.12 : -0.1), currentY + tierH * 0.5, cz);
      mesh.rotation.y = t * 0.35 + this.seed * 0.4;

      this.registerBlock(
        mesh,
        t === tiers - 1 ? 'ceiling' : 'wall',
        `${baseName} · Tier ${t + 1}`,
        groupKey,
        'mountain',
        tierH * 0.5,
        rBottom,
        true,
        t === 0 ? 0x5c9b48 : 0x7b8899
      );
      currentY += tierH - 0.08;
    }
  }

  private buildJapaneseDojo(groupKey: string, x: number, z: number, yaw: number): void {
    const cos = Math.cos(yaw);
    const sin = Math.sin(yaw);
    const place = (lx: number, ly: number, lz: number) =>
      new THREE.Vector3(x + lx * cos - lz * sin, ly, z + lx * sin + lz * cos);

    const baseMesh = new THREE.Mesh(new THREE.BoxGeometry(4.3, 0.55, 3.6), this.sharedMaterials.stone);
    baseMesh.position.copy(place(0, 0.275, 0));
    baseMesh.rotation.y = yaw;
    this.registerBlock(baseMesh, 'wall', 'Dojo Stone Foundation', groupKey, 'building', 0.275, 2.2, true, 0x727e8d);

    const wallMesh = new THREE.Mesh(new THREE.BoxGeometry(3.7, 2.2, 3.0), this.sharedMaterials.dojoWall);
    wallMesh.position.copy(place(0, 1.65, 0));
    wallMesh.rotation.y = yaw;
    this.registerBlock(wallMesh, 'wall', 'Japanese Dojo Hall', groupKey, 'building', 1.1, 2.0, true, 0xf2ede2);

    const shojiMesh = new THREE.Mesh(new THREE.BoxGeometry(1.9, 1.35, 0.14), this.sharedMaterials.shojiGlass);
    shojiMesh.position.copy(place(0, 1.52, 1.52));
    shojiMesh.rotation.y = yaw;
    this.registerBlock(shojiMesh, 'window', 'Dojo Shoji Window', groupKey, 'building', 0.68, 1.0, true, 0xcbeeff);

    const roof1 = new THREE.Mesh(new THREE.ConeGeometry(3.6, 1.38, 4), this.sharedMaterials.roofBlue);
    roof1.position.copy(place(0, 3.3, 0));
    roof1.rotation.y = yaw + Math.PI / 4;
    this.registerBlock(roof1, 'ceiling', 'Dojo Blue Tiled Roof', groupKey, 'building', 0.69, 2.6, true, 0x28416b);

    const roof2 = new THREE.Mesh(new THREE.ConeGeometry(2.1, 1.05, 4), this.sharedMaterials.roofDark);
    roof2.position.copy(place(0, 4.3, 0));
    roof2.rotation.y = yaw + Math.PI / 4;
    this.registerBlock(roof2, 'ceiling', 'Dojo Upper Roof', groupKey, 'building', 0.52, 1.5, true, 0x1f3459);

    const goldCrest = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.26, 0.26), this.sharedMaterials.gold);
    goldCrest.position.copy(place(0, 4.86, 0));
    goldCrest.rotation.y = yaw;
    this.registerBlock(goldCrest, 'furniture', 'Golden Gable Ridge', groupKey, 'building', 0.13, 0.6, true, 0xf7c948);
  }

  private buildThreeStoryPagoda(groupKey: string, x: number, z: number): void {
    const stories = [
      { y: 1.1, w: 2.9, h: 2.1, roofR: 2.9, roofH: 0.92, name: 'Pagoda Floor 1' },
      { y: 3.45, w: 2.35, h: 1.75, roofR: 2.45, roofH: 0.85, name: 'Pagoda Floor 2' },
      { y: 5.45, w: 1.8, h: 1.45, roofR: 1.95, roofH: 0.95, name: 'Pagoda Top Floor' }
    ];

    stories.forEach((st, idx) => {
      const body = new THREE.Mesh(new THREE.BoxGeometry(st.w, st.h, st.w), this.sharedMaterials.dojoWall);
      body.position.set(x, st.y, z);
      this.registerBlock(body, 'wall', st.name, groupKey, 'building', st.h * 0.5, st.w * 0.65, true, 0xf0ebe0);

      const roof = new THREE.Mesh(
        new THREE.ConeGeometry(st.roofR, st.roofH, 4),
        idx === 1 ? this.sharedMaterials.roofRed : this.sharedMaterials.roofBlue
      );
      roof.position.set(x, st.y + st.h * 0.5 + st.roofH * 0.44, z);
      roof.rotation.y = Math.PI / 4;
      this.registerBlock(roof, 'ceiling', `${st.name} Roof`, groupKey, 'building', st.roofH * 0.5, st.roofR * 0.78, true, 0x263f6e);
    });

    const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.14, 1.5, 6), this.sharedMaterials.gold);
    spire.position.set(x, 7.35, z);
    this.registerBlock(spire, 'ceiling', 'Pagoda Golden Spire', groupKey, 'building', 0.75, 0.2, true, 0xf7c948);
  }

  private buildVillageTeaStall(groupKey: string, x: number, z: number, yaw: number): void {
    const cos = Math.cos(yaw);
    const sin = Math.sin(yaw);
    const place = (lx: number, ly: number, lz: number) =>
      new THREE.Vector3(x + lx * cos - lz * sin, ly, z + lx * sin + lz * cos);

    const counter = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.95, 1.2), this.sharedMaterials.timber);
    counter.position.copy(place(0, 0.48, 0));
    counter.rotation.y = yaw;
    this.registerBlock(counter, 'desk', 'Ramen Stall Counter', groupKey, 'building', 0.48, 1.35, true, 0x8f5b3a);

    const backWall = new THREE.Mesh(new THREE.BoxGeometry(2.5, 1.85, 0.22), this.sharedMaterials.dojoWall);
    backWall.position.copy(place(0, 1.05, -0.55));
    backWall.rotation.y = yaw;
    this.registerBlock(backWall, 'wall', 'Tea Stall Wall', groupKey, 'building', 0.92, 1.25, true, 0xf2ede2);

    const awning = new THREE.Mesh(new THREE.BoxGeometry(3.1, 0.24, 1.85), this.sharedMaterials.awning);
    awning.position.copy(place(0, 2.22, 0.08));
    awning.rotation.y = yaw;
    awning.rotation.x = 0.16;
    this.registerBlock(awning, 'ceiling', 'Ramen Stall Awning', groupKey, 'building', 0.16, 1.6, true, 0xe6483e);

    [-0.95, 0.95].forEach((lx, i) => {
      const lantern = new THREE.Mesh(new THREE.SphereGeometry(0.22, 8, 8), this.sharedMaterials.lanternGlow);
      lantern.scale.set(0.85, 1.25, 0.85);
      lantern.position.copy(place(lx, 1.88, 0.72));
      this.registerBlock(lantern, 'furniture', `Paper Lantern ${i + 1}`, groupKey, 'prop', 0.26, 0.24, true, 0xffe08a);
    });
  }

  private buildToriiGate(groupKey: string, x: number, z: number): void {
    const leftPillar = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.23, 3.8, 8), this.sharedMaterials.crimsonWood);
    leftPillar.position.set(x - 1.65, 1.9, z);
    this.registerBlock(leftPillar, 'wall', 'Torii Left Pillar', groupKey, 'building', 1.9, 0.28, true, 0xd63c32);

    const rightPillar = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.23, 3.8, 8), this.sharedMaterials.crimsonWood);
    rightPillar.position.set(x + 1.65, 1.9, z);
    this.registerBlock(rightPillar, 'wall', 'Torii Right Pillar', groupKey, 'building', 1.9, 0.28, true, 0xd63c32);

    const crossBeam = new THREE.Mesh(new THREE.BoxGeometry(4.5, 0.28, 0.34), this.sharedMaterials.crimsonWood);
    crossBeam.position.set(x, 3.35, z);
    this.registerBlock(crossBeam, 'ceiling', 'Torii Crossbeam', groupKey, 'building', 0.15, 2.25, true, 0xd63c32);

    const topCap = new THREE.Mesh(new THREE.BoxGeometry(5.2, 0.34, 0.5), this.sharedMaterials.darkCap);
    topCap.position.set(x, 3.94, z);
    this.registerBlock(topCap, 'ceiling', 'Torii Kasagi Cap', groupKey, 'building', 0.18, 2.6, true, 0x1e2636);
  }

  private buildWoodenBridge(groupKey: string, x: number, z: number): void {
    const deck = new THREE.Mesh(new THREE.BoxGeometry(3.6, 0.28, 3.4), this.sharedMaterials.timber);
    deck.position.set(x, 0.32, z);
    this.registerBlock(deck, 'floor', 'Wooden Arch Bridge', groupKey, 'building', 0.16, 1.85, true, 0x8f5b3a);

    [-1.65, 1.65].forEach((rx, idx) => {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.72, 3.3), this.sharedMaterials.crimsonWood);
      rail.position.set(x + rx, 0.82, z);
      this.registerBlock(rail, 'wall', `Bridge Rail ${idx + 1}`, groupKey, 'building', 0.36, 1.65, true, 0xd63c32);
    });
  }

  private buildVillageProps(): void {
    const lanternPositions: Array<[number, number]> = [
      [-2.1, -5.2],
      [2.1, -5.2],
      [-2.2, -10.8],
      [2.2, -10.8]
    ];
    lanternPositions.forEach(([lx, lz], i) => {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.2, 1.3, 6), this.sharedMaterials.stone);
      post.position.set(lx, 0.65, lz);
      this.registerBlock(post, 'furniture', `Stone Lantern ${i + 1}`, `lantern-${i}`, 'prop', 0.65, 0.24, true, 0x9aa4b2);

      const cap = new THREE.Mesh(new THREE.ConeGeometry(0.42, 0.38, 6), this.sharedMaterials.stone);
      cap.position.set(lx, 1.48, lz);
      this.registerBlock(cap, 'furniture', `Lantern Roof ${i + 1}`, `lantern-${i}`, 'prop', 0.2, 0.42, true, 0x9aa4b2);
    });

    // Bright red explosive kegs in courtyard for instant interactive chain explosions!
    const kegSpots: Array<[number, number]> = [
      [-1.9, -3.7],
      [2.8, -7.2],
      [19.2, 15.2]
    ];
    kegSpots.forEach(([kx, kz], i) => {
      const keg = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.34, 0.82, 8), this.sharedMaterials.explosiveBarrel);
      keg.position.set(kx, 0.41, kz);
      this.registerBlock(
        keg,
        'furniture',
        'Explosive Crimson Keg',
        `keg-${i}`,
        'prop',
        0.41,
        0.42,
        true,
        0xe63530,
        0,
        null,
        true
      );
    });
  }

  private buildSliceableTrees(): void {
    const specs: Array<{ x: number; z: number; h: number; sakura: boolean }> = [
      { x: -3.2, z: -6.8, h: 3.1, sakura: true },
      { x: 3.4, z: -8.6, h: 3.3, sakura: true },
      { x: -5.6, z: -12.6, h: 3.5, sakura: false },
      { x: 4.8, z: -12.6, h: 3.4, sakura: true },
      { x: 9.2, z: -5.2, h: 3.6, sakura: false },
      { x: -16.5, z: -18.0, h: 3.8, sakura: true },
      { x: -24.0, z: -18.5, h: 3.7, sakura: true },
      { x: -31.0, z: -26.5, h: 4.0, sakura: true },
      { x: -26.5, z: -31.5, h: 3.8, sakura: false },
      { x: 15.5, z: -14.0, h: 3.5, sakura: true },
      { x: 24.5, z: -20.5, h: 3.6, sakura: false },
      { x: 13.5, z: 12.0, h: 3.4, sakura: true },
      { x: -8.5, z: -34.0, h: 4.1, sakura: false },
      { x: 5.5, z: -36.0, h: 3.9, sakura: true }
    ];

    specs.forEach((t, idx) => {
      const gx = t.x + (this.rand(100 + idx) - 0.5) * 0.9;
      const gz = t.z + (this.rand(120 + idx) - 0.5) * 0.9;
      const groupKey = `tree-${idx}`;

      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.28, t.h, 7), this.sharedMaterials.bark);
      trunk.position.set(gx, t.h * 0.5, gz);
      this.registerBlock(trunk, 'wall', t.sakura ? 'Sakura Tree Trunk' : 'Pine Tree Trunk', groupKey, 'tree', t.h * 0.5, 0.32, true, 0x6c4932);

      if (t.sakura) {
        const mainCrown = new THREE.Mesh(new THREE.IcosahedronGeometry(1.42, 1), this.sharedMaterials.sakura);
        mainCrown.scale.set(1.25, 0.85, 1.2);
        mainCrown.position.set(gx, t.h + 0.55, gz);
        this.registerBlock(mainCrown, 'ceiling', 'Sakura Blossom Canopy', groupKey, 'tree', 1.1, 1.5, true, 0xff9ec4);
      } else {
        const lowerTier = new THREE.Mesh(new THREE.ConeGeometry(1.45, 1.8, 7), this.sharedMaterials.pine);
        lowerTier.position.set(gx, t.h * 0.72, gz);
        this.registerBlock(lowerTier, 'wall', 'Pine Tree Canopy', groupKey, 'tree', 0.9, 1.45, true, 0x5fb844);

        const topTier = new THREE.Mesh(new THREE.ConeGeometry(1.05, 1.65, 7), this.sharedMaterials.pine);
        topTier.position.set(gx, t.h + 0.35, gz);
        this.registerBlock(topTier, 'ceiling', 'Pine Tree Crown', groupKey, 'tree', 0.82, 1.05, true, 0x6dc244);
      }
    });
  }

  /**
   * Populates all 6 open-world regions with 14 stylized cel-shaded anime people
   * featuring expressive calm/panicked anime faces (`animeFaceCalm` -> `animeFacePanic`)!
   */
  private buildRoamingPeople(): void {
    const robeMats = [
      this.sharedMaterials.kimonoIndigo,
      this.sharedMaterials.kimonoCrimson,
      this.sharedMaterials.kimonoJade,
      this.sharedMaterials.kimonoAmber,
      this.sharedMaterials.kimonoPlum
    ];
    const spawns: Array<{ x: number; y: number; z: number; rad: number; role: string; hat: 'straw' | 'sailor' }> = [
      // Sakura Shrine Village
      { x: -1.0, y: 0, z: -4.4, rad: 1.6, role: 'Straw-Hat Ronin', hat: 'straw' },
      { x: 1.5, y: 0, z: -5.8, rad: 1.8, role: 'Shrine Guardian', hat: 'straw' },
      { x: 0.2, y: 0, z: -9.8, rad: 2.2, role: 'Village Swordsman', hat: 'straw' },
      { x: 3.4, y: 0, z: -7.4, rad: 1.6, role: 'Dojo Disciple', hat: 'straw' },
      { x: -3.2, y: 0, z: -8.0, rad: 1.7, role: 'Tea Merchant', hat: 'straw' },
      // Whispering Forest
      { x: -26.0, y: 0, z: -22.0, rad: 2.6, role: 'Forest Scout', hat: 'straw' },
      { x: -29.5, y: 0, z: -26.0, rad: 2.4, role: 'Shrine Maiden', hat: 'straw' },
      // Harbor Dock Cove
      { x: 32.0, y: 0, z: -17.0, rad: 2.4, role: 'Harbor Sailor', hat: 'sailor' },
      { x: 28.5, y: 0, z: -19.5, rad: 2.2, role: 'Dock Merchant', hat: 'sailor' },
      // Twin Dragon Peaks
      { x: -4.2, y: 0, z: -43.5, rad: 2.5, role: 'Mountain Hermit', hat: 'straw' },
      // Obsidian Duel Arena
      { x: 21.0, y: 0, z: 14.8, rad: 3.0, role: 'Duelist Master', hat: 'straw' },
      { x: 23.8, y: 0, z: 17.5, rad: 2.8, role: 'Rival Sorcerer', hat: 'straw' },
      // Floating Sky-Ruins Sanctuary (high in the clouds!)
      { x: -2.2, y: 15.5, z: -29.5, rad: 2.6, role: 'Celestial Monk', hat: 'straw' },
      { x: 2.5, y: 15.5, z: -28.0, rad: 2.4, role: 'Sky Shrine Keeper', hat: 'straw' }
    ];

    spawns.forEach((sp, idx) => {
      const groupKey = `person-${idx}`;
      const robeMat = robeMats[idx % robeMats.length];

      const bodyGeo = new THREE.CylinderGeometry(0.24, 0.4, 1.18, 7);
      const bodyMesh = new THREE.Mesh(bodyGeo, robeMat);
      bodyMesh.position.set(sp.x, sp.y + 0.59, sp.z);
      const bodyBlock = this.registerBlock(bodyMesh, 'furniture', sp.role, groupKey, 'person', 0.59, 0.42, true, 0x4164a8);

      // SphereGeometry with clean UVs rotated so the painted anime eyes face forward (+Z)!
      const headGeo = new THREE.SphereGeometry(0.24, 12, 10);
      headGeo.rotateY(-Math.PI / 2);
      const headMesh = new THREE.Mesh(headGeo, this.sharedMaterials.faceCalm);
      headMesh.position.set(sp.x, sp.y + 1.4, sp.z);
      const headBlock = this.registerBlock(headMesh, 'furniture', `${sp.role} Face`, groupKey, 'person', 0.24, 0.26, true, 0xf6ccb0);

      const hatGeo =
        sp.hat === 'sailor'
          ? new THREE.CylinderGeometry(0.28, 0.34, 0.18, 8)
          : new THREE.ConeGeometry(0.48, 0.24, 8);
      const hatMesh = new THREE.Mesh(
        hatGeo,
        sp.hat === 'sailor' ? this.sharedMaterials.sailorCap : this.sharedMaterials.strawHat
      );
      hatMesh.position.set(sp.x, sp.y + 1.68, sp.z);
      const hatBlock = this.registerBlock(hatMesh, 'furniture', `${sp.role} Hat`, groupKey, 'person', 0.14, 0.46, true, 0xe6c36e);

      this.roamingPeople.push({
        groupKey,
        role: sp.role,
        bodyBlock,
        headBlock,
        hatBlock,
        originX: sp.x,
        originZ: sp.z,
        groundY: sp.y,
        patrolRadius: sp.rad,
        angle: idx * 1.1 + this.seed,
        speed: 0.55 + (idx % 3) * 0.22,
        panicTimer: 0,
        panicDir: new THREE.Vector3(1, 0, 0),
        bobPhase: idx * 0.9,
        alive: true,
        isPanickedVisual: false
      });
    });
  }

  private buildFoliageAndBoulders(): void {
    const boulderSpecs = [
      { x: -4.8, z: -6.2, r: 1.2, h: 0.95 },
      { x: 2.9, z: -11.4, r: 1.5, h: 1.25 },
      { x: -18.5, z: -26.0, r: 1.7, h: 1.35 },
      { x: 18.0, z: -22.0, r: 1.6, h: 1.3 }
    ];
    boulderSpecs.forEach((m, i) => {
      const geo = new THREE.DodecahedronGeometry(m.r, 0);
      geo.scale(1.15, m.h / m.r, 0.95);
      const mesh = new THREE.Mesh(geo, i % 2 === 0 ? this.sharedMaterials.rockA : this.sharedMaterials.mossRock);
      mesh.position.set(m.x, m.h * 0.5, m.z);
      mesh.rotation.y = this.rand(30 + i) * Math.PI;
      this.registerBlock(mesh, 'wall', 'Valley Boulder', `boulder-${i}`, 'mountain', m.h * 0.5, m.r, true, 0x707e8f);
    });

    const bushCoords: Array<[number, number, number]> = [
      [-3.4, 0.48, -2.9],
      [-5.1, 0.55, -3.7],
      [2.6, 0.5, -3.8],
      [4.4, 0.52, -3.5],
      [8.0, 0.65, -8.5],
      [-14.6, 0.72, -16.5],
      [14.4, 0.58, -11.8],
      [16.2, 0.62, 11.2]
    ];
    bushCoords.forEach(([bx, by, bz], idx) => {
      const r = 0.58 + this.rand(60 + idx) * 0.45;
      const bush = new THREE.Mesh(
        new THREE.IcosahedronGeometry(r, 0),
        idx % 2 === 0 ? this.sharedMaterials.bushLime : this.sharedMaterials.pine
      );
      bush.position.set(bx, by, bz);
      bush.scale.set(1.25, 0.82, 1.15);
      this.registerBlock(bush, 'furniture', 'Anime Bush', `bush-${idx}`, 'foliage', r * 0.65, r, true, 0x9be048);
    });
  }

  private alertNearbyPeople(epicenter: THREE.Vector3, radius = 12.5): void {
    for (let i = 0; i < this.roamingPeople.length; i++) {
      const p = this.roamingPeople[i];
      if (!p.alive) continue;
      if (Math.abs(p.groundY - epicenter.y) > 8) continue;
      _v1.copy(p.bodyBlock.mesh.position).sub(epicenter);
      _v1.y = 0;
      const dist = _v1.length();
      if (dist < radius) {
        p.panicTimer = 4.2;
        if (dist > 0.05) p.panicDir.copy(_v1).normalize();
        else p.panicDir.set(Math.cos(i), 0, Math.sin(i)).normalize();
      }
    }
  }

  public sliceAlongWorldPlane(
    hitSurface: RoomSurface,
    hitPoint: THREE.Vector3,
    sliceDirection: THREE.Vector3,
    cutPlaneNormal: THREE.Vector3,
    bladeAxis: THREE.Vector3,
    bladeWidth = 2.6
  ): SliceWorldOutcome {
    const hitBlock = hitSurface.mesh.userData.islandBlock as DestructibleStructureBlock | undefined;
    if (!hitBlock) {
      return { choppedCount: 0, hitLabel: hitSurface.label, category: 'floor', newPieceCount: 0, explodedPositions: [] };
    }

    this.alertNearbyPeople(hitPoint, 12.5);

    const planeN = cutPlaneNormal.clone().normalize();
    _worldPlane.setFromNormalAndCoplanarPoint(planeN, hitPoint);

    const candidates: DestructibleStructureBlock[] = [hitBlock];
    const halfSpan = bladeWidth * 0.56;

    for (let i = 0; i < this.blocks.length; i++) {
      const b = this.blocks[i];
      if (b === hitBlock) continue;
      if (this.clockSec < b.canSliceAgainAt) continue;

      const dPlane = Math.abs(_worldPlane.distanceToPoint(b.mesh.position));
      if (dPlane > b.radius * 1.15) continue;

      _v1.copy(b.mesh.position).sub(hitPoint);
      const alongBlade = Math.abs(_v1.dot(bladeAxis));
      const alongDir = Math.abs(_v1.dot(sliceDirection));
      if (alongBlade <= halfSpan + b.radius && alongDir <= 1.8 + b.radius) {
        candidates.push(b);
      }
    }

    let choppedCount = 0;
    let newPieceCount = 0;
    const hitGroups = new Set<string>();
    const explodedPositions: THREE.Vector3[] = [];

    for (const target of candidates) {
      if (this.clockSec < target.canSliceAgainAt) continue;
      hitGroups.add(target.structureGroup);

      if (target.isExplosive && !target.exploded) {
        target.exploded = true;
        explodedPositions.push(target.mesh.position.clone());
      }

      if (target.category === 'person') {
        for (const p of this.roamingPeople) {
          if (p.groupKey === target.structureGroup) p.alive = false;
        }
      }

      if (target.category === 'tree' || target.category === 'foliage') {
        const isSakura = target.surface.label.includes('Sakura');
        this.spawnPetalBurst(target.mesh.position, isSakura ? 26 : 16, isSakura);
      }

      let didSplit = false;
      if (target.canMeshSlice && target.chopDepth < MAX_CHOP_DEPTH && target.radius > 0.16) {
        target.mesh.updateMatrixWorld(true);
        _invMat.copy(target.mesh.matrixWorld).invert();
        _localPlane.copy(_worldPlane).applyMatrix4(_invMat);

        const distCenter = _localPlane.distanceToPoint(_v3.set(0, 0, 0));
        if (Math.abs(distCenter) > target.radius * 0.65) {
          _localPlane.constant = -THREE.MathUtils.clamp(distCenter, -target.radius * 0.42, target.radius * 0.42);
        }

        const split = sliceGeometryByPlane(target.mesh.geometry, _localPlane);
        if (split) {
          didSplit = true;
          choppedCount++;
          newPieceCount += 2;

          const worldMatrix = target.mesh.matrixWorld.clone();
          const worldQuat = target.mesh.quaternion.clone();
          const worldScale = target.mesh.scale.clone();

          const spawnHalf = (half: typeof split.posHalf, sideSign: 1 | -1) => {
            const capMat = new THREE.MeshBasicMaterial({ color: 0xffd6e2 });
            const matPair: THREE.Material[] = [target.primaryMat, capMat];
            const mesh = new THREE.Mesh(half.geometry, matPair);

            const worldPos = half.localOffset.clone().applyMatrix4(worldMatrix);
            mesh.position.copy(worldPos);
            mesh.quaternion.copy(worldQuat);
            mesh.scale.copy(worldScale);

            const halfH = Math.max(0.12, half.halfSize.y * worldScale.y);
            const rad = Math.max(0.14, half.radius * Math.max(worldScale.x, worldScale.y, worldScale.z));

            const childBlock = this.registerBlock(
              mesh,
              target.surface.semanticType,
              target.surface.label,
              target.structureGroup,
              target.category,
              halfH,
              rad,
              target.chopDepth === 0,
              target.fractureMatTint,
              target.chopDepth + 1,
              capMat
            );

            childBlock.isDynamic = true;
            childBlock.isShattered = true;
            childBlock.slicePauseTimer = 0.085;
            childBlock.pendingVelocity
              .copy(target.velocity)
              .addScaledVector(planeN, sideSign * (1.8 + Math.random() * 1.2))
              .addScaledVector(bladeAxis, sideSign * (2.6 + Math.random() * 1.4))
              .addScaledVector(sliceDirection, 1.45)
              .add(new THREE.Vector3(0, sideSign > 0 ? 1.85 : 0.45, 0));
            childBlock.pendingAngular.set(
              (Math.random() - 0.5) * 3.8,
              (Math.random() - 0.5) * 3.2,
              sideSign * (1.4 + Math.random() * 2.4)
            );
          };

          spawnHalf(split.posHalf, 1);
          spawnHalf(split.negHalf, -1);
          this.removeBlock(target);
        }
      }

      if (!didSplit) {
        target.isDynamic = true;
        target.isSleeping = false;
        target.isShattered = true;
        target.canSliceAgainAt = this.clockSec + 0.12;
        target.velocity
          .addScaledVector(bladeAxis, 4.2)
          .addScaledVector(sliceDirection, 3.8)
          .add(new THREE.Vector3(0, 2.4, 0));
        target.angularVelocity.set(
          (Math.random() - 0.5) * 8,
          (Math.random() - 0.5) * 8,
          (Math.random() - 0.5) * 8
        );
        choppedCount++;
      }
    }

    const cutY = hitPoint.y;
    for (let i = 0; i < this.blocks.length; i++) {
      const b = this.blocks[i];
      if (!hitGroups.has(b.structureGroup)) continue;
      if (!b.isDynamic && b.mesh.position.y > cutY + 0.1) {
        b.isDynamic = true;
        b.isSleeping = false;
        b.isShattered = true;
        b.slicePauseTimer = 0.095;
        b.pendingVelocity
          .copy(bladeAxis)
          .multiplyScalar(2.4 + Math.random() * 1.4)
          .addScaledVector(sliceDirection, 1.6)
          .add(new THREE.Vector3(0, 1.15, 0));
        b.pendingAngular.set(
          (Math.random() - 0.5) * 2.2,
          (Math.random() - 0.5) * 1.6,
          (Math.random() - 0.5) * 2.4
        );
      }
    }

    // Trigger secondary radial blast for any sliced explosive keg / campfire!
    for (const expPos of explodedPositions) {
      this.applyRadialExplosion(expPos, 7.2, 13.5);
    }

    this.pruneBlocksIfNeeded();
    return {
      choppedCount,
      hitLabel: hitBlock.surface.label,
      category: hitBlock.category,
      newPieceCount,
      explodedPositions
    };
  }

  public applyRadialExplosion(
    center: THREE.Vector3,
    radius = 6.8,
    force = 12.0,
    onChainExplosion?: (pos: THREE.Vector3) => void
  ): number {
    this.alertNearbyPeople(center, radius + 7.5);
    let affected = 0;
    const secondaryExplosions: THREE.Vector3[] = [];

    for (let i = 0; i < this.blocks.length; i++) {
      const b = this.blocks[i];
      _v1.copy(b.mesh.position).sub(center);
      const dist = _v1.length();
      if (dist > radius + b.radius) continue;

      const falloff = Math.max(0.28, 1 - dist / (radius + b.radius));
      if (dist < 0.01) _v1.set(0, 1, -1);
      _v1.normalize();

      if (b.isExplosive && !b.exploded) {
        b.exploded = true;
        secondaryExplosions.push(b.mesh.position.clone());
      }

      if (b.category === 'person') {
        for (const p of this.roamingPeople) {
          if (p.groupKey === b.structureGroup) p.alive = false;
        }
      }
      if (b.category === 'tree') {
        this.spawnPetalBurst(b.mesh.position, 14, b.surface.label.includes('Sakura'));
      }

      b.isDynamic = true;
      b.isSleeping = false;
      b.isShattered = true;
      b.slicePauseTimer = 0;
      b.velocity.addScaledVector(_v1, force * falloff);
      b.velocity.y += (4.4 + Math.random() * 3.8) * falloff;
      b.angularVelocity.set(
        (Math.random() - 0.5) * 5.2,
        (Math.random() - 0.5) * 5.2,
        (Math.random() - 0.5) * 5.2
      );
      affected++;
    }

    for (const pos of secondaryExplosions) {
      onChainExplosion?.(pos);
      this.applyRadialExplosion(pos, 6.2, 11.5);
    }

    return affected;
  }

  public raycastSurfaces(
    origin: THREE.Vector3,
    direction: THREE.Vector3,
    maxDistance = 68
  ): { surface: RoomSurface; point: THREE.Vector3; normal: THREE.Vector3; distance: number } | null {
    if (!this.worldGroup.visible) return null;
    this.ensureSurfaceCache();
    if (this.meshCache.length === 0) return null;

    _v2.copy(direction).normalize();
    _raycaster.set(origin, _v2);
    _raycaster.near = 0.1;
    _raycaster.far = maxDistance;

    const hits = _raycaster.intersectObjects(this.meshCache, false);
    if (hits.length === 0) return null;

    const hit = hits[0];
    const surface = hit.object.userData.surface as RoomSurface | undefined;
    if (!surface) return null;

    const normal = hit.face
      ? hit.face.normal.clone().transformDirection(hit.object.matrixWorld).normalize()
      : surface.normal.clone();
    if (normal.dot(_v2) > 0) normal.negate();

    return {
      surface,
      point: hit.point.clone(),
      normal,
      distance: hit.distance
    };
  }

  public findSurfaceByIntent(
    targetType: SemanticSurfaceType,
    camera: THREE.Camera
  ): { surface: RoomSurface; hitPoint: THREE.Vector3; hitNormal: THREE.Vector3 } | null {
    this.ensureSurfaceCache();
    camera.getWorldPosition(_camPos);
    _camDir.set(0, 0, -1).applyQuaternion(camera.quaternion).normalize();

    const candidates = this.surfaceCache.filter((s) => s.semanticType === targetType);
    const pool = candidates.length > 0 ? candidates : this.surfaceCache;
    if (pool.length === 0) return null;

    let best = pool[0];
    let bestScore = -Infinity;
    for (let i = 0; i < pool.length; i++) {
      const s = pool[i];
      s.mesh.getWorldPosition(_v1);
      _v2.copy(_v1).sub(_camPos);
      const dist = Math.max(0.5, _v2.length());
      _v2.divideScalar(dist);
      const score = _camDir.dot(_v2) * 2.4 - dist * 0.03;
      if (score > bestScore) {
        bestScore = score;
        best = s;
      }
    }

    const center = new THREE.Vector3();
    best.mesh.getWorldPosition(center);
    const hitNormal = _camPos.clone().sub(center).normalize();
    return { surface: best, hitPoint: center, hitNormal };
  }

  public update(
    dt: number,
    elapsedTime: number,
    blackHolePos: THREE.Vector3 | null,
    blackHolePull = 0
  ): void {
    this.clockSec = elapsedTime;
    if (!this.worldGroup.visible) return;
    this.skyMat.uniforms.uTime.value = elapsedTime;

    // Pulse distant undiscovered Place Sky-Beacons gently
    for (let i = 0; i < this.places.length; i++) {
      const b = this.places[i].beaconMesh;
      if (b) {
        b.rotation.y += dt * 0.45;
      }
    }

    // 1. Animate roaming anime villagers & expressive calm -> panicked faces!
    for (let i = 0; i < this.roamingPeople.length; i++) {
      const p = this.roamingPeople[i];
      if (!p.alive || p.bodyBlock.isDynamic || p.headBlock.isDynamic) {
        p.alive = false;
        continue;
      }

      const isPanicking = p.panicTimer > 0;
      if (isPanicking !== p.isPanickedVisual) {
        p.isPanickedVisual = isPanicking;
        p.headBlock.mesh.material = isPanicking
          ? this.sharedMaterials.facePanic
          : this.sharedMaterials.faceCalm;
        p.headBlock.primaryMat = p.headBlock.mesh.material as THREE.Material;
      }

      let nx = p.bodyBlock.mesh.position.x;
      let nz = p.bodyBlock.mesh.position.z;

      if (isPanicking) {
        p.panicTimer = Math.max(0, p.panicTimer - dt);
        const runSpeed = 3.6;
        nx += p.panicDir.x * runSpeed * dt;
        nz += p.panicDir.z * runSpeed * dt;
        if (p.groundY > 10) {
          if (Math.hypot(nx, nz + 30) > 8.5) p.panicDir.negate();
        } else if (Math.hypot(nx, nz + 12) > 54) {
          p.panicDir.negate();
        }
        const yaw = Math.atan2(p.panicDir.x, p.panicDir.z);
        p.bodyBlock.mesh.rotation.y = yaw;
        p.headBlock.mesh.rotation.y = yaw;
        p.hatBlock.mesh.rotation.y = yaw;
      } else {
        p.angle += p.speed * dt * 0.55;
        const targetX = p.originX + Math.cos(p.angle) * p.patrolRadius;
        const targetZ = p.originZ + Math.sin(p.angle) * p.patrolRadius;
        const dx = targetX - nx;
        const dz = targetZ - nz;
        nx += dx * Math.min(1, dt * 1.8);
        nz += dz * Math.min(1, dt * 1.8);
        const yaw = Math.atan2(dx, dz);
        p.bodyBlock.mesh.rotation.y = yaw;
        p.headBlock.mesh.rotation.y = yaw;
        p.hatBlock.mesh.rotation.y = yaw;
      }

      const bobFreq = isPanicking ? 18 : 7.5;
      const bobAmp = isPanicking ? 0.12 : 0.045;
      const bob = Math.abs(Math.sin(elapsedTime * bobFreq + p.bobPhase)) * bobAmp;

      p.bodyBlock.mesh.position.set(nx, p.groundY + 0.59 + bob, nz);
      p.headBlock.mesh.position.set(nx, p.groundY + 1.4 + bob * 1.15, nz);
      p.hatBlock.mesh.position.set(nx, p.groundY + 1.68 + bob * 1.25, nz);
    }

    // 2. Step dynamic sliced blocks (anime freeze-slide + cooling cut caps + auto-sleep)
    const hotCol = new THREE.Color(0xffd8e4);
    const coolCol = new THREE.Color(0x232938);

    for (let i = 0; i < this.blocks.length; i++) {
      const b = this.blocks[i];

      if (b.cutCapMat && b.cutGlowAge < 0.65) {
        b.cutGlowAge += dt;
        const coolT = Math.min(1, b.cutGlowAge / 0.5);
        b.cutCapMat.color.copy(hotCol).lerp(coolCol, coolT);
      }

      if (blackHolePos && blackHolePull > 0) {
        b.isDynamic = true;
        b.isSleeping = false;
        b.slicePauseTimer = 0;
      }
      if (!b.isDynamic || b.isSleeping) continue;

      if (b.slicePauseTimer > 0) {
        b.slicePauseTimer -= dt;
        if (b.slicePauseTimer <= 0) {
          b.velocity.copy(b.pendingVelocity);
          b.angularVelocity.copy(b.pendingAngular);
        }
        continue;
      }

      if (blackHolePos && blackHolePull > 0) {
        _v1.copy(blackHolePos).sub(b.mesh.position);
        const dist = Math.max(0.3, _v1.length());
        _v1.divideScalar(dist);
        _v2.set(-_v1.z, 0.25, _v1.x).normalize();
        b.velocity.addScaledVector(_v1, blackHolePull * dt * (3.6 / Math.max(0.7, dist * 0.35)));
        b.velocity.addScaledVector(_v2, blackHolePull * 0.55 * dt);
        b.velocity.multiplyScalar(0.975);
        b.mesh.scale.multiplyScalar(Math.max(0.02, 1 - dt * 0.28 * Math.min(1, 3.0 / dist)));
      } else {
        b.velocity.y -= 10.6 * dt;
      }

      b.mesh.position.addScaledVector(b.velocity, dt);
      b.mesh.rotation.x += b.angularVelocity.x * dt;
      b.mesh.rotation.y += b.angularVelocity.y * dt;
      b.mesh.rotation.z += b.angularVelocity.z * dt;

      if (!blackHolePos) {
        const groundY = this.getGroundHeightAt(b.mesh.position.x, b.mesh.position.z, b.mesh.position.y);
        const floorStop = groundY + Math.max(0.1, b.halfHeight * 0.72);
        if (b.mesh.position.y < floorStop) {
          b.mesh.position.y = floorStop;
          b.velocity.y = Math.abs(b.velocity.y) * 0.26;
          b.velocity.x *= 0.72;
          b.velocity.z *= 0.72;
          b.angularVelocity.multiplyScalar(0.65);
          if (Math.abs(b.velocity.y) < 0.22 && b.velocity.lengthSq() < 0.06) {
            b.velocity.set(0, 0, 0);
            b.angularVelocity.set(0, 0, 0);
            b.isSleeping = true;
          }
        }
      }
    }

    // 3. Step GPU-instanced Sakura blossoms & leaves
    let petalsDirty = false;
    for (let i = 0; i < MAX_PETALS; i++) {
      const p = this.petalSlots[i];
      if (!p.active) continue;
      petalsDirty = true;
      p.age += dt;
      if (p.age >= p.maxAge) {
        p.active = false;
        this.hideInst(this.petalInst, i);
      } else {
        p.vel.y -= 1.15 * dt;
        p.vel.x += Math.sin(elapsedTime * 3.5 + i) * 1.4 * dt;
        p.vel.multiplyScalar(0.985);
        p.pos.addScaledVector(p.vel, dt);
        if (p.pos.y < 0.05) {
          p.pos.y = 0.05;
          p.vel.set(0, 0, 0);
        }
        p.rot.addScaledVector(p.angVel, dt);
        _euler.set(p.rot.x, p.rot.y, p.rot.z);
        _quat.setFromEuler(_euler);
        const fade = p.age > p.maxAge * 0.75 ? 1 - (p.age - p.maxAge * 0.75) / (p.maxAge * 0.25) : 1;
        _scale.setScalar(p.scale * Math.max(0.01, fade));
        _mat4.compose(p.pos, _quat, _scale);
        this.petalInst.setMatrixAt(i, _mat4);
      }
    }
    if (petalsDirty) this.petalInst.instanceMatrix.needsUpdate = true;

    // 4. Step GPU-instanced falling shattered Sky Shards
    let shardsDirty = false;
    for (let i = 0; i < MAX_SKY_SHARDS; i++) {
      const s = this.skyShardSlots[i];
      if (!s.active) continue;
      shardsDirty = true;
      s.age += dt;
      if (s.age >= s.maxAge) {
        s.active = false;
        this.hideInst(this.skyShardInst, i);
      } else {
        s.vel.y -= 8.8 * dt;
        s.pos.addScaledVector(s.vel, dt);
        if (s.pos.y < 0.14) {
          s.pos.y = 0.14;
          s.vel.y = Math.abs(s.vel.y) * 0.35;
          s.vel.x *= 0.74;
          s.vel.z *= 0.74;
          s.angVel.multiplyScalar(0.65);
        }
        s.rot.addScaledVector(s.angVel, dt);
        _euler.set(s.rot.x, s.rot.y, s.rot.z);
        _quat.setFromEuler(_euler);
        const fade = s.age > s.maxAge * 0.78 ? 1 - (s.age - s.maxAge * 0.78) / (s.maxAge * 0.22) : 1;
        _scale.setScalar(s.scale * Math.max(0.01, fade));
        _mat4.compose(s.pos, _quat, _scale);
        this.skyShardInst.setMatrixAt(i, _mat4);
      }
    }
    if (shardsDirty) this.skyShardInst.instanceMatrix.needsUpdate = true;
  }
}
