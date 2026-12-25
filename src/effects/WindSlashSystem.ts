import * as THREE from 'three';
import type { SoundEngine } from '../audio/SoundEngine';
import type { RoomUnderstanding } from '../xr/RoomUnderstanding';
import type { DestructionSystem } from './DestructionSystem';
import type { RoomSurface } from '../types/xr';

const MAX_AIR_STREAKS = 84;

const _mat4 = new THREE.Matrix4();
const _quat = new THREE.Quaternion();
const _scale = new THREE.Vector3();
const _zeroPos = new THREE.Vector3(0, -100, 0);
const _zeroScale = new THREE.Vector3(0, 0, 0);
const _sampleOrigin = new THREE.Vector3();
const _upVec = new THREE.Vector3(0, 1, 0);
const _tmpPos = new THREE.Vector3();
const _tmpDir = new THREE.Vector3();

interface ActiveStraightSlash {
  group: THREE.Group;
  bladeMat: THREE.ShaderMaterial;
  velocity: THREE.Vector3;
  direction: THREE.Vector3;
  bladeAxis: THREE.Vector3;
  cutPlaneNormal: THREE.Vector3;
  age: number;
  maxAge: number;
  width: number;
  power: number;
  skyFractured: boolean;
  hitSurfaceIds: Set<string>;
}

interface StreakSlot {
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  dir: THREE.Vector3;
  age: number;
  maxAge: number;
  scale: number;
}

/**
 * Custom GLSL Razor-Straight Anime Dismantle Wind Blade Shader:
 * Blinding white-hot straight cutting edge with crimson-cyan anime slipstream wake.
 */
function createStraightRazorBladeMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 },
      uFade: { value: 1.0 }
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
      uniform float uFade;
      varying vec2 vUv;

      void main() {
        float x = vUv.x * 2.0 - 1.0;
        float y = vUv.y;

        float tipTaper = pow(max(0.0, 1.0 - abs(x)), 0.52);
        float leadingY = 0.90;
        float wakeLength = 0.78 * tipTaper;

        if (y > leadingY + 0.06 || y < leadingY - wakeLength) discard;

        float distFromEdge = abs(y - leadingY);
        float razorCore = exp(-distFromEdge * 44.0) * smoothstep(1.0, 0.06, abs(x));

        float wakeT = clamp((leadingY - y) / max(0.001, wakeLength), 0.0, 1.0);
        float flowLines = 0.68 + 0.32 * sin(x * 38.0 + uTime * 26.0) * cos(y * 20.0 - uTime * 42.0);
        float wakeSheet = smoothstep(leadingY + 0.02, leadingY - 0.02, y) * pow(1.0 - wakeT, 2.0) * tipTaper;

        vec3 galeCyan = vec3(0.32, 0.94, 1.0);
        vec3 crimsonArc = vec3(1.0, 0.24, 0.48);
        vec3 razorWhite = vec3(1.0, 0.99, 1.0);

        vec3 wakeTint = mix(galeCyan, crimsonArc, smoothstep(0.35, 0.92, wakeT) * 0.42);
        vec3 col = mix(wakeTint * flowLines, razorWhite * 1.75, clamp(razorCore * 1.45, 0.0, 1.0));
        float alpha = (razorCore * 1.3 + wakeSheet * 0.68 * flowLines) * uFade;

        if (alpha < 0.01) discard;
        gl_FragColor = vec4(col, clamp(alpha, 0.0, 1.0));
      }
    `
  });
}

/**
 * Custom GLSL Stylized Anime Wind-Power-Up Ribbon Shader (ZERO cubes, ZERO rings!):
 * Renders sweeping cel-shaded wind-shear streams converging into a blinding
 * razor-thin focal cut thread stretched smoothly between your two hands in VR!
 */
function createStylizedWindChargeMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 },
      uCharge: { value: 0.4 }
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
      uniform float uCharge;
      varying vec2 vUv;

      void main() {
        // x along tension span [-1..1], y across ribbon [-1..1]
        float x = vUv.x * 2.0 - 1.0;
        float y = vUv.y * 2.0 - 1.0;

        // Smooth feathering to needle points at both hands (never a boxy quad!)
        float endTaper = pow(max(0.0, 1.0 - x * x), 0.72);
        if (endTaper < 0.02) discard;

        // Flowing anime gale filaments spiraling along the straight blade tension line
        float wave1 = sin(x * 7.5 - uTime * (10.0 + uCharge * 12.0)) * 0.28 * endTaper;
        float wave2 = cos(x * 11.0 + uTime * (13.0 + uCharge * 10.0)) * 0.22 * endTaper;
        float filament1 = exp(-abs(y - wave1) * (15.0 + uCharge * 8.0));
        float filament2 = exp(-abs(y - wave2) * (18.0 + uCharge * 10.0));

        // Blinding straight razor thread tightening down the exact cut line as charge builds
        float coreThread = exp(-abs(y) * (24.0 + uCharge * 22.0)) * endTaper;

        // Subtle anime pressure-glint pulse racing inward toward center
        float inwardPulse = 0.55 + 0.45 * sin(abs(x) * 18.0 - uTime * 20.0);

        vec3 cyanWind = vec3(0.35, 0.94, 1.0);
        vec3 crimsonSpark = vec3(1.0, 0.22, 0.48);
        vec3 whiteEdge = vec3(0.98, 1.0, 1.0);

        vec3 baseTint = mix(cyanWind, crimsonSpark, smoothstep(0.55, 1.0, uCharge) * 0.55);
        vec3 col = baseTint * (filament1 * 0.85 + filament2 * 0.7) * inwardPulse + whiteEdge * coreThread * 1.6;

        float alpha = (coreThread * (0.65 + uCharge * 0.55) + (filament1 + filament2) * (0.32 + uCharge * 0.45)) * endTaper;
        if (alpha < 0.015) discard;
        gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.95));
      }
    `
  });
}

/**
 * Stylized Anime Wind-Cleave & Multi-Chop Slash System:
 * - ZERO cubes or rigid rings during VR wind-slice power-up! Uses smooth crossed
 *   GLSL wind-shear energy ribbons + inward-pulling aerodynamic wind needles.
 * - Supports rapid consecutive chopping AND charged Triple Cross-Cleave Barrage
 *   (hold charge >75% to unleash 3 rapid angled Dismantle blades that dice
 *   buildings, mountains, trees, and characters in one anime flurry!).
 * - Automatically detects upward slices into the daytime sky to crack open the heavens!
 */
export class WindSlashSystem {
  public readonly slashGroup = new THREE.Group();

  private activeWaves: ActiveStraightSlash[] = [];
  private bladeTemplate: THREE.ShaderMaterial;
  private bladeGeo = new THREE.PlaneGeometry(1, 1);

  // GPU-Instanced needle-tapered aerodynamic wind streaks (NO cubes!)
  private streakInst: THREE.InstancedMesh;
  private streakSlots: StreakSlot[] = [];
  private streakCursor = 0;

  // Stylized Anime Wind-Shear Energy Charge Ribbons (ZERO cubes, ZERO torus rings!)
  private chargeGroup = new THREE.Group();
  private chargeRibbonMat: THREE.ShaderMaterial;
  private isCharging = false;
  private chargePower = 0;
  private chargeMidpoint = new THREE.Vector3();
  private chargeAxis = new THREE.Vector3(1, 0, 0);
  private chargeDir = new THREE.Vector3(0, 0, -1);
  private chargeEmitTimer = 0;

  constructor(
    scene: THREE.Scene,
    private readonly room: RoomUnderstanding,
    private readonly destruction: DestructionSystem,
    private readonly sound: SoundEngine
  ) {
    this.slashGroup.name = 'DestroyXR_WindSlash';
    scene.add(this.slashGroup);

    this.bladeTemplate = createStraightRazorBladeMaterial();

    // Sleek tapered wind-needle geometry (NOT a box/cube!)
    const streakGeo = new THREE.ConeGeometry(0.011, 0.48, 4);
    const streakMat = new THREE.MeshBasicMaterial({
      color: 0xb6fcff,
      transparent: true,
      opacity: 0.68,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    });
    this.streakInst = new THREE.InstancedMesh(streakGeo, streakMat, MAX_AIR_STREAKS);
    this.streakInst.frustumCulled = false;
    for (let i = 0; i < MAX_AIR_STREAKS; i++) {
      this.streakSlots.push({
        active: false,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        dir: new THREE.Vector3(0, 0, -1),
        age: 0,
        maxAge: 0.25,
        scale: 1
      });
      _quat.identity();
      _mat4.compose(_zeroPos, _quat, _zeroScale);
      this.streakInst.setMatrixAt(i, _mat4);
    }
    this.streakInst.instanceMatrix.needsUpdate = true;
    this.slashGroup.add(this.streakInst);

    // Stylized crossed wind-shear energy ribbons (smooth flowing anime gale streams!)
    this.chargeRibbonMat = createStylizedWindChargeMaterial();
    const ribbonGeo = new THREE.PlaneGeometry(1.45, 0.24);
    const ribbonA = new THREE.Mesh(ribbonGeo, this.chargeRibbonMat);
    const ribbonB = new THREE.Mesh(ribbonGeo, this.chargeRibbonMat);
    ribbonB.rotation.x = Math.PI / 2;
    ribbonB.scale.set(0.95, 0.78, 1);

    // Subtle forward energy whisper sheet hinting the exact straight cut plane
    const ribbonC = new THREE.Mesh(ribbonGeo, this.chargeRibbonMat);
    ribbonC.rotation.x = Math.PI / 4;
    ribbonC.scale.set(1.15, 0.52, 1);

    this.chargeGroup.add(ribbonA, ribbonB, ribbonC);
    this.chargeGroup.visible = false;
    this.slashGroup.add(this.chargeGroup);
  }

  public warmUp(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera): void {
    const dummies = [
      new THREE.Mesh(this.bladeGeo, this.bladeTemplate),
      new THREE.Mesh(this.bladeGeo, this.chargeRibbonMat)
    ];
    dummies.forEach((m) => {
      m.position.set(0, -40, 0);
      m.scale.setScalar(0.01);
      scene.add(m);
    });
    renderer.compile(scene, camera);
    dummies.forEach((m) => scene.remove(m));
  }

  public setChargeState(
    active: boolean,
    chargeRatio: number,
    midpoint: THREE.Vector3,
    span: THREE.Vector3,
    aimDir?: THREE.Vector3
  ): void {
    this.isCharging = active;
    this.chargePower = chargeRatio;
    this.chargeGroup.visible = active;
    this.sound.setWindCharge(active, chargeRatio);

    if (!active) return;

    this.chargeMidpoint.copy(midpoint);
    const axis = span.lengthSq() > 0.002 ? span.clone().normalize() : new THREE.Vector3(1, 0, 0);
    const dir = aimDir && aimDir.lengthSq() > 0.001 ? aimDir.clone().normalize() : new THREE.Vector3(0, 0, -1);

    axis.addScaledVector(dir, -axis.dot(dir));
    if (axis.lengthSq() < 0.001) axis.set(1, 0, 0);
    axis.normalize();
    const planeNormal = new THREE.Vector3().crossVectors(axis, dir).normalize();

    this.chargeAxis.copy(axis);
    this.chargeDir.copy(dir);

    this.chargeGroup.position.copy(midpoint).addScaledVector(dir, 0.14);
    const basis = new THREE.Matrix4().makeBasis(axis, planeNormal, dir);
    this.chargeGroup.quaternion.setFromRotationMatrix(basis);

    const lenScale = 0.52 + chargeRatio * 0.85;
    const thickScale = 0.6 + chargeRatio * 0.9;
    this.chargeGroup.scale.set(lenScale, thickScale, thickScale);
    this.chargeRibbonMat.uniforms.uCharge.value = chargeRatio;
  }

  /**
   * Unleashes a laser-straight razor Wind Cleave blade aligned to `bladeAxis`.
   * Pass `comboBarrage = true` (or high charge >= 0.85) to unleash a 3-slash
   * staggered anime Multi-Chop Cross-Cleave that dices targets into multiple slices!
   */
  public launchSlash(
    origin: THREE.Vector3,
    direction: THREE.Vector3,
    bladeAxis: THREE.Vector3,
    power = 1.0,
    comboBarrage = false
  ): void {
    this.spawnSingleBlade(origin, direction, bladeAxis, power, true);

    if (comboBarrage) {
      const dir = direction.clone().normalize();
      const baseAxis = bladeAxis.clone().normalize();
      const angles = [0.58, -0.58];
      angles.forEach((rotAngle, idx) => {
        const rotatedAxis = baseAxis.clone().applyAxisAngle(dir, rotAngle).normalize();
        const offsetOrigin = origin.clone().addScaledVector(dir, 0.12 * (idx + 1));
        window.setTimeout(() => {
          this.spawnSingleBlade(offsetOrigin, dir, rotatedAxis, Math.min(1, power * 0.92), false);
        }, 95 * (idx + 1));
      });
    }
  }

  private spawnSingleBlade(
    origin: THREE.Vector3,
    direction: THREE.Vector3,
    bladeAxis: THREE.Vector3,
    power: number,
    playFullAudio: boolean
  ): void {
    const dir = direction.clone().normalize();
    const axis = bladeAxis.clone().addScaledVector(dir, -bladeAxis.dot(dir));
    if (axis.lengthSq() < 0.001) {
      axis.set(1, 0, 0).cross(dir);
      if (axis.lengthSq() < 0.001) axis.set(0, 1, 0);
    }
    axis.normalize();
    const cutPlaneNormal = new THREE.Vector3().crossVectors(axis, dir).normalize();

    const width = 2.35 + Math.min(1, power) * 0.85;
    const depth = 0.78;

    const group = new THREE.Group();
    group.position.copy(origin);
    const basis = new THREE.Matrix4().makeBasis(axis, dir, cutPlaneNormal);
    group.quaternion.setFromRotationMatrix(basis);

    const bladeMat = this.bladeTemplate.clone();
    bladeMat.uniforms = {
      uTime: { value: 0 },
      uFade: { value: 1.0 }
    };

    const bladeMesh = new THREE.Mesh(this.bladeGeo, bladeMat);
    bladeMesh.scale.set(width, depth, 1);

    const finMesh = new THREE.Mesh(this.bladeGeo, bladeMat);
    finMesh.scale.set(width * 0.96, depth * 0.24, 1);
    finMesh.rotation.x = Math.PI / 2;

    group.add(bladeMesh, finMesh);
    this.slashGroup.add(group);

    this.activeWaves.push({
      group,
      bladeMat,
      velocity: dir.clone().multiplyScalar(30.0 + power * 8.0),
      direction: dir,
      bladeAxis: axis,
      cutPlaneNormal,
      age: 0,
      maxAge: 1.15,
      width: width * 1.4,
      power,
      skyFractured: false,
      hitSurfaceIds: new Set<string>()
    });

    if (playFullAudio) {
      this.sound.playWindSlash(origin);
    }
  }

  public update(
    dt: number,
    elapsedTime: number,
    onCutSurface?: (
      surface: RoomSurface,
      hitPoint: THREE.Vector3,
      direction: THREE.Vector3,
      bladeAxis: THREE.Vector3,
      cutPlaneNormal: THREE.Vector3,
      bladeWidth: number
    ) => void,
    customRaycast?: (
      origin: THREE.Vector3,
      direction: THREE.Vector3,
      maxDist: number
    ) => { surface: RoomSurface; point: THREE.Vector3; normal: THREE.Vector3; distance: number } | null,
    onSliceSky?: (direction: THREE.Vector3, bladeAxis: THREE.Vector3, power: number) => void,
    applySurfaceDecal = true,
    onCheckPortalRedirect?: (
      wavePos: THREE.Vector3,
      bladeWidth: number
    ) => { exitPos: THREE.Vector3; exitNormal: THREE.Vector3; exitLabel: string } | null
  ): void {
    if (this.isCharging) {
      this.chargeRibbonMat.uniforms.uTime.value = elapsedTime;
      this.chargeEmitTimer += dt;
      if (this.chargeEmitTimer >= 0.032) {
        this.chargeEmitTimer = 0;
        const ang = Math.random() * Math.PI * 2;
        const rad = 0.24 + (1 - this.chargePower) * 0.22;
        const along = (Math.random() - 0.5) * 0.9;
        _tmpPos
          .copy(this.chargeMidpoint)
          .addScaledVector(this.chargeAxis, along)
          .add(new THREE.Vector3(Math.cos(ang) * rad, Math.sin(ang) * rad, (Math.random() - 0.5) * 0.18));
        _tmpDir.copy(this.chargeMidpoint).addScaledVector(this.chargeAxis, along * 0.2).sub(_tmpPos).normalize();
        this.emitStreak(_tmpPos, _tmpDir, 2.8 + this.chargePower * 2.5, 0.55);
      }
    }

    const rayFn = customRaycast ?? ((o, d, dist) => this.room.raycastSurfaces(o, d, dist));
    const sampleFracs = [-0.46, -0.31, -0.15, 0, 0.15, 0.31, 0.46];

    for (let i = this.activeWaves.length - 1; i >= 0; i--) {
      const wave = this.activeWaves[i];
      wave.age += dt;
      const t = wave.age / wave.maxAge;
      wave.bladeMat.uniforms.uTime.value = elapsedTime;
      wave.bladeMat.uniforms.uFade.value = 1 - Math.pow(t, 2.4);

      const stepDist = wave.velocity.length() * dt;

      // PURPOSEFUL PORTAL REDIRECT: If a Dismantle slash flies through Portal A, warp it out of Portal B!
      if (onCheckPortalRedirect && wave.age > 0.06 && !wave.hitSurfaceIds.has('__portal_warped__')) {
        const redirect = onCheckPortalRedirect(wave.group.position, wave.width * 0.35);
        if (redirect) {
          wave.hitSurfaceIds.add('__portal_warped__');
          wave.direction.copy(redirect.exitNormal).normalize();
          wave.velocity.copy(wave.direction).multiplyScalar(38.0);
          wave.group.position.copy(redirect.exitPos).addScaledVector(wave.direction, 0.5);
          const upRef = Math.abs(wave.direction.y) < 0.9 ? _upVec : new THREE.Vector3(1, 0, 0);
          wave.bladeAxis.crossVectors(upRef, wave.direction).normalize();
          wave.cutPlaneNormal.crossVectors(wave.bladeAxis, wave.direction).normalize();
          const basis = new THREE.Matrix4().makeBasis(wave.bladeAxis, wave.direction, wave.cutPlaneNormal);
          wave.group.quaternion.setFromRotationMatrix(basis);
          wave.age = Math.min(wave.age, 0.25);
        }
      }

      for (let s = 0; s < sampleFracs.length; s++) {
        _sampleOrigin
          .copy(wave.group.position)
          .addScaledVector(wave.bladeAxis, sampleFracs[s] * wave.width);

        const hit = rayFn(_sampleOrigin, wave.direction, stepDist + 0.72);
        if (hit && !wave.hitSurfaceIds.has(hit.surface.id)) {
          wave.hitSurfaceIds.add(hit.surface.id);
          if (applySurfaceDecal || hit.surface.semanticType === 'floor') {
            this.destruction.applyWindSlashCut(
              hit.surface,
              hit.point,
              hit.normal,
              wave.cutPlaneNormal,
              wave.bladeAxis,
              wave.width * 0.95
            );
          } else {
            this.destruction.spawnSliceSparkBurst(hit.point, hit.normal, wave.bladeAxis, wave.width * 0.65);
          }
          onCutSurface?.(hit.surface, hit.point, wave.direction, wave.bladeAxis, wave.cutPlaneNormal, wave.width);
        }
      }

      wave.group.position.addScaledVector(wave.velocity, dt);
      const grow = 1 + t * 0.95;
      wave.group.scale.set(grow, grow, grow);

      // If the razor wave slices upward into the open sky -> TEAR OPEN THE SKY DOME!
      if (
        onSliceSky &&
        !wave.skyFractured &&
        wave.direction.y > 0.12 &&
        (wave.age > 0.34 || wave.group.position.y > 10.5)
      ) {
        wave.skyFractured = true;
        onSliceSky(wave.direction, wave.bladeAxis, wave.power);
      }

      this.emitStreak(
        _tmpPos
          .copy(wave.group.position)
          .addScaledVector(wave.bladeAxis, (Math.random() - 0.5) * wave.width * 0.88),
        wave.direction,
        -3.5,
        1.0
      );

      if (wave.age >= wave.maxAge) {
        this.slashGroup.remove(wave.group);
        wave.bladeMat.dispose();
        this.activeWaves.splice(i, 1);
      }
    }

    // Update GPU-instanced tapered wind needles (1 draw call)
    let dirty = false;
    for (let i = 0; i < MAX_AIR_STREAKS; i++) {
      const st = this.streakSlots[i];
      if (!st.active) continue;
      dirty = true;
      st.age += dt;
      const t = st.age / st.maxAge;
      if (t >= 1) {
        st.active = false;
        _quat.identity();
        _mat4.compose(_zeroPos, _quat, _zeroScale);
        this.streakInst.setMatrixAt(i, _mat4);
      } else {
        st.pos.addScaledVector(st.vel, dt);
        _quat.setFromUnitVectors(_upVec, st.dir);
        _scale.set((1 - t) * st.scale, (1 + t * 0.7) * st.scale, (1 - t) * st.scale);
        _mat4.compose(st.pos, _quat, _scale);
        this.streakInst.setMatrixAt(i, _mat4);
      }
    }
    if (dirty) this.streakInst.instanceMatrix.needsUpdate = true;
  }

  private emitStreak(pos: THREE.Vector3, dir: THREE.Vector3, speed: number, scale: number): void {
    const st = this.streakSlots[this.streakCursor];
    this.streakCursor = (this.streakCursor + 1) % MAX_AIR_STREAKS;
    st.active = true;
    st.pos.copy(pos);
    st.dir.copy(dir).normalize();
    st.vel.copy(st.dir).multiplyScalar(speed);
    st.age = 0;
    st.maxAge = 0.22;
    st.scale = scale;
  }

  public clearAll(): void {
    this.setChargeState(false, 0, new THREE.Vector3(), new THREE.Vector3(1, 0, 0));
    for (const w of this.activeWaves) {
      this.slashGroup.remove(w.group);
      w.bladeMat.dispose();
    }
    this.activeWaves = [];
    for (let i = 0; i < MAX_AIR_STREAKS; i++) {
      this.streakSlots[i].active = false;
      _quat.identity();
      _mat4.compose(_zeroPos, _quat, _zeroScale);
      this.streakInst.setMatrixAt(i, _mat4);
    }
    this.streakInst.instanceMatrix.needsUpdate = true;
  }
}
