import * as THREE from 'three';
import type { SoundEngine } from '../audio/SoundEngine';
import type { RoomUnderstanding } from '../xr/RoomUnderstanding';
import type { DestructionSystem } from './DestructionSystem';
import type { RoomSurface } from '../types/xr';

interface ActiveSlashWave {
  group: THREE.Group;
  bladeMat: THREE.ShaderMaterial;
  velocity: THREE.Vector3;
  direction: THREE.Vector3;
  bladeAxis: THREE.Vector3;
  age: number;
  maxAge: number;
  width: number;
  hitSurfaceIds: Set<string>;
}

interface AirStreak {
  mesh: THREE.Mesh;
  velocity: THREE.Vector3;
  age: number;
  maxAge: number;
}

/**
 * Custom GLSL shader for the glowing crescent Wind Cleave vacuum blade.
 */
function createCrescentSlashMaterial(): THREE.ShaderMaterial {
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
        // vUv.x across blade span [0..1], vUv.y front-to-back [0..1]
        float x = vUv.x * 2.0 - 1.0;
        float y = vUv.y;

        // Sharp arched crescent profile: thickest in center, razor-thin tips
        float arch = 1.0 - x * x;
        float leadingEdge = 0.88 - 0.36 * (x * x);
        float trailingEdge = leadingEdge - (0.34 * arch + 0.05);

        float inBlade = smoothstep(trailingEdge - 0.14, trailingEdge + 0.08, y)
                      * (1.0 - smoothstep(leadingEdge - 0.03, leadingEdge + 0.05, y));
        float tipMask = smoothstep(1.0, 0.72, abs(x));

        // High-speed turbulent wind filaments flowing back from the leading edge
        float streak = 0.65 + 0.35 * sin(x * 28.0 + uTime * 22.0) * cos(y * 16.0 - uTime * 34.0);
        float coreEdge = smoothstep(leadingEdge - 0.12, leadingEdge - 0.01, y)
                       * (1.0 - smoothstep(leadingEdge - 0.01, leadingEdge + 0.04, y));

        vec3 windCyan = vec3(0.38, 0.96, 1.0);
        vec3 razorWhite = vec3(0.95, 1.0, 1.0);
        vec3 col = mix(windCyan * streak, razorWhite * 1.4, coreEdge);

        float alpha = inBlade * tipMask * (0.78 + 0.22 * streak) * uFade;
        if (alpha < 0.01) discard;
        gl_FragColor = vec4(col, alpha);
      }
    `
  });
}

/**
 * Signature Two-Hand Middle-Finger Pinch "/ah/" Wind Cleave System:
 * - While holding thumb + middle-finger pinch on BOTH hands, builds swirling
 *   pressurized emerald-cyan vacuum wind ribbons between your hands.
 * - On swipe/release, launches a sweeping crescent wind blade aligned to your
 *   hands' tilt plane that slices cleanly through walls, windows, ceilings, and
 *   furniture simultaneously!
 */
export class WindSlashSystem {
  public readonly slashGroup = new THREE.Group();

  private activeWaves: ActiveSlashWave[] = [];
  private airStreaks: AirStreak[] = [];
  private chargeGroup = new THREE.Group();
  private chargeRings: THREE.Mesh[] = [];
  private chargeCore: THREE.Mesh;
  private isCharging = false;
  private chargePower = 0;

  private streakGeo = new THREE.BoxGeometry(0.014, 0.014, 0.36);

  constructor(
    scene: THREE.Scene,
    private readonly room: RoomUnderstanding,
    private readonly destruction: DestructionSystem,
    private readonly sound: SoundEngine
  ) {
    this.slashGroup.name = 'DestroyXR_WindSlash';
    scene.add(this.slashGroup);

    // Build swirling two-hand wind charge vortex preview
    this.chargeGroup.visible = false;
    this.chargeCore = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.055, 1),
      new THREE.MeshBasicMaterial({
        color: 0xd9ffff,
        transparent: true,
        opacity: 0.85,
        blending: THREE.AdditiveBlending,
        depthWrite: false
      })
    );
    this.chargeGroup.add(this.chargeCore);

    for (let i = 0; i < 3; i++) {
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(0.085 + i * 0.052, 0.008, 8, 36),
        new THREE.MeshBasicMaterial({
          color: i === 0 ? 0xa6fcff : 0x45d8e8,
          transparent: true,
          opacity: 0.72 - i * 0.14,
          blending: THREE.AdditiveBlending,
          depthWrite: false
        })
      );
      ring.rotation.set(i * 0.9, i * 1.2, 0);
      this.chargeRings.push(ring);
      this.chargeGroup.add(ring);
    }

    this.slashGroup.add(this.chargeGroup);
  }

  /**
   * Updates the glowing swirling wind ribbons between both hands during
   * the two-hand middle-finger pinch charge.
   */
  public setChargeState(
    active: boolean,
    chargeRatio: number,
    midpoint: THREE.Vector3,
    span: THREE.Vector3
  ): void {
    this.isCharging = active;
    this.chargePower = chargeRatio;
    this.chargeGroup.visible = active;
    this.sound.setWindCharge(active, chargeRatio);

    if (!active) return;

    this.chargeGroup.position.copy(midpoint);
    const scale = 0.65 + chargeRatio * 1.25;
    this.chargeGroup.scale.setScalar(scale);

    if (span.lengthSq() > 0.002) {
      const axis = span.clone().normalize();
      this.chargeGroup.quaternion.setFromUnitVectors(new THREE.Vector3(1, 0, 0), axis);
    }
  }

  /**
   * Unleashes a massive razor-sharp crescent Wind Cleave wave along `direction`,
   * tilted along `bladeAxis` (matching the user's two-hand slash angle!).
   */
  public launchSlash(
    origin: THREE.Vector3,
    direction: THREE.Vector3,
    bladeAxis: THREE.Vector3,
    power = 1.0
  ): void {
    const dir = direction.clone().normalize();
    // Orthonormalize blade span axis perpendicular to travel direction
    const axis = bladeAxis.clone().addScaledVector(dir, -bladeAxis.dot(dir));
    if (axis.lengthSq() < 0.001) {
      axis.set(1, 0, 0).cross(dir);
      if (axis.lengthSq() < 0.001) axis.set(0, 1, 0);
    }
    axis.normalize();
    const bladeNormal = new THREE.Vector3().crossVectors(axis, dir).normalize();

    const width = 1.45 + Math.min(1, power) * 0.75;
    const depth = 0.82;

    const group = new THREE.Group();
    group.position.copy(origin);
    const basis = new THREE.Matrix4().makeBasis(axis, dir, bladeNormal);
    group.quaternion.setFromRotationMatrix(basis);

    const bladeMat = createCrescentSlashMaterial();
    const bladeMesh = new THREE.Mesh(new THREE.PlaneGeometry(width, depth, 16, 4), bladeMat);
    // Curve the plane slightly along its width so it reads volumetrically from any angle
    const posAttr = bladeMesh.geometry.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < posAttr.count; i++) {
      const x = posAttr.getX(i);
      const nx = x / (width * 0.5);
      posAttr.setZ(i, -nx * nx * 0.14);
    }
    posAttr.needsUpdate = true;

    // Cross-fin glow plane for crisp 3D thickness from oblique angles
    const finMesh = new THREE.Mesh(new THREE.PlaneGeometry(width * 0.92, depth * 0.45), bladeMat);
    finMesh.rotation.x = Math.PI / 2;
    group.add(bladeMesh, finMesh);

    this.slashGroup.add(group);
    this.activeWaves.push({
      group,
      bladeMat,
      velocity: dir.clone().multiplyScalar(15.5 + power * 4.5),
      direction: dir,
      bladeAxis: axis,
      age: 0,
      maxAge: 0.95,
      width,
      hitSurfaceIds: new Set<string>()
    });

    this.sound.playWindSlash(origin);
  }

  /**
   * Advances active wind blades, spawns turbulent air trails, and performs
   * multi-ray cleaving across all intersected room surfaces!
   */
  public update(
    dt: number,
    elapsedTime: number,
    onCutSurface?: (surface: RoomSurface) => void
  ): void {
    // Animate charging wind vortex
    if (this.isCharging) {
      this.chargeCore.rotation.x += dt * (6 + this.chargePower * 10);
      this.chargeCore.rotation.y += dt * (8 + this.chargePower * 12);
      this.chargeRings.forEach((ring, i) => {
        ring.rotation.z += dt * (5 + i * 3 + this.chargePower * 10) * (i % 2 === 0 ? 1 : -1);
        ring.rotation.x += dt * (2 + i * 1.4);
      });
    }

    // Update flying crescent wind blades
    for (let i = this.activeWaves.length - 1; i >= 0; i--) {
      const wave = this.activeWaves[i];
      wave.age += dt;
      const t = wave.age / wave.maxAge;
      wave.bladeMat.uniforms.uTime.value = elapsedTime;
      wave.bladeMat.uniforms.uFade.value = 1 - Math.pow(t, 2.2);

      const stepDist = wave.velocity.length() * dt;
      const sampleOffsets = [-0.42, 0, 0.42];

      // Sample 3 parallel cleave rays across the crescent span so it slices wide!
      for (const frac of sampleOffsets) {
        const sampleOrigin = wave.group.position
          .clone()
          .addScaledVector(wave.bladeAxis, frac * wave.width);

        const hit = this.room.raycastSurfaces(sampleOrigin, wave.direction, stepDist + 0.35);
        if (hit && !wave.hitSurfaceIds.has(hit.surface.id)) {
          wave.hitSurfaceIds.add(hit.surface.id);
          this.destruction.applyWindSlashCut(
            hit.surface,
            hit.point,
            hit.normal,
            wave.bladeAxis
          );
          onCutSurface?.(hit.surface);
        }
      }

      // Move blade forward & gently expand
      wave.group.position.addScaledVector(wave.velocity, dt);
      const grow = 1 + t * 0.55;
      wave.group.scale.set(grow, grow, grow);

      // Spawn fast aerodynamic slipstream streaks
      if (Math.random() < 0.75) {
        this.spawnAirStreak(
          wave.group.position
            .clone()
            .addScaledVector(wave.bladeAxis, (Math.random() - 0.5) * wave.width * 0.9),
          wave.direction
        );
      }

      if (wave.age >= wave.maxAge) {
        this.slashGroup.remove(wave.group);
        wave.bladeMat.dispose();
        this.activeWaves.splice(i, 1);
      }
    }

    // Update aerodynamic air slipstream streaks
    for (let i = this.airStreaks.length - 1; i >= 0; i--) {
      const s = this.airStreaks[i];
      s.age += dt;
      const t = s.age / s.maxAge;
      s.mesh.position.addScaledVector(s.velocity, dt);
      (s.mesh.material as THREE.MeshBasicMaterial).opacity = 0.55 * (1 - t);
      if (s.age >= s.maxAge) {
        this.slashGroup.remove(s.mesh);
        (s.mesh.material as THREE.Material).dispose();
        this.airStreaks.splice(i, 1);
      }
    }
  }

  private spawnAirStreak(pos: THREE.Vector3, dir: THREE.Vector3): void {
    const mat = new THREE.MeshBasicMaterial({
      color: 0x9ef9ff,
      transparent: true,
      opacity: 0.55,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    });
    const mesh = new THREE.Mesh(this.streakGeo, mat);
    mesh.position.copy(pos);
    mesh.lookAt(pos.clone().add(dir));
    this.slashGroup.add(mesh);

    this.airStreaks.push({
      mesh,
      velocity: dir.clone().multiplyScalar(-2.4),
      age: 0,
      maxAge: 0.28
    });
  }

  public clearAll(): void {
    this.setChargeState(false, 0, new THREE.Vector3(), new THREE.Vector3(1, 0, 0));
    for (const w of this.activeWaves) {
      this.slashGroup.remove(w.group);
      w.bladeMat.dispose();
    }
    this.activeWaves = [];
    for (const s of this.airStreaks) {
      this.slashGroup.remove(s.mesh);
      (s.mesh.material as THREE.Material).dispose();
    }
    this.airStreaks = [];
  }
}
