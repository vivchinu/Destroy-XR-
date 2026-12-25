import * as THREE from 'three';
import type { SoundEngine } from '../audio/SoundEngine';
import type { SpatialAnchorManager } from '../xr/SpatialAnchorManager';

export interface SpatialPortal {
  id: string;
  slot: 'A' | 'B';
  label: string;
  group: THREE.Group;
  position: THREE.Vector3;
  normal: THREE.Vector3;
  radius: number;
  interiorMat: THREE.ShaderMaterial;
  ringMesh: THREE.Mesh;
  badgeSprite: THREE.Sprite;
  sparkPoints: THREE.Points;
  sparkAngles: Float32Array;
  sparkRadii: Float32Array;
  openProgress: number;
  targetScale: number;
  tintVariant: number;
  pulseBoost: number;
}

export interface PortalRedirectHit {
  entrySlot: 'A' | 'B';
  exitSlot: 'A' | 'B';
  exitPos: THREE.Vector3;
  exitNormal: THREE.Vector3;
  exitLabel: string;
}

export interface PortalTransferableBlock {
  mesh: THREE.Mesh;
  isDynamic: boolean;
  isSleeping: boolean;
  velocity: THREE.Vector3;
  angularVelocity: THREE.Vector3;
  portalCooldown?: number;
}

const _v1 = new THREE.Vector3();

function createPortalBadgeTexture(title: string, subtitle: string, accentHex: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 640;
  canvas.height = 136;
  const ctx = canvas.getContext('2d')!;

  ctx.clearRect(0, 0, 640, 136);
  ctx.fillStyle = 'rgba(11, 14, 22, 0.92)';
  ctx.beginPath();
  ctx.roundRect(14, 14, 612, 108, 28);
  ctx.fill();

  ctx.strokeStyle = accentHex;
  ctx.lineWidth = 6;
  ctx.stroke();

  ctx.fillStyle = accentHex;
  ctx.font = '800 32px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(title, 320, 62, 560);

  ctx.fillStyle = '#eef4ff';
  ctx.font = '600 22px system-ui, -apple-system, sans-serif';
  ctx.fillText(subtitle, 320, 98, 560);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Custom GLSL Stereoscopic Parallax Dimensional Portal Shader:
 * Variant 0 (Portal A · Cyan Rift) <-> Variant 1 (Portal B · Amber-Gold Rift)
 */
function createPortalInteriorMaterial(variant: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 },
      uOpen: { value: 0 },
      uVariant: { value: variant },
      uPulse: { value: 0 }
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
      uniform float uPulse;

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
        vec2 ep = vec2(p.x * 1.15, p.y * 0.92);
        float r = length(ep);
        if (r > 1.0) discard;

        vec3 viewDir = normalize(vWorldPos - cameraPosition);
        float vn = max(0.28, abs(dot(viewDir, vWorldNormal)));
        vec2 parallax = vec2(
          dot(viewDir, vWorldTangent),
          dot(viewDir, vWorldBitangent)
        ) / vn;

        // Portal A (0) = Glacier Cyan Entry; Portal B (1) = Solar Amber Exit
        vec3 rimColor = uVariant < 0.5 ? vec3(0.28, 0.94, 1.0) : vec3(1.0, 0.66, 0.22);
        vec3 deepColorA = uVariant < 0.5 ? vec3(0.02, 0.11, 0.19) : vec3(0.14, 0.06, 0.03);
        vec3 deepColorB = uVariant < 0.5 ? vec3(0.10, 0.42, 0.56) : vec3(0.46, 0.24, 0.08);

        vec3 col = deepColorA;
        for (int i = 1; i <= 5; i++) {
          float fi = float(i);
          float depth = fi * 0.26;
          vec2 lp = ep * (1.0 + depth * 0.7) + parallax * depth * 0.48;
          float lr = length(lp);
          float ang = atan(lp.y, lp.x) + uTime * (0.35 + fi * 0.14) * (mod(fi, 2.0) == 0.0 ? 1.0 : -1.0);
          float wave = 0.05 * sin(ang * 5.0 + uTime * 2.2);
          float ring = smoothstep(0.06, 0.0, abs(lr - (0.68 - fi * 0.07) + wave));
          float fog = noise(lp * 2.6 + vec2(uTime * 0.16, -fi));
          col += mix(deepColorB, rimColor, fi / 5.5) * ring * (0.38 / fi);
          col += deepColorB * fog * 0.09;
        }

        vec2 starUv = ep + parallax * 1.15;
        vec2 starCell = floor((starUv + 5.0) * 28.0);
        float star = step(0.955, hash(starCell)) * (0.6 + 0.4 * sin(uTime * 4.0 + hash(starCell) * 30.0));
        col += vec3(0.95, 0.98, 1.0) * star * smoothstep(0.95, 0.35, r);

        float angle = atan(ep.y, ep.x);
        float swirl = noise(vec2(angle * 3.5 + uTime * 2.8, r * 7.0 - uTime * 2.0));
        float rimBand = smoothstep(0.74, 0.96, r) * (0.78 + 0.45 * swirl);
        float outerFeather = 1.0 - smoothstep(0.93, 1.0, r);

        col = mix(col, rimColor * (1.55 + uPulse * 0.8), rimBand);
        col += vec3(1.0, 0.97, 0.92) * smoothstep(0.87, 0.95, r) * outerFeather * (0.85 + uPulse * 0.6);

        gl_FragColor = vec4(col, outerFeather * smoothstep(0.0, 0.25, uOpen));
      }
    `
  });
}

/**
 * PURPOSEFUL LINKED SPATIAL PORTAL ENGINE (Portal A CYAN <-> Portal B AMBER):
 * 1) Walk / Dash Through -> Instant Open-World Teleportation (including straight
 *    up onto the Floating Sky-Ruins Sanctuary or across discoverable Places!)
 * 2) Combat Redirect -> Shoot Pinch Blasts or Dismantle Wind Slashes into Portal A
 *    and they fire out of Portal B along Portal B's facing direction at 1.45x speed!
 * 3) Vortex Meteor Transfer -> Loose sliced chunks, barrels, crates, and flying
 *    characters pulled into Portal A warp out of Portal B like a sky meteor drop!
 */
export class PortalSystem {
  public readonly portalsGroup = new THREE.Group();
  private portalA: SpatialPortal | null = null;
  private portalB: SpatialPortal | null = null;
  private nextSlot: 'A' | 'B' = 'A';
  private idCounter = 0;
  private playerTeleportCooldown = 0;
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
    return (this.portalA ? 1 : 0) + (this.portalB ? 1 : 0);
  }

  public isLinked(): boolean {
    return Boolean(this.portalA && this.portalB);
  }

  public getStatusLabel(): string {
    if (this.portalA && this.portalB) {
      return `Linked: ${this.portalA.label} ↔ ${this.portalB.label}`;
    }
    if (this.portalA) return `${this.portalA.label} placed — place Portal B to link`;
    if (this.portalB) return `${this.portalB.label} placed — place Portal A to link`;
    return 'No active portal link';
  }

  public getPortalBySlot(slot: 'A' | 'B'): SpatialPortal | null {
    return slot === 'A' ? this.portalA : this.portalB;
  }

  /**
   * Opens Portal A (Cyan) or Portal B (Amber), automatically linking them into
   * a two-way warp, combat-redirect, and vortex-transfer pair!
   */
  public spawnPortal(
    position: THREE.Vector3,
    normal: THREE.Vector3,
    radius = 0.85,
    persistAnchor = true,
    forcedSlot?: 'A' | 'B',
    customLabel?: string
  ): THREE.Group {
    const slot = forcedSlot ?? this.nextSlot;
    this.nextSlot = slot === 'A' ? 'B' : 'A';

    if (slot === 'A' && this.portalA) {
      this.disposePortal(this.portalA);
      this.portalA = null;
    } else if (slot === 'B' && this.portalB) {
      this.disposePortal(this.portalB);
      this.portalB = null;
    }

    const variant = slot === 'A' ? 0 : 1;
    const id = `portal-${slot}-${++this.idCounter}`;
    const norm = normal.clone().normalize();
    if (norm.lengthSq() < 0.001) norm.set(0, 0, 1);

    const group = new THREE.Group();
    const placedPos = position.clone().addScaledVector(norm, 0.08);
    // Keep upright-standing portals cleanly grounded above floor so players can walk right through!
    if (Math.abs(norm.y) < 0.55 && placedPos.y < radius * 1.05) {
      placedPos.y = radius * 1.05;
    }
    group.position.copy(placedPos);
    group.lookAt(placedPos.clone().add(norm));

    const interiorMat = this.portalTemplate.clone();
    interiorMat.uniforms = {
      uTime: { value: 0 },
      uOpen: { value: 0 },
      uVariant: { value: variant },
      uPulse: { value: 0 }
    };
    const disc = new THREE.Mesh(this.sharedDiscGeo, interiorMat);
    disc.scale.set(radius * 2.1, radius * 2.45, 1);
    group.add(disc);

    const rimColor = variant === 0 ? 0x45efff : 0xffa63d;
    const ringMesh = new THREE.Mesh(
      new THREE.TorusGeometry(radius * 0.94, 0.032, 10, 36),
      new THREE.MeshBasicMaterial({
        color: rimColor,
        transparent: true,
        opacity: 0.9
      })
    );
    ringMesh.scale.set(0.87, 1.09, 1);
    group.add(ringMesh);

    const label = customLabel ?? (slot === 'A' ? 'PORTAL A' : 'PORTAL B');
    const badgeSub = slot === 'A' ? 'WALK · SHOOT · THROW → B' : 'LINKED EXIT ↔ PORTAL A';
    const badgeMat = new THREE.SpriteMaterial({
      map: createPortalBadgeTexture(label, badgeSub, variant === 0 ? '#5ceeff' : '#ffb24a'),
      transparent: true,
      depthWrite: false
    });
    const badgeSprite = new THREE.Sprite(badgeMat);
    badgeSprite.position.set(0, radius * 1.42, 0);
    badgeSprite.scale.set(radius * 2.15, radius * 0.54, 1);
    group.add(badgeSprite);

    const sparkCount = 44;
    const sparkPositions = new Float32Array(sparkCount * 3);
    const sparkAngles = new Float32Array(sparkCount);
    const sparkRadii = new Float32Array(sparkCount);
    for (let i = 0; i < sparkCount; i++) {
      sparkAngles[i] = (i / sparkCount) * Math.PI * 2;
      sparkRadii[i] = radius * (0.86 + Math.random() * 0.22);
      sparkPositions[i * 3] = Math.cos(sparkAngles[i]) * sparkRadii[i] * 0.88;
      sparkPositions[i * 3 + 1] = Math.sin(sparkAngles[i]) * sparkRadii[i] * 1.1;
      sparkPositions[i * 3 + 2] = (Math.random() - 0.5) * 0.08;
    }
    const sparkGeo = new THREE.BufferGeometry();
    sparkGeo.setAttribute('position', new THREE.BufferAttribute(sparkPositions, 3));
    const sparkPoints = new THREE.Points(
      sparkGeo,
      new THREE.PointsMaterial({
        color: variant === 0 ? 0xa6f9ff : 0xffd28a,
        size: 0.048,
        transparent: true,
        opacity: 0.92,
        blending: THREE.AdditiveBlending,
        depthWrite: false
      })
    );
    group.add(sparkPoints);

    group.scale.setScalar(0.02);
    this.portalsGroup.add(group);
    this.anchors.anchorObject(group, 'portal', persistAnchor);

    const portal: SpatialPortal = {
      id,
      slot,
      label,
      group,
      position: placedPos,
      normal: norm,
      radius,
      interiorMat,
      ringMesh,
      badgeSprite,
      sparkPoints,
      sparkAngles,
      sparkRadii,
      openProgress: 0,
      targetScale: 1,
      tintVariant: variant,
      pulseBoost: 0.8
    };

    if (slot === 'A') this.portalA = portal;
    else this.portalB = portal;

    this.sound.playPortalOpen(placedPos);
    return group;
  }

  /**
   * Opens a paired Open-World Fast-Travel Rift directly in front of the player
   * linked straight to a discovered Place landmark!
   */
  public spawnFastTravelPair(
    entryPos: THREE.Vector3,
    entryNormal: THREE.Vector3,
    destPos: THREE.Vector3,
    destNormal: THREE.Vector3,
    placeName: string
  ): void {
    this.spawnPortal(entryPos, entryNormal, 1.35, false, 'A', `RIFT → ${placeName.toUpperCase()}`);
    this.spawnPortal(destPos, destNormal, 1.35, false, 'B', placeName.toUpperCase());
    this.playerTeleportCooldown = 0.45;
  }

  /**
   * PURPOSE 1: Walk / step through Portal A or B to instantaneously warp across
   * the open world (including up to the Floating Sky-Ruins Sanctuary!).
   */
  public checkPlayerTeleport(playerPos: THREE.Vector3, dt: number): PortalRedirectHit | null {
    if (this.playerTeleportCooldown > 0) {
      this.playerTeleportCooldown = Math.max(0, this.playerTeleportCooldown - dt);
      return null;
    }
    if (!this.portalA || !this.portalB) return null;

    const pairs: Array<[SpatialPortal, SpatialPortal]> = [
      [this.portalA, this.portalB],
      [this.portalB, this.portalA]
    ];

    for (const [entry, exit] of pairs) {
      if (entry.openProgress < 0.55 || exit.openProgress < 0.55) continue;
      const dx = playerPos.x - entry.position.x;
      const dy = playerPos.y - entry.position.y;
      const dz = playerPos.z - entry.position.z;
      const dist = Math.hypot(dx, dy * 0.65, dz);
      if (dist < Math.max(1.05, entry.radius * 0.95)) {
        this.playerTeleportCooldown = 1.25;
        entry.pulseBoost = 1.4;
        exit.pulseBoost = 1.4;
        this.sound.playPortalOpen(exit.position);
        const exitPos = exit.position.clone().addScaledVector(exit.normal, Math.max(2.6, exit.radius + 1.25));
        return {
          entrySlot: entry.slot,
          exitSlot: exit.slot,
          exitPos,
          exitNormal: exit.normal.clone(),
          exitLabel: exit.label
        };
      }
    }
    return null;
  }

  /**
   * PURPOSE 2: Redirect flying Pinch Blasts & Dismantle Wind Slashes that enter
   * Portal A cleanly out of Portal B (or vice-versa)!
   */
  public checkProjectileRedirect(
    pos: THREE.Vector3,
    extraRadius = 0.45
  ): PortalRedirectHit | null {
    if (!this.portalA || !this.portalB) return null;

    const pairs: Array<[SpatialPortal, SpatialPortal]> = [
      [this.portalA, this.portalB],
      [this.portalB, this.portalA]
    ];

    for (const [entry, exit] of pairs) {
      if (entry.openProgress < 0.35 || exit.openProgress < 0.35) continue;
      const dist = pos.distanceTo(entry.position);
      if (dist < entry.radius * 1.12 + extraRadius) {
        entry.pulseBoost = 1.25;
        exit.pulseBoost = 1.35;
        this.sound.playPortalOpen(exit.position);
        return {
          entrySlot: entry.slot,
          exitSlot: exit.slot,
          exitPos: exit.position.clone().addScaledVector(exit.normal, 0.5),
          exitNormal: exit.normal.clone(),
          exitLabel: exit.label
        };
      }
    }
    return null;
  }

  /**
   * PURPOSE 3: Vortex Debris / Prop / Character Transfer ("Portal Meteor Drop")!
   * Pulls nearby sliced buildings, barrels, crates, logs, and flying characters
   * into Portal A and launches them right out of Portal B!
   */
  public stepVortexBlockTransfer(blocks: PortalTransferableBlock[], dt: number): number {
    if (!this.portalA || !this.portalB) return 0;
    if (this.portalA.openProgress < 0.5 || this.portalB.openProgress < 0.5) return 0;

    let transferred = 0;
    const entry = this.portalA;
    const exit = this.portalB;

    for (let i = 0; i < blocks.length; i++) {
      const b = blocks[i];
      if (b.portalCooldown && b.portalCooldown > 0) {
        b.portalCooldown = Math.max(0, b.portalCooldown - dt);
        continue;
      }
      if (!b.isDynamic) continue;

      _v1.copy(entry.position).sub(b.mesh.position);
      const dist = _v1.length();
      if (dist > entry.radius + 3.2) continue;

      b.isSleeping = false;
      if (dist < Math.max(1.0, entry.radius * 0.92)) {
        // WARP BLOCK OUT OF PORTAL B!
        b.mesh.position
          .copy(exit.position)
          .addScaledVector(exit.normal, Math.max(1.1, exit.radius * 0.75))
          .add(new THREE.Vector3((Math.random() - 0.5) * 0.4, (Math.random() - 0.5) * 0.4, (Math.random() - 0.5) * 0.4));
        const launchSpeed = Math.max(8.5, Math.min(18, b.velocity.length() * 1.25));
        b.velocity.copy(exit.normal).multiplyScalar(launchSpeed).add(new THREE.Vector3(0, 2.2, 0));
        b.angularVelocity.set((Math.random() - 0.5) * 7, (Math.random() - 0.5) * 7, (Math.random() - 0.5) * 7);
        b.portalCooldown = 1.4;
        entry.pulseBoost = 1.0;
        exit.pulseBoost = 1.15;
        transferred++;
      } else {
        // Gentle gravitational pull drawing loose chunks into Portal A's vortex
        _v1.divideScalar(Math.max(0.1, dist));
        b.velocity.addScaledVector(_v1, dt * 11.5);
      }
    }
    return transferred;
  }

  public update(
    dt: number,
    elapsedTime: number,
    blackHolePos: THREE.Vector3 | null,
    blackHolePull = 0
  ): void {
    const active: Array<['A' | 'B', SpatialPortal | null]> = [
      ['A', this.portalA],
      ['B', this.portalB]
    ];

    for (const [slot, portal] of active) {
      if (!portal) continue;
      portal.openProgress = Math.min(1, portal.openProgress + dt * 2.8);
      portal.pulseBoost = Math.max(0, portal.pulseBoost - dt * 2.2);
      portal.interiorMat.uniforms.uTime.value = elapsedTime;
      portal.interiorMat.uniforms.uOpen.value = portal.openProgress;
      portal.interiorMat.uniforms.uPulse.value = portal.pulseBoost;

      const easeOut = 1 - Math.pow(1 - portal.openProgress, 3);
      if (blackHolePos && blackHolePull > 0) {
        portal.group.position.lerp(blackHolePos, Math.min(1, dt * 0.85 * blackHolePull));
        portal.position.copy(portal.group.position);
        portal.group.rotation.z += dt * 4.2;
        portal.targetScale = Math.max(0.02, portal.targetScale - dt * 0.32 * blackHolePull);
        portal.group.scale.setScalar(portal.targetScale);
        if (portal.targetScale <= 0.05) {
          this.disposePortal(portal);
          if (slot === 'A') this.portalA = null;
          else this.portalB = null;
          continue;
        }
      } else {
        portal.group.scale.setScalar(easeOut * portal.targetScale * (1 + portal.pulseBoost * 0.08));
      }

      const posAttr = portal.sparkPoints.geometry.attributes.position as THREE.BufferAttribute;
      for (let s = 0; s < portal.sparkAngles.length; s++) {
        portal.sparkAngles[s] += dt * (portal.tintVariant === 0 ? 2.1 : -2.1);
        const a = portal.sparkAngles[s];
        const r = portal.sparkRadii[s] + Math.sin(elapsedTime * 5 + s) * 0.03;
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
    const spriteMat = portal.badgeSprite.material as THREE.SpriteMaterial;
    spriteMat.map?.dispose();
    spriteMat.dispose();
    portal.sparkPoints.geometry.dispose();
    (portal.sparkPoints.material as THREE.Material).dispose();
  }

  public clearAll(): void {
    if (this.portalA) {
      this.disposePortal(this.portalA);
      this.portalA = null;
    }
    if (this.portalB) {
      this.disposePortal(this.portalB);
      this.portalB = null;
    }
    this.nextSlot = 'A';
    this.playerTeleportCooldown = 0;
  }
}
