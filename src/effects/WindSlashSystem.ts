import * as THREE from 'three';
import type { SoundEngine } from '../audio/SoundEngine';
import type { RoomUnderstanding } from '../xr/RoomUnderstanding';
import type { DestructionSystem } from './DestructionSystem';
import type { RoomSurface } from '../types/xr';

const MAX_AIR_STREAKS = 64;

const _mat4 = new THREE.Matrix4();
const _quat = new THREE.Quaternion();
const _scale = new THREE.Vector3();
const _zeroPos = new THREE.Vector3(0, -100, 0);
const _zeroScale = new THREE.Vector3(0, 0, 0);
const _sampleOrigin = new THREE.Vector3();
const _upVec = new THREE.Vector3(0, 0, 1);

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
  hitSurfaceIds: Set<string>;
}

interface StreakSlot {
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  dir: THREE.Vector3;
  age: number;
  maxAge: number;
}

/**
 * Custom GLSL Razor-Straight Diamond Wind Cleave Shader:
 * Produces a crisp, laser-straight katana-wind blade with needle-sharp tapered
 * tips, blinding white-hot leading edge, and supersonic cyan slipstream wake!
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
        // x across the straight blade [-1..1], y front-to-back [0..1] (1 = leading razor edge)
        float x = vUv.x * 2.0 - 1.0;
        float y = vUv.y;

        // Crisp straight diamond-needle taper — zero curvature, razor-clean tips!
        float tipTaper = pow(max(0.0, 1.0 - abs(x)), 0.55);
        float leadingY = 0.90;
        float wakeLength = 0.72 * tipTaper;

        if (y > leadingY + 0.06 || y < leadingY - wakeLength) discard;

        // Blinding razor-straight cutting edge
        float distFromEdge = abs(y - leadingY);
        float razorCore = exp(-distFromEdge * 42.0) * smoothstep(1.0, 0.08, abs(x));

        // Clean supersonic vacuum trailing sheet behind the straight edge
        float wakeT = clamp((leadingY - y) / max(0.001, wakeLength), 0.0, 1.0);
        float flowLines = 0.72 + 0.28 * sin(x * 36.0 + uTime * 24.0) * cos(y * 18.0 - uTime * 40.0);
        float wakeSheet = smoothstep(leadingY + 0.02, leadingY - 0.02, y) * pow(1.0 - wakeT, 2.2) * tipTaper;

        vec3 iceCyan = vec3(0.32, 0.94, 1.0);
        vec3 razorWhite = vec3(0.98, 1.0, 1.0);

        vec3 col = mix(iceCyan * flowLines, razorWhite * 1.65, clamp(razorCore * 1.4, 0.0, 1.0));
        float alpha = (razorCore * 1.25 + wakeSheet * 0.65 * flowLines) * uFade;

        if (alpha < 0.01) discard;
        gl_FragColor = vec4(col, clamp(alpha, 0.0, 1.0));
      }
    `
  });
}

/**
 * Signature Two-Hand Middle-Finger Pinch Straight "/ah/" Wind Cleave System:
 * - While holding thumb + middle-finger pinch on BOTH hands (or holding E on desktop),
 *   displays swirling wind ribbons AND a razor-straight laser sightline preview showing
 *   the exact cut plane before release.
 * - On release/flick, fires a laser-straight diamond-tapered wind blade that cleaves
 *   one continuous mathematically straight seam across every surface it crosses!
 * - Uses GPU-instanced aerodynamic wind streaks (1 draw call) and pre-warmed shaders.
 */
export class WindSlashSystem {
  public readonly slashGroup = new THREE.Group();

  private activeWaves: ActiveStraightSlash[] = [];
  private bladeTemplate: THREE.ShaderMaterial;
  private bladeGeo = new THREE.PlaneGeometry(1, 1);

  // GPU-Instanced aerodynamic slipstream streaks (1 draw call)
  private streakInst: THREE.InstancedMesh;
  private streakSlots: StreakSlot[] = [];
  private streakCursor = 0;

  // Two-hand wind charge core + straight cut-plane laser preview line
  private chargeGroup = new THREE.Group();
  private chargeRings: THREE.Mesh[] = [];
  private chargeCore: THREE.Mesh;
  private aimPreviewPlane: THREE.Mesh;
  private isCharging = false;
  private chargePower = 0;

  constructor(
    scene: THREE.Scene,
    private readonly room: RoomUnderstanding,
    private readonly destruction: DestructionSystem,
    private readonly sound: SoundEngine
  ) {
    this.slashGroup.name = 'DestroyXR_WindSlash';
    scene.add(this.slashGroup);

    this.bladeTemplate = createStraightRazorBladeMaterial();

    // Instanced wind slipstream streaks
    const streakGeo = new THREE.BoxGeometry(0.012, 0.012, 0.42);
    const streakMat = new THREE.MeshBasicMaterial({
      color: 0xa6fbff,
      transparent: true,
      opacity: 0.62,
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
        maxAge: 0.25
      });
      _quat.identity();
      _mat4.compose(_zeroPos, _quat, _zeroScale);
      this.streakInst.setMatrixAt(i, _mat4);
    }
    this.streakInst.instanceMatrix.needsUpdate = true;
    this.slashGroup.add(this.streakInst);

    // Swirling wind charge core + razor-straight cut preview beam
    this.chargeGroup.visible = false;
    this.chargeCore = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.048, 0),
      new THREE.MeshBasicMaterial({
        color: 0xe6ffff,
        transparent: true,
        opacity: 0.9,
        blending: THREE.AdditiveBlending,
        depthWrite: false
      })
    );
    this.chargeGroup.add(this.chargeCore);

    for (let i = 0; i < 2; i++) {
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(0.078 + i * 0.048, 0.006, 8, 32),
        new THREE.MeshBasicMaterial({
          color: i === 0 ? 0xb4fdff : 0x4be0f0,
          transparent: true,
          opacity: 0.72 - i * 0.16,
          blending: THREE.AdditiveBlending,
          depthWrite: false
        })
      );
      ring.rotation.set(i * 1.1, i * 0.8, 0);
      this.chargeRings.push(ring);
      this.chargeGroup.add(ring);
    }

    // Straight cut-line sightline stretching cleanly ahead along the hands' exact angle!
    this.aimPreviewPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(1.9, 0.012),
      new THREE.MeshBasicMaterial({
        color: 0x8ef9ff,
        transparent: true,
        opacity: 0.7,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        depthWrite: false
      })
    );
    this.aimPreviewPlane.visible = false;
    this.slashGroup.add(this.aimPreviewPlane);
    this.slashGroup.add(this.chargeGroup);
  }

  public warmUp(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera): void {
    const dummy = new THREE.Mesh(this.bladeGeo, this.bladeTemplate);
    dummy.position.set(0, -40, 0);
    dummy.scale.setScalar(0.01);
    scene.add(dummy);
    renderer.compile(scene, camera);
    scene.remove(dummy);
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
    this.aimPreviewPlane.visible = active;
    this.sound.setWindCharge(active, chargeRatio);

    if (!active) return;

    this.chargeGroup.position.copy(midpoint);
    const scale = 0.65 + chargeRatio * 1.15;
    this.chargeGroup.scale.setScalar(scale);

    const axis = span.lengthSq() > 0.002 ? span.clone().normalize() : new THREE.Vector3(1, 0, 0);
    const dir = aimDir && aimDir.lengthSq() > 0.001 ? aimDir.clone().normalize() : new THREE.Vector3(0, 0, -1);

    // Orthonormalize preview line cleanly so user sees the exact straight slice angle
    axis.addScaledVector(dir, -axis.dot(dir));
    if (axis.lengthSq() < 0.001) axis.set(1, 0, 0);
    axis.normalize();
    const planeNormal = new THREE.Vector3().crossVectors(axis, dir).normalize();

    this.aimPreviewPlane.position.copy(midpoint).addScaledVector(dir, 0.45);
    const basis = new THREE.Matrix4().makeBasis(axis, planeNormal, dir);
    this.aimPreviewPlane.quaternion.setFromRotationMatrix(basis);
    this.aimPreviewPlane.scale.set(0.55 + chargeRatio * 0.85, 0.6 + chargeRatio * 1.4, 1);
  }

  /**
   * Unleashes a laser-straight razor Wind Cleave blade aligned to `bladeAxis`.
   */
  public launchSlash(
    origin: THREE.Vector3,
    direction: THREE.Vector3,
    bladeAxis: THREE.Vector3,
    power = 1.0
  ): void {
    const dir = direction.clone().normalize();
    const axis = bladeAxis.clone().addScaledVector(dir, -bladeAxis.dot(dir));
    if (axis.lengthSq() < 0.001) {
      axis.set(1, 0, 0).cross(dir);
      if (axis.lengthSq() < 0.001) axis.set(0, 1, 0);
    }
    axis.normalize();
    const cutPlaneNormal = new THREE.Vector3().crossVectors(axis, dir).normalize();

    const width = 2.1 + Math.min(1, power) * 0.75;
    const depth = 0.72;

    const group = new THREE.Group();
    group.position.copy(origin);
    const basis = new THREE.Matrix4().makeBasis(axis, dir, cutPlaneNormal);
    group.quaternion.setFromRotationMatrix(basis);

    // Clone from pre-warmed Straight Razor template (zero stall!)
    const bladeMat = this.bladeTemplate.clone();
    bladeMat.uniforms = {
      uTime: { value: 0 },
      uFade: { value: 1.0 }
    };

    // Main razor-straight blade sheet
    const bladeMesh = new THREE.Mesh(this.bladeGeo, bladeMat);
    bladeMesh.scale.set(width, depth, 1);

    // Thin perpendicular core fin so the straight slice stays crisp from any viewing angle
    const finMesh = new THREE.Mesh(this.bladeGeo, bladeMat);
    finMesh.scale.set(width * 0.96, depth * 0.24, 1);
    finMesh.rotation.x = Math.PI / 2;

    group.add(bladeMesh, finMesh);
    this.slashGroup.add(group);

    this.activeWaves.push({
      group,
      bladeMat,
      velocity: dir.clone().multiplyScalar(28.0 + power * 8.0),
      direction: dir,
      bladeAxis: axis,
      cutPlaneNormal,
      age: 0,
      maxAge: 1.15,
      width: width * 1.35,
      hitSurfaceIds: new Set<string>()
    });

    this.sound.playWindSlash(origin);
  }

  public update(
    dt: number,
    elapsedTime: number,
    onCutSurface?: (
      surface: RoomSurface,
      hitPoint: THREE.Vector3,
      direction: THREE.Vector3,
      bladeAxis: THREE.Vector3
    ) => void,
    customRaycast?: (
      origin: THREE.Vector3,
      direction: THREE.Vector3,
      maxDist: number
    ) => { surface: RoomSurface; point: THREE.Vector3; normal: THREE.Vector3; distance: number } | null
  ): void {
    if (this.isCharging) {
      this.chargeCore.rotation.x += dt * (7 + this.chargePower * 10);
      this.chargeCore.rotation.y += dt * (9 + this.chargePower * 12);
      for (let i = 0; i < this.chargeRings.length; i++) {
        const ring = this.chargeRings[i];
        ring.rotation.z += dt * (6 + i * 3 + this.chargePower * 11) * (i % 2 === 0 ? 1 : -1);
      }
    }

    const rayFn = customRaycast ?? ((o, d, dist) => this.room.raycastSurfaces(o, d, dist));

    // Dense 7-ray fan along the straight blade span so adjacent walls, windows, and mountain tiers
    // get one continuous mathematically straight slice!
    const sampleFracs = [-0.46, -0.31, -0.15, 0, 0.15, 0.31, 0.46];

    for (let i = this.activeWaves.length - 1; i >= 0; i--) {
      const wave = this.activeWaves[i];
      wave.age += dt;
      const t = wave.age / wave.maxAge;
      wave.bladeMat.uniforms.uTime.value = elapsedTime;
      wave.bladeMat.uniforms.uFade.value = 1 - Math.pow(t, 2.4);

      const stepDist = wave.velocity.length() * dt;

      for (let s = 0; s < sampleFracs.length; s++) {
        _sampleOrigin
          .copy(wave.group.position)
          .addScaledVector(wave.bladeAxis, sampleFracs[s] * wave.width);

        const hit = rayFn(_sampleOrigin, wave.direction, stepDist + 0.65);
        if (hit && !wave.hitSurfaceIds.has(hit.surface.id)) {
          wave.hitSurfaceIds.add(hit.surface.id);
          this.destruction.applyWindSlashCut(
            hit.surface,
            hit.point,
            hit.normal,
            wave.cutPlaneNormal,
            wave.bladeAxis,
            wave.width * 0.95
          );
          onCutSurface?.(hit.surface, hit.point, wave.direction, wave.bladeAxis);
        }
      }

      wave.group.position.addScaledVector(wave.velocity, dt);
      const grow = 1 + t * 0.95;
      wave.group.scale.set(grow, grow, grow);

      // Emit GPU-instanced aerodynamic streaks along straight blade
      this.emitStreak(
        wave.group.position
          .clone()
          .addScaledVector(wave.bladeAxis, (Math.random() - 0.5) * wave.width * 0.88),
        wave.direction
      );

      if (wave.age >= wave.maxAge) {
        this.slashGroup.remove(wave.group);
        wave.bladeMat.dispose();
        this.activeWaves.splice(i, 1);
      }
    }

    // Update GPU-instanced air slipstream streaks (1 draw call)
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
        _scale.set(1 - t, 1 - t, 1 + t * 0.8);
        _mat4.compose(st.pos, _quat, _scale);
        this.streakInst.setMatrixAt(i, _mat4);
      }
    }
    if (dirty) this.streakInst.instanceMatrix.needsUpdate = true;
  }

  private emitStreak(pos: THREE.Vector3, dir: THREE.Vector3): void {
    const st = this.streakSlots[this.streakCursor];
    this.streakCursor = (this.streakCursor + 1) % MAX_AIR_STREAKS;
    st.active = true;
    st.pos.copy(pos);
    st.dir.copy(dir).normalize();
    st.vel.copy(st.dir).multiplyScalar(-3.2);
    st.age = 0;
    st.maxAge = 0.24;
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
