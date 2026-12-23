import * as THREE from 'three';
import type { RoomSurface, SemanticSurfaceType } from '../types/xr';

const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _raycaster = new THREE.Raycaster();
const _camPos = new THREE.Vector3();
const _camDir = new THREE.Vector3();

/**
 * A real physically-splittable 3D block (cliff tier, mountain peak, dojo roof,
 * temple wall, stone pillar, or boulder) that can be sliced clean off along a
 * straight Dismantle plane or blasted flying by a Quake Fist shockwave!
 */
export interface DestructibleStructureBlock {
  id: string;
  mesh: THREE.Mesh;
  outline: THREE.Mesh | null;
  surface: RoomSurface;
  /** Group tag (e.g. 'cliff-left', 'dojo', 'pillar-1') so slicing splits whole stacks cleanly. */
  structureGroup: string;
  tierY: number;
  isDynamic: boolean;
  isShattered: boolean;
  velocity: THREE.Vector3;
  angularVelocity: THREE.Vector3;
  baseY: number;
  halfHeight: number;
  radius: number;
  fractureMatTint: number;
}

/**
 * Generates a crisp 3-band nearest-neighbor Toon gradient texture so Three.js
 * `MeshToonMaterial` renders authentic hard-edged anime cel shading at 90Hz.
 */
function createToonGradientMap(): THREE.DataTexture {
  const data = new Uint8Array([
    108, 108, 108, 255,
    185, 185, 185, 255,
    255, 255, 255, 255
  ]);
  const tex = new THREE.DataTexture(data, 3, 1, THREE.RGBAFormat);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Custom GLSL bright daytime cel-shaded anime sky dome with crisp stylized
 * layered puffy clouds (bright white sun rims + soft blue-slate undersides),
 * directly inspired by the Instagram Reel's vibrant daytime aesthetic.
 */
function createAnimeSkyMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uTime: { value: 0 },
      uSeed: { value: 1.0 }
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

        // Crisp daytime anime sky gradient (vivid azure zenith -> soft pastel horizon)
        vec3 horizon = vec3(0.68, 0.87, 0.99);
        vec3 midSky = vec3(0.24, 0.58, 0.93);
        vec3 zenith = vec3(0.11, 0.36, 0.78);

        vec3 sky = mix(horizon, midSky, smoothstep(0.0, 0.38, y));
        sky = mix(sky, zenith, smoothstep(0.32, 0.92, y));

        // Stylized cel-shaded puffy anime clouds across the upper hemisphere
        if (d.y > 0.03) {
          vec2 cloudUv = d.xz / (d.y + 0.24) * 1.15 + vec2(uTime * 0.012 + uSeed * 4.0, uSeed * 2.3);
          float cBase = fbm(cloudUv * 1.45);
          float cRim = fbm(cloudUv * 1.45 + vec2(0.12, 0.16));

          float cloudMask = smoothstep(0.49, 0.535, cBase) * smoothstep(0.03, 0.18, d.y);
          float highlight = smoothstep(0.44, 0.56, cRim);

          vec3 cloudShadow = vec3(0.64, 0.76, 0.92);
          vec3 cloudLight = vec3(0.99, 0.995, 1.0);
          vec3 cloudCol = mix(cloudShadow, cloudLight, step(0.42, highlight));

          // Crisp anime bright rim outline on cloud tops
          float edgeRim = smoothstep(0.49, 0.525, cBase) * (1.0 - smoothstep(0.525, 0.57, cBase));
          cloudCol = mix(cloudCol, vec3(1.0), edgeRim * 0.8);

          sky = mix(sky, cloudCol, cloudMask);
        }

        // Below horizon warm ocean mist
        if (d.y < 0.0) {
          sky = mix(horizon, vec3(0.16, 0.45, 0.72), smoothstep(0.0, -0.25, d.y));
        }

        gl_FragColor = vec4(sky, 1.0);
      }
    `
  });
}

/**
 * Procedural Cel-Shaded Anime Island Valley for WebXR (`immersive-vr` & Desktop):
 * - Towering stacked low-poly mountain peaks & cliff formations that physically
 *   split, slide off, and tumble apart when sliced by Dismantle!
 * - Traditional Japanese Dojo / Temple with dark-blue tiled roofs, white walls,
 *   gold gable trim, and a crimson Torii gate
 * - Terraced lush green hills, yellow-green foliage clusters, stone pillars,
 *   cel-shaded sky with layered clouds, and one-tap `NEW ISLAND` regeneration!
 */
export class AnimeIslandWorld {
  public readonly worldGroup = new THREE.Group();
  public readonly islandGroup = new THREE.Group();
  public readonly blocks: DestructibleStructureBlock[] = [];

  private skyMesh: THREE.Mesh;
  private skyMat: THREE.ShaderMaterial;
  private oceanMesh: THREE.Mesh;
  private toonGradient: THREE.DataTexture;
  private outlineMat: THREE.MeshBasicMaterial;

  private surfaceCache: RoomSurface[] = [];
  private meshCache: THREE.Mesh[] = [];
  private seed = 1;
  private idCounter = 0;

  constructor(scene: THREE.Scene) {
    this.worldGroup.name = 'DestroyXR_AnimeIsland';
    this.toonGradient = createToonGradientMap();
    this.outlineMat = new THREE.MeshBasicMaterial({
      color: 0x101622,
      side: THREE.BackSide
    });

    // Bright cel-shaded anime sky dome
    this.skyMat = createAnimeSkyMaterial();
    this.skyMesh = new THREE.Mesh(new THREE.SphereGeometry(78, 32, 20), this.skyMat);
    this.skyMesh.renderOrder = -10;
    this.worldGroup.add(this.skyMesh);

    // Stylized cel-shaded ocean plane surrounding the valley
    this.oceanMesh = new THREE.Mesh(
      new THREE.CircleGeometry(72, 36),
      new THREE.MeshToonMaterial({
        color: 0x2689d6,
        gradientMap: this.toonGradient
      })
    );
    this.oceanMesh.rotation.x = -Math.PI / 2;
    this.oceanMesh.position.y = -0.35;
    this.worldGroup.add(this.oceanMesh);

    this.worldGroup.add(this.islandGroup);
    scene.add(this.worldGroup);

    this.generateIsland(1);
  }

  public setVisible(visible: boolean): void {
    this.worldGroup.visible = visible;
  }

  public isVisible(): boolean {
    return this.worldGroup.visible;
  }

  public getSurfaces(): RoomSurface[] {
    return this.surfaceCache;
  }

  public getSeed(): number {
    return this.seed;
  }

  /** Regenerates a brand-new procedural cel-shaded anime island (`NEW ISLAND` button!). */
  public regenerateIsland(): number {
    this.seed += 1;
    this.generateIsland(this.seed);
    return this.seed;
  }

  public restoreIsland(): void {
    this.generateIsland(this.seed);
  }

  private rand(n: number): number {
    const x = Math.sin(n * 127.1 + this.seed * 311.7) * 43758.5453;
    return x - Math.floor(x);
  }

  private makeToonMat(colorHex: number): THREE.MeshToonMaterial {
    return new THREE.MeshToonMaterial({
      color: colorHex,
      gradientMap: this.toonGradient
    });
  }

  private addInkOutline(mesh: THREE.Mesh, thickness = 1.038): THREE.Mesh {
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
    halfHeight: number,
    radius: number,
    withOutline = true,
    tint = 0x5c6878
  ): DestructibleStructureBlock {
    const outline = withOutline ? this.addInkOutline(mesh, 1.035) : null;
    const surface: RoomSurface = {
      id: `island-${semanticType}-${++this.idCounter}`,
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
      tierY: mesh.position.y,
      isDynamic: false,
      isShattered: false,
      velocity: new THREE.Vector3(),
      angularVelocity: new THREE.Vector3(),
      baseY: mesh.position.y,
      halfHeight,
      radius,
      fractureMatTint: tint
    };
    mesh.userData.surface = surface;
    mesh.userData.islandBlock = block;
    mesh.userData.semanticType = semanticType;
    this.islandGroup.add(mesh);
    this.blocks.push(block);
    return block;
  }

  private clearIsland(): void {
    while (this.islandGroup.children.length > 0) {
      const child = this.islandGroup.children[0];
      this.islandGroup.remove(child);
      if (child instanceof THREE.Mesh) {
        child.geometry.dispose();
        if (child.material instanceof THREE.Material && child.material !== this.outlineMat) {
          child.material.dispose();
        }
      }
    }
    this.blocks.length = 0;
    this.surfaceCache = [];
    this.meshCache = [];
  }

  private generateIsland(seed: number): void {
    this.clearIsland();
    this.skyMat.uniforms.uSeed.value = seed * 1.37;

    // 1. Main Valley Ground Platform (green terraced grass plateau around player at origin)
    const groundMat = this.makeToonMat(0x63a849);
    const groundMesh = new THREE.Mesh(new THREE.CylinderGeometry(28, 32, 0.7, 14), groundMat);
    groundMesh.position.set(0, -0.35, -6);
    const groundSurface: RoomSurface = {
      id: `island-floor-${++this.idCounter}`,
      semanticType: 'floor',
      label: 'Emerald Valley Meadow',
      mesh: groundMesh,
      normal: new THREE.Vector3(0, 1, 0),
      width: 56,
      height: 56,
      damage: 0,
      isRealXR: false,
      hitCount: 0
    };
    groundMesh.userData.surface = groundSurface;
    groundMesh.userData.semanticType = 'floor';
    this.islandGroup.add(groundMesh);

    // Subtle dirt valley path leading from viewer toward the distant peaks
    const pathMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(3.2, 24),
      this.makeToonMat(0xb89c78)
    );
    pathMesh.rotation.x = -Math.PI / 2;
    pathMesh.position.set(0, 0.015, -10.5);
    this.islandGroup.add(pathMesh);

    // 2. Towering Hero Mountain Cliffs (built in 4–5 physically separable vertical tiers
    //    so a straight Dismantle slice literally shears the top half of the mountain off!)
    const leftCliffX = -7.2 - this.rand(1) * 2.2;
    const leftCliffZ = -13.5 - this.rand(2) * 3.0;
    this.buildSliceableCliffTower('cliff-left', 'Titan Spire Cliff', leftCliffX, leftCliffZ, 5, 3.3, 0x7b8899);

    const centerPeakX = -0.8 + (this.rand(3) - 0.5) * 4.5;
    const centerPeakZ = -20.5 - this.rand(4) * 3.5;
    this.buildSliceableCliffTower('cliff-center', 'Emerald Peak Ridge', centerPeakX, centerPeakZ, 5, 4.2, 0x6f7f91);

    const rightPeakX = 11.2 + this.rand(5) * 2.6;
    const rightPeakZ = -18.5 - this.rand(6) * 3.5;
    this.buildSliceableCliffTower('cliff-right', 'Eastern Crag Summit', rightPeakX, rightPeakZ, 4, 3.5, 0x768596);

    const sideCliffX = -13.2 - this.rand(7) * 2.0;
    const sideCliffZ = -5.5 + (this.rand(8) - 0.5) * 3.5;
    this.buildSliceableCliffTower('cliff-west', 'Western Cliff Face', sideCliffX, sideCliffZ, 4, 2.8, 0x707d8c);

    // 3. Iconic Japanese Dojo / Temple Building on the right foreground (just like the Reel!)
    const dojoX = 5.4 + (this.rand(9) - 0.5) * 1.4;
    const dojoZ = -6.8 - this.rand(10) * 1.8;
    const dojoYaw = -0.58 + (this.rand(11) - 0.5) * 0.25;
    this.buildJapaneseDojo('dojo-main', dojoX, dojoZ, dojoYaw);

    // 4. Crimson Torii Gate framing the valley center-left
    const toriiX = -1.6 + (this.rand(12) - 0.5) * 2.2;
    const toriiZ = -8.4 - this.rand(13) * 1.5;
    this.buildToriiGate('torii-gate', toriiX, toriiZ);

    // 5. Destructible Low-Poly Foreground Boulders, Stone Monoliths & Terraced Mounds
    const moundSpecs = [
      { x: -4.2, z: -5.4, r: 1.5, h: 1.15, name: 'Mossy Boulder Terrace' },
      { x: -2.4, z: -4.2, r: 1.05, h: 0.85, name: 'Valley Rock Outcrop' },
      { x: 2.8, z: -11.4, r: 1.8, h: 1.5, name: 'Valley Ridge Rock' },
      { x: -5.8, z: -9.8, r: 1.6, h: 1.35, name: 'Cliffside Boulder' }
    ];
    moundSpecs.forEach((m, i) => {
      const jitterX = (this.rand(20 + i) - 0.5) * 1.4;
      const geo = new THREE.DodecahedronGeometry(m.r, 0);
      geo.scale(1.15, m.h / m.r, 0.95);
      const mesh = new THREE.Mesh(geo, this.makeToonMat(i % 2 === 0 ? 0x677582 : 0x5c9446));
      mesh.position.set(m.x + jitterX, m.h * 0.55, m.z);
      mesh.rotation.y = this.rand(30 + i) * Math.PI;
      this.registerBlock(mesh, 'wall', m.name, `mound-${i}`, m.h * 0.55, m.r, true, 0x677582);
    });

    // 6. Vibrant Yellow-Green Stylized Anime Foliage Bushes & Trees
    this.buildAnimeFoliage();

    // Build raycast cache (all destructible blocks + valley floor)
    this.surfaceCache = [groundSurface, ...this.blocks.map((b) => b.surface)];
    this.meshCache = this.surfaceCache.map((s) => s.mesh);
  }

  /**
   * Constructs a tall faceted anime mountain/cliff from stacked separable
   * polygonal tiers so a straight Dismantle slice shears the upper tiers clean
   * off the cliff and lets them slide/tumble down dramatically!
   */
  private buildSliceableCliffTower(
    groupKey: string,
    baseName: string,
    cx: number,
    cz: number,
    tiers: number,
    baseRadius: number,
    rockHex: number
  ): void {
    let currentY = 0;
    const segs = 7;

    for (let t = 0; t < tiers; t++) {
      const ratio = t / tiers;
      const rBottom = baseRadius * (1.0 - ratio * 0.52);
      const rTop = baseRadius * (1.0 - (ratio + 0.85 / tiers) * 0.65);
      const tierH = 2.1 + (t === tiers - 1 ? 0.9 : 0.35);

      const geo = new THREE.CylinderGeometry(Math.max(0.45, rTop), rBottom, tierH, segs, 1);
      // Facet vertices slightly for crisp low-poly anime cliff crags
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

      // Alternate crisp cel-shaded slate rock & sunlit mossy-green terrace caps
      const col = t === 0 ? 0x5c9b48 : t % 2 === 1 ? rockHex : 0x8795a8;
      const mesh = new THREE.Mesh(geo, this.makeToonMat(col));
      mesh.position.set(
        cx + (t % 2 === 0 ? 0.12 : -0.1),
        currentY + tierH * 0.5,
        cz
      );
      mesh.rotation.y = t * 0.35 + this.seed * 0.4;

      this.registerBlock(
        mesh,
        t === tiers - 1 ? 'ceiling' : 'wall',
        `${baseName} · Tier ${t + 1}`,
        groupKey,
        tierH * 0.5,
        rBottom,
        true,
        col
      );
      currentY += tierH - 0.08;
    }
  }

  /**
   * Builds the iconic East-Asian / Japanese Dojo Pavilion with dark-blue tiled
   * tiered roofs, white plaster walls, wooden pillars, and golden gable trim
   * (visible on the right side of the reference Instagram Reel!).
   */
  private buildJapaneseDojo(groupKey: string, x: number, z: number, yaw: number): void {
    const cos = Math.cos(yaw);
    const sin = Math.sin(yaw);
    const place = (lx: number, ly: number, lz: number) =>
      new THREE.Vector3(x + lx * cos - lz * sin, ly, z + lx * sin + lz * cos);

    // Stone foundation plinth
    const baseMesh = new THREE.Mesh(
      new THREE.BoxGeometry(4.2, 0.55, 3.6),
      this.makeToonMat(0x697482)
    );
    baseMesh.position.copy(place(0, 0.275, 0));
    baseMesh.rotation.y = yaw;
    this.registerBlock(baseMesh, 'wall', 'Dojo Stone Foundation', groupKey, 0.275, 2.2, true, 0x697482);

    // White plaster temple walls + dark timber framing
    const wallMesh = new THREE.Mesh(
      new THREE.BoxGeometry(3.6, 2.15, 3.0),
      this.makeToonMat(0xf0eee6)
    );
    wallMesh.position.copy(place(0, 1.62, 0));
    wallMesh.rotation.y = yaw;
    this.registerBlock(wallMesh, 'wall', 'Japanese Dojo Pavilion', groupKey, 1.075, 1.95, true, 0xf0eee6);

    // Shoji Sliding Glass Window Panel on the front face of the Dojo!
    const shojiMesh = new THREE.Mesh(
      new THREE.BoxGeometry(1.9, 1.35, 0.14),
      this.makeToonMat(0xdcf5ff)
    );
    shojiMesh.position.copy(place(0, 1.52, 1.52));
    shojiMesh.rotation.y = yaw;
    this.registerBlock(shojiMesh, 'window', 'Dojo Shoji Window', groupKey, 0.68, 1.0, true, 0xcbeeff);

    // Sweeping dark-blue tiled lower roof (4-sided pagoda hip roof)
    const roof1 = new THREE.Mesh(
      new THREE.ConeGeometry(3.55, 1.35, 4),
      this.makeToonMat(0x28416b)
    );
    roof1.position.copy(place(0, 3.25, 0));
    roof1.rotation.y = yaw + Math.PI / 4;
    this.registerBlock(roof1, 'ceiling', 'Dojo Blue Tiled Roof', groupKey, 0.68, 2.6, true, 0x28416b);

    // Upper pagoda roof peak with bright gold ridge trim
    const roof2 = new THREE.Mesh(
      new THREE.ConeGeometry(2.05, 1.05, 4),
      this.makeToonMat(0x1f3459)
    );
    roof2.position.copy(place(0, 4.25, 0));
    roof2.rotation.y = yaw + Math.PI / 4;
    this.registerBlock(roof2, 'ceiling', 'Dojo Pagoda Spire', groupKey, 0.52, 1.5, true, 0x1f3459);

    const goldCrest = new THREE.Mesh(
      new THREE.BoxGeometry(1.15, 0.24, 0.24),
      this.makeToonMat(0xf4c752)
    );
    goldCrest.position.copy(place(0, 4.78, 0));
    goldCrest.rotation.y = yaw;
    this.registerBlock(goldCrest, 'furniture', 'Golden Gable Ridge', groupKey, 0.12, 0.6, true, 0xf4c752);
  }

  private buildToriiGate(groupKey: string, x: number, z: number): void {
    const redMat = () => this.makeToonMat(0xc93b32);
    const darkCapMat = () => this.makeToonMat(0x1e2532);

    const leftPillar = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.22, 3.8, 8), redMat());
    leftPillar.position.set(x - 1.55, 1.9, z);
    this.registerBlock(leftPillar, 'wall', 'Torii Left Pillar', groupKey, 1.9, 0.28, true, 0xc93b32);

    const rightPillar = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.22, 3.8, 8), redMat());
    rightPillar.position.set(x + 1.55, 1.9, z);
    this.registerBlock(rightPillar, 'wall', 'Torii Right Pillar', groupKey, 1.9, 0.28, true, 0xc93b32);

    const crossBeam = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.28, 0.34), redMat());
    crossBeam.position.set(x, 3.35, z);
    this.registerBlock(crossBeam, 'ceiling', 'Torii Crossbeam', groupKey, 0.15, 2.2, true, 0xc93b32);

    const topCap = new THREE.Mesh(new THREE.BoxGeometry(5.1, 0.34, 0.48), darkCapMat());
    topCap.position.set(x, 3.92, z);
    this.registerBlock(topCap, 'ceiling', 'Torii Kasagi Cap', groupKey, 0.18, 2.5, true, 0x1e2532);
  }

  private buildAnimeFoliage(): void {
    const foliageColors = [0x9be048, 0xdcf052, 0x52a840, 0x77c942];
    const positions: Array<[number, number, number]> = [
      [-3.5, 0.55, -3.8],
      [-5.2, 0.65, -4.6],
      [-1.8, 0.45, -3.5],
      [2.4, 0.55, -4.5],
      [4.2, 0.6, -4.2],
      [8.2, 0.75, -8.8],
      [-7.8, 0.85, -10.2],
      [1.2, 0.65, -14.2],
      [-4.6, 0.7, -15.4],
      [6.8, 0.75, -13.5]
    ];

    positions.forEach(([bx, by, bz], idx) => {
      const jx = (this.rand(40 + idx) - 0.5) * 1.1;
      const jz = (this.rand(50 + idx) - 0.5) * 1.1;
      const r = 0.62 + this.rand(60 + idx) * 0.58;
      const bush = new THREE.Mesh(
        new THREE.IcosahedronGeometry(r, 0),
        this.makeToonMat(foliageColors[idx % foliageColors.length])
      );
      bush.position.set(bx + jx, by, bz + jz);
      bush.scale.set(1.25, 0.82, 1.15);
      this.registerBlock(bush, 'furniture', 'Anime Foliage Cluster', `bush-${idx}`, r * 0.65, r, true, foliageColors[idx % foliageColors.length]);
    });
  }

  /**
   * REAL 3D MOUNTAIN / TEMPLE SLICING!
   * When a straight Dismantle slash intersects a cliff tier or temple block,
   * every tier ABOVE the cut height inside that same structure group physically
   * detaches, slides cleanly along the straight slash direction, and tumbles
   * into the valley!
   */
  public shearStructureAlongSlice(
    hitSurface: RoomSurface,
    sliceDirection: THREE.Vector3,
    cutTangent: THREE.Vector3
  ): number {
    const hitBlock = hitSurface.mesh.userData.islandBlock as DestructibleStructureBlock | undefined;
    if (!hitBlock) return 0;

    let sheared = 0;
    const cutY = hitBlock.mesh.position.y - hitBlock.halfHeight * 0.35;

    for (let i = 0; i < this.blocks.length; i++) {
      const b = this.blocks[i];
      if (b.structureGroup !== hitBlock.structureGroup) continue;
      if (b.mesh.position.y >= cutY - 0.15) {
        b.isDynamic = true;
        b.isShattered = true;
        const heightBoost = Math.max(0, b.mesh.position.y - cutY) * 0.45;
        // Dramatic katana-slice lateral slide + gentle lift before gravity pulls it off the cliff!
        b.velocity
          .copy(cutTangent)
          .multiplyScalar(3.6 + heightBoost)
          .addScaledVector(sliceDirection, 2.8)
          .add(new THREE.Vector3(0, 1.35 + heightBoost * 0.3, 0));
        b.angularVelocity.set(
          (Math.random() - 0.5) * 1.8,
          (Math.random() - 0.5) * 1.4,
          (Math.random() - 0.5) * 2.2
        );
        sheared++;
      }
    }
    return sheared;
  }

  /**
   * Blasts all island blocks within a Quake Fist / Hollow Energy shockwave radius!
   */
  public applyRadialExplosion(center: THREE.Vector3, radius = 6.5, force = 11.5): number {
    let affected = 0;
    for (let i = 0; i < this.blocks.length; i++) {
      const b = this.blocks[i];
      _v1.copy(b.mesh.position).sub(center);
      const dist = _v1.length();
      if (dist > radius + b.radius) continue;

      const falloff = Math.max(0.25, 1 - dist / (radius + b.radius));
      if (dist < 0.01) _v1.set(0, 1, -1);
      _v1.normalize();

      b.isDynamic = true;
      b.isShattered = true;
      b.velocity.addScaledVector(_v1, force * falloff);
      b.velocity.y += (3.8 + Math.random() * 3.5) * falloff;
      b.angularVelocity.set(
        (Math.random() - 0.5) * 4.5,
        (Math.random() - 0.5) * 4.5,
        (Math.random() - 0.5) * 4.5
      );
      affected++;
    }
    return affected;
  }

  public raycastSurfaces(
    origin: THREE.Vector3,
    direction: THREE.Vector3,
    maxDistance = 48
  ): { surface: RoomSurface; point: THREE.Vector3; normal: THREE.Vector3; distance: number } | null {
    if (!this.worldGroup.visible || this.meshCache.length === 0) return null;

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
      const score = _camDir.dot(_v2) * 2.4 - dist * 0.04;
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

  /**
   * Steps real-time physics for sliced cliff tiers, flying temple roofs,
   * tumbling boulders, and Black Hole 360° singularity suction!
   */
  public update(
    dt: number,
    elapsedTime: number,
    blackHolePos: THREE.Vector3 | null,
    blackHolePull = 0
  ): void {
    if (!this.worldGroup.visible) return;
    this.skyMat.uniforms.uTime.value = elapsedTime;

    for (let i = 0; i < this.blocks.length; i++) {
      const b = this.blocks[i];

      if (blackHolePos && blackHolePull > 0) {
        b.isDynamic = true;
      }
      if (!b.isDynamic) continue;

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
        b.velocity.y -= 10.2 * dt;
      }

      b.mesh.position.addScaledVector(b.velocity, dt);
      b.mesh.rotation.x += b.angularVelocity.x * dt;
      b.mesh.rotation.y += b.angularVelocity.y * dt;
      b.mesh.rotation.z += b.angularVelocity.z * dt;

      if (!blackHolePos) {
        const floorStop = b.halfHeight * 0.72;
        if (b.mesh.position.y < floorStop) {
          b.mesh.position.y = floorStop;
          b.velocity.y = Math.abs(b.velocity.y) * 0.28;
          b.velocity.x *= 0.72;
          b.velocity.z *= 0.72;
          b.angularVelocity.multiplyScalar(0.68);
          if (Math.abs(b.velocity.y) < 0.25 && b.velocity.lengthSq() < 0.08) {
            b.velocity.set(0, 0, 0);
            b.angularVelocity.set(0, 0, 0);
          }
        }
      }
    }
  }
}
