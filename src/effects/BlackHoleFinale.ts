import * as THREE from 'three';
import type { SoundEngine } from '../audio/SoundEngine';
import type { RoomUnderstanding } from '../xr/RoomUnderstanding';
import type { SpatialAnchorManager } from '../xr/SpatialAnchorManager';

export type BlackHoleStage = 'idle' | 'scanning' | 'collapsing' | 'finale';

export interface BlackHoleCallbacks {
  onStageChange: (stage: BlackHoleStage, message: string) => void;
  onPanoramaCaptured?: (dataUrl: string | null) => void;
}

/**
 * Custom GLSL shader for the relativistic Black Hole Accretion Disk &
 * gravitational photon ring.
 */
function createAccretionDiskMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 },
      uIntensity: { value: 1.0 }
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
      uniform float uIntensity;
      varying vec2 vUv;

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
        float r = length(p);
        if (r < 0.28 || r > 1.0) discard;

        float angle = atan(p.y, p.x);
        float spiral = angle + 4.8 / max(0.32, r) - uTime * 3.4;
        float filaments = noise(vec2(spiral * 2.6, r * 14.0 - uTime * 2.0));
        float filaments2 = noise(vec2(spiral * 5.4, r * 24.0 - uTime * 3.5));

        float band = smoothstep(0.28, 0.40, r) * (1.0 - smoothstep(0.62, 1.0, r));
        float photonRing = smoothstep(0.36, 0.30, r) * smoothstep(0.27, 0.30, r);

        vec3 outerAmber = vec3(0.85, 0.32, 0.06);
        vec3 midGold = vec3(1.0, 0.72, 0.30);
        vec3 innerWhite = vec3(0.95, 0.98, 1.0);
        vec3 coolTeal = vec3(0.32, 0.85, 0.98);

        vec3 col = mix(outerAmber, midGold, smoothstep(0.95, 0.42, r));
        col = mix(col, coolTeal, smoothstep(0.65, 0.95, filaments2) * 0.25);
        col = mix(col, innerWhite, photonRing * 1.4);

        float alpha = (band * (0.45 + 0.65 * filaments) + photonRing * 1.1) * uIntensity;
        gl_FragColor = vec4(col * (0.9 + filaments * 0.8), clamp(alpha, 0.0, 1.0));
      }
    `
  });
}

/**
 * Custom GLSL shader for the 360° Room Collapse Sphere:
 * Wraps the captured 360° cubemap snapshot of your destroyed room (plus optional
 * live camera frame blend) around you, then warps, swirls, and SINKS the entire
 * 360° room into the black hole singularity!
 */
function createRoomSinkSphereMaterial(
  cubeTexture: THREE.CubeTexture,
  cameraTexture: THREE.Texture | null
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.BackSide,
    uniforms: {
      uRoomCube: { value: cubeTexture },
      uCamTex: { value: cameraTexture },
      uHasCam: { value: cameraTexture ? 1.0 : 0.0 },
      uSink: { value: 0.0 },
      uTime: { value: 0.0 },
      uHoleDir: { value: new THREE.Vector3(0, 0, -1) }
    },
    vertexShader: /* glsl */ `
      varying vec3 vLocalDir;
      void main() {
        vLocalDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform samplerCube uRoomCube;
      uniform sampler2D uCamTex;
      uniform float uHasCam;
      uniform float uSink;
      uniform float uTime;
      uniform vec3 uHoleDir;

      varying vec3 vLocalDir;

      void main() {
        vec3 dir = normalize(vLocalDir);

        // Compute angular alignment toward the black hole sink point
        vec3 target = normalize(uHoleDir);
        float towardHole = dot(dir, target); // +1 directly at black hole, -1 opposite wall

        // Swirl & sink the 360° room coordinates into a gravitational drain vortex
        float pull = uSink * uSink * 5.2;
        float twistAngle = pull * (1.25 - towardHole * 0.55);

        // Build orthonormal frame around target direction for vortex rotation
        vec3 upRef = abs(target.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
        vec3 rightAxis = normalize(cross(upRef, target));
        vec3 upAxis = cross(target, rightAxis);

        float rx = dot(dir, rightAxis);
        float ry = dot(dir, upAxis);
        float rz = dot(dir, target);

        float cs = cos(twistAngle);
        float sn = sin(twistAngle);
        vec2 twisted = vec2(rx * cs - ry * sn, rx * sn + ry * cs);

        // Pull radial coordinates inward toward the black hole & sink vertically
        float pinch = mix(1.0, 0.25, uSink * 0.72);
        vec3 sampleDir = normalize(
          rightAxis * (twisted.x * pinch) +
          upAxis * (twisted.y * pinch + uSink * 0.55) +
          target * (rz + uSink * 0.65)
        );

        vec3 roomCol = textureCube(uRoomCube, sampleDir).rgb;

        // If user granted live camera capture, blend equirectangular camera paint
        if (uHasCam > 0.5) {
          float u = atan(sampleDir.z, sampleDir.x) / 6.2831853 + 0.5;
          float v = asin(clamp(sampleDir.y, -1.0, 1.0)) / 3.1415926 + 0.5;
          vec4 camSample = texture2D(uCamTex, vec2(u, v));
          roomCol = mix(roomCol, camSample.rgb, camSample.a * 0.65);
        }

        // Expanding dissolution tear front sweeping from behind the user into the black hole
        float tearMetric = (1.0 - towardHole) * 0.5; // 0 at black hole, 1 behind user
        float dissolveThreshold = 1.15 - uSink * 1.45;
        float dissolveEdge = smoothstep(dissolveThreshold - 0.12, dissolveThreshold + 0.02, tearMetric);

        // Luminous horizon-melt edge as the 360° room image sinks into cosmic space
        float rimGlow = smoothstep(0.0, 0.45, dissolveEdge) * (1.0 - smoothstep(0.55, 1.0, dissolveEdge));
        vec3 tearColor = mix(vec3(0.32, 0.88, 1.0), vec3(1.0, 0.64, 0.22), 0.5 + 0.5 * sin(uTime * 5.0 + tearMetric * 12.0));

        vec3 finalCol = roomCol * (1.0 - uSink * 0.25) + tearColor * rimGlow * 2.2;
        float alpha = (1.0 - dissolveEdge) * (1.0 - smoothstep(0.86, 1.0, uSink));

        if (alpha < 0.01) discard;
        gl_FragColor = vec4(finalCol, alpha);
      }
    `
  });
}

/**
 * Custom GLSL shader for the 360° Deep-Space Cosmic Finale World where the user
 * floats weightlessly after their room sinks into the black hole!
 * Palette: deep obsidian cosmos, glacier-teal nebula clouds, warm solar-gold dust
 * bands, and horizon aurora arcs.
 */
function createCosmicSkyboxMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    transparent: true,
    uniforms: {
      uTime: { value: 0 },
      uOpacity: { value: 0 }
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
      uniform float uOpacity;
      varying vec3 vDir;

      float hash3(vec3 p) {
        p = fract(p * 0.3183099 + 0.1);
        p *= 17.0;
        return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
      }

      float noise3(vec3 x) {
        vec3 i = floor(x);
        vec3 f = fract(x);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(
            mix(hash3(i + vec3(0,0,0)), hash3(i + vec3(1,0,0)), f.x),
            mix(hash3(i + vec3(0,1,0)), hash3(i + vec3(1,1,0)), f.x),
            f.y
          ),
          mix(
            mix(hash3(i + vec3(0,0,1)), hash3(i + vec3(1,0,1)), f.x),
            mix(hash3(i + vec3(0,1,1)), hash3(i + vec3(1,1,1)), f.x),
            f.y
          ),
          f.z
        );
      }

      float fbm(vec3 p) {
        float v = 0.0;
        float a = 0.5;
        for (int i = 0; i < 4; i++) {
          v += a * noise3(p);
          p = p * 2.08 + vec3(1.7, -1.2, 0.9);
          a *= 0.5;
        }
        return v;
      }

      void main() {
        vec3 d = normalize(vDir);
        float t = uTime * 0.035;

        // Tilted galactic Milky Way plane across the 360° celestial dome
        float galacticBand = exp(-pow(d.y * 0.85 + d.x * 0.42, 2.0) * 5.8);

        float n1 = fbm(d * 2.6 + vec3(t, -t * 0.6, t * 0.4));
        float n2 = fbm(d * 5.2 - vec3(t * 0.8, t * 0.5, -t * 0.7));

        vec3 deepVoid = vec3(0.012, 0.022, 0.042);
        vec3 oceanNebula = vec3(0.05, 0.28, 0.38);
        vec3 glacialCyan = vec3(0.24, 0.68, 0.76);
        vec3 solarAmber = vec3(0.76, 0.42, 0.16);

        vec3 col = deepVoid;
        col += oceanNebula * smoothstep(0.32, 0.82, n1) * (0.45 + galacticBand * 0.95);
        col += glacialCyan * smoothstep(0.55, 0.92, n2) * galacticBand * 0.55;
        col += solarAmber * smoothstep(0.58, 0.88, n1 * n2 * 1.9) * (0.35 + galacticBand * 0.85);

        // Subtle sweeping aurora arc overhead
        float aurora = exp(-pow(d.y - 0.35 - 0.12 * sin(atan(d.z, d.x) * 3.0 + uTime * 0.25), 2.0) * 24.0);
        col += vec3(0.18, 0.78, 0.72) * aurora * (0.28 + 0.22 * n2);

        // Fine procedural crisp starfield baked into skybox
        vec3 starCell = floor(d * 180.0);
        float sVal = hash3(starCell);
        if (sVal > 0.992) {
          float twinkle = 0.65 + 0.35 * sin(uTime * 2.8 + sVal * 200.0);
          col += mix(vec3(0.85, 0.94, 1.0), vec3(1.0, 0.88, 0.72), fract(sVal * 71.0)) * twinkle * 1.3;
        }

        gl_FragColor = vec4(col, uOpacity);
      }
    `
  });
}

/**
 * Orchestrates the 4-stage Black Hole Grand Finale:
 * 1. Singularity Ignition & Relativistic Accretion Disk
 * 2. 360° Spherical LiDAR Room Scan + Live 360° Room Panorama Snapshot
 *    (Three.js CubeCamera + optional live `getUserMedia` camera projection)
 * 3. Gravitational Vortex Collapse: pulls all debris & portals inward while
 *    swirling and sinking the captured 360° room sphere into the black hole
 * 4. Floating 360° Cosmic Space Finale: surrounds you completely in a 360°
 *    nebula dome, multi-depth starfield, and weightless floating room echoes!
 */
export class BlackHoleFinale {
  public readonly finaleGroup = new THREE.Group();
  public stage: BlackHoleStage = 'idle';

  private holeGroup = new THREE.Group();
  private holePos = new THREE.Vector3(0, 1.45, -1.65);
  private eventHorizon: THREE.Mesh;
  private accretionDisk: THREE.Mesh;
  private accretionMat: THREE.ShaderMaterial;
  private lensingHalo: THREE.Mesh;

  // Pre-conjure preview orb while holding two palms together
  private chargeOrb: THREE.Mesh;

  // Expanding 360° LiDAR scan shell
  private scanShell: THREE.Mesh;
  private scanShellMat: THREE.ShaderMaterial;

  // 360° Room capture CubeCamera + optional live camera canvas
  private cubeRenderTarget: THREE.WebGLCubeRenderTarget;
  private cubeCamera: THREE.CubeCamera;
  private roomSinkSphere: THREE.Mesh;
  private roomSinkMat: THREE.ShaderMaterial;

  // Optional live camera equirectangular painter (for Quest 3 camera-enabled sessions)
  private camCanvas: HTMLCanvasElement;
  private camCtx: CanvasRenderingContext2D;
  private camTexture: THREE.CanvasTexture;
  private liveVideo: HTMLVideoElement | null = null;
  private liveStream: MediaStream | null = null;
  private hasLiveCameraFrames = false;

  // 360° Deep Cosmic Space Finale Dome & zero-G elements
  private cosmicGroup = new THREE.Group();
  private cosmicSky: THREE.Mesh;
  private cosmicSkyMat: THREE.ShaderMaterial;
  private starField: THREE.Points;
  private floatingMonoliths: Array<{
    mesh: THREE.Mesh;
    orbitRadius: number;
    orbitAngle: number;
    orbitSpeed: number;
    baseY: number;
    bobPhase: number;
    spin: THREE.Vector3;
  }> = [];

  private stageTimer = 0;
  private cubeCaptured = false;
  private callbacks: BlackHoleCallbacks | null = null;

  constructor(
    private readonly scene: THREE.Scene,
    private readonly room: RoomUnderstanding,
    private readonly anchors: SpatialAnchorManager,
    private readonly sound: SoundEngine
  ) {
    this.finaleGroup.name = 'DestroyXR_BlackHoleFinale';
    scene.add(this.finaleGroup);

    // 1. Pre-conjure gravitational seed orb
    this.chargeOrb = new THREE.Mesh(
      new THREE.SphereGeometry(0.11, 20, 20),
      new THREE.MeshBasicMaterial({
        color: 0x050508,
        transparent: true,
        opacity: 0.9
      })
    );
    const chargeRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.14, 0.008, 10, 36),
      new THREE.MeshBasicMaterial({
        color: 0xffa447,
        transparent: true,
        opacity: 0.85,
        blending: THREE.AdditiveBlending
      })
    );
    this.chargeOrb.add(chargeRing);
    this.chargeOrb.visible = false;
    this.finaleGroup.add(this.chargeOrb);

    // 2. Singularity Core + Accretion Disk + Lensing Halo
    this.holeGroup.visible = false;
    this.eventHorizon = new THREE.Mesh(
      new THREE.SphereGeometry(0.28, 32, 24),
      new THREE.MeshBasicMaterial({ color: 0x000000 })
    );
    this.accretionMat = createAccretionDiskMaterial();
    this.accretionDisk = new THREE.Mesh(new THREE.PlaneGeometry(2.1, 2.1), this.accretionMat);
    this.accretionDisk.rotation.x = Math.PI * 0.41;

    this.lensingHalo = new THREE.Mesh(
      new THREE.RingGeometry(0.29, 0.44, 48),
      new THREE.MeshBasicMaterial({
        color: 0xffd79e,
        transparent: true,
        opacity: 0.72,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        depthWrite: false
      })
    );
    this.holeGroup.add(this.eventHorizon, this.accretionDisk, this.lensingHalo);
    this.finaleGroup.add(this.holeGroup);

    // 3. Expanding 360° Room LiDAR Scan Wave Sphere
    this.scanShellMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: {
        uTime: { value: 0 },
        uProgress: { value: 0 }
      },
      vertexShader: /* glsl */ `
        varying vec3 vPos;
        void main() {
          vPos = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform float uProgress;
        varying vec3 vPos;

        void main() {
          // Latitude & longitude 360° scan bands
          float lat = asin(clamp(vPos.y, -1.0, 1.0));
          float lon = atan(vPos.z, vPos.x);
          float bandLat = smoothstep(0.92, 0.99, abs(sin(lat * 18.0 - uTime * 7.0)));
          float bandLon = smoothstep(0.95, 0.995, abs(sin(lon * 18.0 + uTime * 3.0)));
          float scanRing = smoothstep(0.06, 0.0, abs(vPos.y - cos(uProgress * 3.14159)));

          vec3 col = mix(vec3(0.32, 0.92, 1.0), vec3(1.0, 0.72, 0.30), scanRing);
          float alpha = (bandLat * 0.35 + bandLon * 0.28 + scanRing * 0.85) * (1.0 - smoothstep(0.85, 1.0, uProgress));
          gl_FragColor = vec4(col, alpha);
        }
      `
    });
    this.scanShell = new THREE.Mesh(new THREE.SphereGeometry(1, 36, 24), this.scanShellMat);
    this.scanShell.visible = false;
    this.finaleGroup.add(this.scanShell);

    // 4. Fast zero-hitch 360° Room Capture RenderTarget + Optional Live Camera Canvas
    this.cubeRenderTarget = new THREE.WebGLCubeRenderTarget(256, {
      generateMipmaps: false,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter
    });
    this.cubeCamera = new THREE.CubeCamera(0.12, 40, this.cubeRenderTarget);
    this.finaleGroup.add(this.cubeCamera);

    this.camCanvas = document.createElement('canvas');
    this.camCanvas.width = 1024;
    this.camCanvas.height = 512;
    this.camCtx = this.camCanvas.getContext('2d')!;
    this.camCtx.clearRect(0, 0, 1024, 512);
    this.camTexture = new THREE.CanvasTexture(this.camCanvas);
    this.camTexture.colorSpace = THREE.SRGBColorSpace;

    this.roomSinkMat = createRoomSinkSphereMaterial(
      this.cubeRenderTarget.texture,
      this.camTexture
    );
    this.roomSinkSphere = new THREE.Mesh(
      new THREE.SphereGeometry(8.5, 48, 32),
      this.roomSinkMat
    );
    this.roomSinkSphere.visible = false;
    this.roomSinkSphere.renderOrder = 2;
    this.finaleGroup.add(this.roomSinkSphere);

    // 5. 360° Cosmic Space Finale World
    this.cosmicGroup.visible = false;
    this.cosmicSkyMat = createCosmicSkyboxMaterial();
    this.cosmicSky = new THREE.Mesh(new THREE.SphereGeometry(42, 48, 32), this.cosmicSkyMat);
    this.cosmicSky.renderOrder = -2;
    this.cosmicGroup.add(this.cosmicSky);

    this.starField = this.buildParallaxStarfield();
    this.cosmicGroup.add(this.starField);
    this.buildFloatingRoomEchoes();
    this.finaleGroup.add(this.cosmicGroup);
  }

  private buildParallaxStarfield(): THREE.Points {
    const count = 1800;
    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    const cWarm = new THREE.Color(0xffdca8);
    const cCool = new THREE.Color(0xa6e8ff);
    const cWhite = new THREE.Color(0xf6f9ff);

    for (let i = 0; i < count; i++) {
      const u = Math.random();
      const v = Math.random();
      const theta = u * Math.PI * 2;
      const phi = Math.acos(2 * v - 1);
      const radius = 5.5 + Math.random() * 26;

      positions[i * 3] = radius * Math.sin(phi) * Math.cos(theta);
      positions[i * 3 + 1] = radius * Math.cos(phi);
      positions[i * 3 + 2] = radius * Math.sin(phi) * Math.sin(theta);

      const palette = i % 5 === 0 ? cWarm : i % 3 === 0 ? cCool : cWhite;
      colors[i * 3] = palette.r;
      colors[i * 3 + 1] = palette.g;
      colors[i * 3 + 2] = palette.b;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));

    return new THREE.Points(
      geo,
      new THREE.PointsMaterial({
        size: 0.095,
        vertexColors: true,
        transparent: true,
        opacity: 0.92,
        blending: THREE.AdditiveBlending,
        depthWrite: false
      })
    );
  }

  /**
   * Weightless glowing architectural shards & monolithic echoes of your
   * room drifting serenely in 360° zero-gravity around you during the finale.
   */
  private buildFloatingRoomEchoes(): void {
    const slabGeo = new THREE.BoxGeometry(0.45, 0.24, 0.08);
    const crystalGeo = new THREE.OctahedronGeometry(0.16, 0);

    for (let i = 0; i < 24; i++) {
      const isShard = i % 3 === 0;
      const mat = new THREE.MeshStandardMaterial({
        color: isShard ? 0x8ae8ff : 0x2a313d,
        emissive: isShard ? 0x1e6c82 : 0x422612,
        emissiveIntensity: isShard ? 0.85 : 0.45,
        roughness: isShard ? 0.15 : 0.72,
        metalness: isShard ? 0.5 : 0.2,
        transparent: isShard,
        opacity: isShard ? 0.75 : 1.0
      });

      const mesh = new THREE.Mesh(isShard ? crystalGeo : slabGeo, mat);
      const scale = 0.6 + Math.random() * 1.4;
      mesh.scale.set(scale, scale * (0.7 + Math.random() * 0.7), scale);

      const orbitRadius = 2.6 + Math.random() * 6.5;
      const orbitAngle = (i / 24) * Math.PI * 2 + Math.random() * 0.3;
      const baseY = 0.2 + (Math.random() - 0.35) * 4.2;

      mesh.position.set(
        Math.cos(orbitAngle) * orbitRadius,
        baseY,
        Math.sin(orbitAngle) * orbitRadius
      );
      this.cosmicGroup.add(mesh);

      this.floatingMonoliths.push({
        mesh,
        orbitRadius,
        orbitAngle,
        orbitSpeed: (0.045 + Math.random() * 0.075) * (i % 2 === 0 ? 1 : -1),
        baseY,
        bobPhase: Math.random() * Math.PI * 2,
        spin: new THREE.Vector3(
          (Math.random() - 0.5) * 0.4,
          (Math.random() - 0.5) * 0.5,
          (Math.random() - 0.5) * 0.35
        )
      });
    }
  }

  /**
   * Optional: enables live camera stream capture via `navigator.mediaDevices.getUserMedia`
   * (supported on Quest 3 Horizon OS Camera Access & laptops) so real-room pixels
   * paint directly onto the 360° equirectangular capture canvas during the Black Hole scan.
   */
  public async enableLiveCameraScan(): Promise<boolean> {
    if (this.liveStream) return true;
    if (!navigator.mediaDevices?.getUserMedia) return false;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false
      });
      const video = document.createElement('video');
      video.srcObject = stream;
      video.muted = true;
      video.playsInline = true;
      await video.play();
      this.liveStream = stream;
      this.liveVideo = video;
      return true;
    } catch {
      return false;
    }
  }

  public disableLiveCameraScan(): void {
    if (this.liveStream) {
      this.liveStream.getTracks().forEach((t) => t.stop());
      this.liveStream = null;
    }
    this.liveVideo = null;
    this.hasLiveCameraFrames = false;
  }

  public updateChargePreview(progress: number, center: THREE.Vector3): void {
    if (this.stage !== 'idle') {
      this.chargeOrb.visible = false;
      return;
    }
    this.chargeOrb.visible = progress > 0.05;
    if (!this.chargeOrb.visible) return;
    this.chargeOrb.position.copy(center);
    const s = 0.25 + progress * 1.15;
    this.chargeOrb.scale.setScalar(s);
    this.chargeOrb.rotation.y += 0.08;
    this.chargeOrb.rotation.x += 0.05;
  }

  public getSingularityPosition(): THREE.Vector3 | null {
    if (this.stage === 'scanning' || this.stage === 'collapsing') {
      return this.holePos;
    }
    return null;
  }

  public getGravityPullStrength(): number {
    if (this.stage === 'scanning') return 2.2;
    if (this.stage === 'collapsing') return 9.5;
    return 0;
  }

  /**
   * Triggers the Black Hole Singularity sequence right in front of the user!
   */
  public trigger(position: THREE.Vector3, callbacks: BlackHoleCallbacks): void {
    if (this.stage !== 'idle') return;

    this.callbacks = callbacks;
    this.stage = 'scanning';
    this.stageTimer = 0;
    this.cubeCaptured = false;
    this.hasLiveCameraFrames = false;
    this.camCtx.clearRect(0, 0, this.camCanvas.width, this.camCanvas.height);
    this.camTexture.needsUpdate = true;

    this.chargeOrb.visible = false;
    this.holePos.copy(position);
    this.holeGroup.position.copy(position);
    this.holeGroup.scale.setScalar(0.05);
    this.holeGroup.visible = true;
    this.anchors.anchorObject(this.holeGroup, 'black-hole', false);

    this.scanShell.position.copy(position);
    this.scanShell.scale.setScalar(0.2);
    this.scanShell.visible = true;

    this.roomSinkSphere.visible = false;
    this.roomSinkMat.uniforms.uSink.value = 0;
    this.roomSinkMat.uniforms.uHasCam.value = 0;

    this.cosmicGroup.visible = false;
    this.cosmicSkyMat.uniforms.uOpacity.value = 0;

    this.sound.playScanPulse();
    this.sound.playBlackHoleIgnition(position);
    this.room.triggerScanPulse(3.4);

    callbacks.onStageChange(
      'scanning',
      'Singularity open — 360° scanning your room into a panoramic spatial shell...'
    );
  }

  /**
   * Steps all 4 phases of the Black Hole Finale on every frame.
   */
  public update(
    dt: number,
    elapsedTime: number,
    renderer: THREE.WebGLRenderer,
    camera: THREE.Camera
  ): void {
    if (this.stage === 'idle') return;

    this.stageTimer += dt;
    this.accretionMat.uniforms.uTime.value = elapsedTime;
    this.accretionDisk.rotation.z -= dt * 1.4;

    const headPos = new THREE.Vector3();
    camera.getWorldPosition(headPos);
    this.lensingHalo.lookAt(headPos);

    // --- STAGE 1: 360° ROOM SCAN & PANORAMA CAPTURE (3.6 seconds) ---
    if (this.stage === 'scanning') {
      const scanDuration = 3.6;
      const t = Math.min(1, this.stageTimer / scanDuration);
      const ease = 1 - Math.pow(1 - t, 3);

      this.holeGroup.scale.setScalar(0.15 + ease * 0.95);
      this.scanShell.scale.setScalar(0.4 + ease * 7.8);
      this.scanShellMat.uniforms.uTime.value = elapsedTime;
      this.scanShellMat.uniforms.uProgress.value = t;

      // Paint live camera video into equirectangular canvas while scanning if available
      if (this.liveVideo && this.liveVideo.readyState >= 2) {
        this.paintLiveCameraToEquirectangular(camera);
      }

      // At 85% of scan sweep, capture the complete 360° room CubeMap snapshot!
      if (!this.cubeCaptured && t >= 0.82) {
        this.capture360RoomSnapshot(renderer, headPos);
        this.cubeCaptured = true;
      }

      if (t >= 1) {
        this.stage = 'collapsing';
        this.stageTimer = 0;
        this.scanShell.visible = false;

        // Position 360° captured room shell & cosmic dome centered on the viewer
        this.roomSinkSphere.position.copy(headPos);
        this.roomSinkSphere.visible = true;
        const holeDir = this.holePos.clone().sub(headPos).normalize();
        this.roomSinkMat.uniforms.uHoleDir.value.copy(holeDir);
        this.roomSinkMat.uniforms.uHasCam.value = this.hasLiveCameraFrames ? 1.0 : 0.0;

        this.cosmicGroup.position.copy(headPos);
        this.cosmicGroup.visible = true;

        // Hide physical/sandbox room surfaces so the 360° room sphere takes over and sinks!
        this.room.roomGroup.visible = false;

        this.callbacks?.onStageChange(
          'collapsing',
          '360° Room captured — sinking your room into the singularity...'
        );
      }
      return;
    }

    // --- STAGE 2: 360° ROOM VORTEX SINK & GRAVITATIONAL COLLAPSE (5.2 seconds) ---
    if (this.stage === 'collapsing') {
      const collapseDuration = 5.2;
      const t = Math.min(1, this.stageTimer / collapseDuration);

      this.roomSinkSphere.position.copy(headPos);
      this.roomSinkMat.uniforms.uTime.value = elapsedTime;
      this.roomSinkMat.uniforms.uSink.value = t;

      // Cosmic 360° space fades into full brilliance behind the sinking room shell
      this.cosmicGroup.position.copy(headPos);
      this.cosmicSkyMat.uniforms.uTime.value = elapsedTime;
      this.cosmicSkyMat.uniforms.uOpacity.value = Math.min(1, t * 1.35);

      // Black hole swells dramatically then contracts into a distant cosmic remnant
      const holeScale = t < 0.72 ? 1.1 + t * 0.9 : 1.75 * (1 - (t - 0.72) / 0.28);
      this.holeGroup.scale.setScalar(Math.max(0.08, holeScale));
      this.accretionMat.uniforms.uIntensity.value = Math.max(0.25, 1.3 - t * 0.7);

      this.updateFloatingSpaceElements(dt, elapsedTime);

      if (t >= 1) {
        this.stage = 'finale';
        this.stageTimer = 0;
        this.roomSinkSphere.visible = false;
        // Shrink the black hole into a serene distant cosmic singularity far ahead
        this.holeGroup.position.copy(headPos).add(new THREE.Vector3(0, 1.8, -11.5));
        this.holeGroup.scale.setScalar(1.35);
        this.accretionMat.uniforms.uIntensity.value = 0.88;
        this.cosmicSkyMat.uniforms.uOpacity.value = 1.0;

        this.sound.startCosmicAmbience();
        this.callbacks?.onStageChange(
          'finale',
          'Your room has dissolved — you are floating inside a 360° cosmic world.'
        );
      }
      return;
    }

    // --- STAGE 3: SERENE 360° FLOATING COSMIC SPACE FINALE ---
    if (this.stage === 'finale') {
      this.cosmicSkyMat.uniforms.uTime.value = elapsedTime;
      this.cosmicSkyMat.uniforms.uOpacity.value = 1.0;

      // Gentle zero-G harmonic floating sensation around viewer
      const floatY = Math.sin(elapsedTime * 0.42) * 0.14;
      this.cosmicGroup.position.set(headPos.x, headPos.y + floatY, headPos.z);
      this.cosmicSky.rotation.y += dt * 0.012;
      this.starField.rotation.y += dt * 0.016;

      this.updateFloatingSpaceElements(dt, elapsedTime);
    }
  }

  private updateFloatingSpaceElements(dt: number, elapsedTime: number): void {
    for (const item of this.floatingMonoliths) {
      item.orbitAngle += item.orbitSpeed * dt;
      item.mesh.position.set(
        Math.cos(item.orbitAngle) * item.orbitRadius,
        item.baseY + Math.sin(elapsedTime * 0.65 + item.bobPhase) * 0.28,
        Math.sin(item.orbitAngle) * item.orbitRadius
      );
      item.mesh.rotation.x += item.spin.x * dt;
      item.mesh.rotation.y += item.spin.y * dt;
      item.mesh.rotation.z += item.spin.z * dt;
    }
  }

  private paintLiveCameraToEquirectangular(camera: THREE.Camera): void {
    if (!this.liveVideo) return;
    const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion).normalize();
    const lon = Math.atan2(forward.z, forward.x); // -PI..PI
    const lat = Math.asin(Math.max(-1, Math.min(1, forward.y))); // -PI/2..PI/2

    const cx = (lon / (Math.PI * 2) + 0.5) * this.camCanvas.width;
    const cy = (0.5 - lat / Math.PI) * this.camCanvas.height;
    const patchW = 360;
    const patchH = 220;

    this.camCtx.save();
    this.camCtx.globalAlpha = 0.42;
    this.camCtx.drawImage(this.liveVideo, cx - patchW / 2, cy - patchH / 2, patchW, patchH);
    // Wrap horizontal seam smoothly
    if (cx - patchW / 2 < 0) {
      this.camCtx.drawImage(this.liveVideo, cx - patchW / 2 + this.camCanvas.width, cy - patchH / 2, patchW, patchH);
    } else if (cx + patchW / 2 > this.camCanvas.width) {
      this.camCtx.drawImage(this.liveVideo, cx - patchW / 2 - this.camCanvas.width, cy - patchH / 2, patchW, patchH);
    }
    this.camCtx.restore();
    this.camTexture.needsUpdate = true;
    this.hasLiveCameraFrames = true;
  }

  /**
   * Captures a true 360° snapshot of the entire room (including every cracked
   * window, wall breach, ceiling collapse, portal, and flying rubble) via
   * CubeCamera right before sinking the room into the black hole.
   */
  private capture360RoomSnapshot(renderer: THREE.WebGLRenderer, headPos: THREE.Vector3): void {
    const prevXrEnabled = renderer.xr.enabled;
    const prevScanVis = this.scanShell.visible;
    const prevHoleVis = this.holeGroup.visible;

    try {
      // Temporarily disable XR stereo camera override so CubeCamera renders all 6 faces cleanly
      renderer.xr.enabled = false;
      this.scanShell.visible = false;
      this.holeGroup.visible = false;

      this.cubeCamera.position.copy(headPos);
      this.cubeCamera.update(renderer, this.scene);

      // Export a compact 360° preview thumbnail if live camera painted frames
      if (this.hasLiveCameraFrames) {
        this.callbacks?.onPanoramaCaptured?.(this.camCanvas.toDataURL('image/jpeg', 0.72));
      } else {
        this.callbacks?.onPanoramaCaptured?.(null);
      }
    } catch {
      // Safe fallback if driver rejects offscreen cubemap update mid-XR
    } finally {
      this.scanShell.visible = prevScanVis;
      this.holeGroup.visible = prevHoleVis;
      renderer.xr.enabled = prevXrEnabled;
    }
  }

  /**
   * Exits the 360° Cosmic Finale and restores the user's room cleanly.
   */
  public reset(restoreRoomGroup = true): void {
    this.stage = 'idle';
    this.stageTimer = 0;
    this.cubeCaptured = false;
    this.chargeOrb.visible = false;
    this.holeGroup.visible = false;
    this.scanShell.visible = false;
    this.roomSinkSphere.visible = false;
    this.cosmicGroup.visible = false;
    this.cosmicSkyMat.uniforms.uOpacity.value = 0;
    if (restoreRoomGroup) {
      this.room.roomGroup.visible = true;
    }
    this.anchors.removeAnchorForObject(this.holeGroup);
    this.sound.stopCosmicAmbience();
  }
}
