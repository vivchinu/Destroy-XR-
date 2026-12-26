import * as THREE from 'three';

const MAX_LASER_BOLTS = 36;
const MAX_SMOKE_PUFFS = 72;

export interface WarHitResult {
  id: string;
  label: string;
  position: THREE.Vector3;
  destroyed: boolean;
  isBossSupport: boolean;
}

export interface WarCallbacks {
  onFighterCrash: (pos: THREE.Vector3, label: string) => void;
  onDropPodImpact: (pos: THREE.Vector3) => void;
  onTurbolaserSalvo?: (origin: THREE.Vector3) => void;
}

interface StarfighterUnit {
  id: string;
  faction: 'allied' | 'void';
  label: string;
  mesh: THREE.Group;
  hp: number;
  maxHp: number;
  state: 'flying' | 'crashing' | 'respawning';
  orbitRadius: number;
  orbitSpeed: number;
  orbitAngle: number;
  baseAlt: number;
  altAmp: number;
  centerX: number;
  centerZ: number;
  vel: THREE.Vector3;
  fireCooldown: number;
  respawnTimer: number;
  smokeTimer: number;
  hitRadius: number;
  isLowSkirmisher: boolean;
}

interface LaserBolt {
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  age: number;
  maxAge: number;
  scale: number;
  isCapitalBeam: boolean;
}

interface DropPodUnit {
  active: boolean;
  mesh: THREE.Group;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  targetPos: THREE.Vector3;
}

interface SmokeSlot {
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  age: number;
  maxAge: number;
  scale: number;
}

const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _scale = new THREE.Vector3();
const _mat4 = new THREE.Matrix4();
const _up = new THREE.Vector3(0, 1, 0);
const _zeroPos = new THREE.Vector3(0, -120, 0);
const _zeroScale = new THREE.Vector3(0, 0, 0);

/**
 * Live Overhead & Low-Altitude Intergalactic War System:
 * - 2 colossal orbiting Capital Mothership Dreadnoughts (Allied Solar Cruiser
 *   "Valkyrie" vs. Obsidian Void Dreadnought "Oblivion") trading emerald/cyan
 *   and crimson turbolaser salvos across the clouds!
 * - 14 animated dogfighting Starfighters & swooping Alien Interceptor Drones
 *   that players can shoot down, slice in half, or swat with hurled debris!
 * - Periodic flaming Orbital Drop-Pods slamming down from orbit to deploy
 *   low-altitude hovering Skirmisher Drones across the open world!
 */
export class IntergalacticWarSystem {
  public readonly warGroup = new THREE.Group();

  private alliedCruiser: THREE.Group;
  private voidDreadnought: THREE.Group;
  private fighters: StarfighterUnit[] = [];
  private dropPods: DropPodUnit[] = [];

  private laserInst: THREE.InstancedMesh;
  private lasers: LaserBolt[] = [];
  private laserCursor = 0;

  private smokeInst: THREE.InstancedMesh;
  private smokes: SmokeSlot[] = [];
  private smokeCursor = 0;

  private capitalSalvoTimer = 1.4;
  private dropPodTimer = 11.0;
  private outlineMat: THREE.MeshBasicMaterial;
  private idCounter = 0;

  constructor(scene: THREE.Scene) {
    this.warGroup.name = 'DestroyXR_IntergalacticWar';
    this.outlineMat = new THREE.MeshBasicMaterial({ color: 0x0e131e, side: THREE.BackSide });

    // 1. Two Massive Orbiting Capital Ships visible overhead across all 6 Domains!
    this.alliedCruiser = this.buildAlliedCruiser();
    this.alliedCruiser.position.set(-46, 52, -52);
    this.warGroup.add(this.alliedCruiser);

    this.voidDreadnought = this.buildVoidDreadnought();
    this.voidDreadnought.position.set(44, 56, -44);
    this.warGroup.add(this.voidDreadnought);

    // 2. GPU-Instanced Turbolaser & Starfighter Plasma Bolts (1 draw call!)
    const boltGeo = new THREE.CylinderGeometry(0.16, 0.16, 1.0, 6);
    const boltMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    });
    this.laserInst = new THREE.InstancedMesh(boltGeo, boltMat, MAX_LASER_BOLTS);
    this.laserInst.frustumCulled = false;
    for (let i = 0; i < MAX_LASER_BOLTS; i++) {
      this.lasers.push({
        active: false,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        age: 0,
        maxAge: 2,
        scale: 1,
        isCapitalBeam: false
      });
      this.laserInst.setColorAt(i, new THREE.Color(0x52f2ff));
      this.hideInst(this.laserInst, i);
    }
    this.laserInst.instanceMatrix.needsUpdate = true;
    if (this.laserInst.instanceColor) this.laserInst.instanceColor.needsUpdate = true;
    this.warGroup.add(this.laserInst);

    // 3. GPU-Instanced Crashing Fighter Smoke & Flame Puffs (1 draw call!)
    const smokeGeo = new THREE.DodecahedronGeometry(0.45, 0);
    const smokeMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.85 });
    this.smokeInst = new THREE.InstancedMesh(smokeGeo, smokeMat, MAX_SMOKE_PUFFS);
    this.smokeInst.frustumCulled = false;
    for (let i = 0; i < MAX_SMOKE_PUFFS; i++) {
      this.smokes.push({
        active: false,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        age: 0,
        maxAge: 1.5,
        scale: 1
      });
      this.smokeInst.setColorAt(i, new THREE.Color(i % 3 === 0 ? 0xff6228 : 0x262b38));
      this.hideInst(this.smokeInst, i);
    }
    this.smokeInst.instanceMatrix.needsUpdate = true;
    if (this.smokeInst.instanceColor) this.smokeInst.instanceColor.needsUpdate = true;
    this.warGroup.add(this.smokeInst);

    // 4. Spawn 14 Dogfighting Starfighters + Low-Flying Interactive Alien Interceptors
    this.spawnInitialSquadrons();

    // 5. Pool 3 Orbital Drop-Pods
    for (let i = 0; i < 3; i++) {
      const podMesh = this.buildDropPodMesh();
      podMesh.visible = false;
      this.warGroup.add(podMesh);
      this.dropPods.push({
        active: false,
        mesh: podMesh,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        targetPos: new THREE.Vector3()
      });
    }

    scene.add(this.warGroup);
  }

  private addOutline(mesh: THREE.Mesh, pad = 1.05): THREE.Mesh {
    const out = new THREE.Mesh(mesh.geometry, this.outlineMat);
    out.scale.setScalar(pad);
    mesh.add(out);
    return mesh;
  }

  private buildAlliedCruiser(): THREE.Group {
    const g = new THREE.Group();
    const hullMat = new THREE.MeshLambertMaterial({ color: 0xe8f2ff, emissive: 0x1a2842, emissiveIntensity: 0.35 });
    const blueMat = new THREE.MeshLambertMaterial({ color: 0x2a66c4, emissive: 0x0d2148, emissiveIntensity: 0.4 });
    const glowMat = new THREE.MeshBasicMaterial({ color: 0x52f2ff });

    const body = this.addOutline(new THREE.Mesh(new THREE.BoxGeometry(6.5, 3.4, 24), hullMat), 1.04);
    const prow = this.addOutline(new THREE.Mesh(new THREE.ConeGeometry(4.2, 10, 4), hullMat), 1.04);
    prow.rotation.x = Math.PI / 2;
    prow.rotation.z = Math.PI / 4;
    prow.position.set(0, 0, 16);

    const bridge = this.addOutline(new THREE.Mesh(new THREE.BoxGeometry(4.2, 3.6, 5.5), blueMat), 1.05);
    bridge.position.set(0, 3.2, -3.5);

    const wingL = this.addOutline(new THREE.Mesh(new THREE.BoxGeometry(11.5, 1.1, 8.5), blueMat), 1.04);
    wingL.position.set(-7.5, -0.3, -2);
    const wingR = wingL.clone();
    wingR.position.x = 7.5;

    const thruster1 = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 1.8, 2.2, 10), glowMat);
    thruster1.rotation.x = Math.PI / 2;
    thruster1.position.set(-2.2, 0, -12.6);
    const thruster2 = thruster1.clone();
    thruster2.position.x = 2.2;

    g.add(body, prow, bridge, wingL, wingR, thruster1, thruster2);
    return g;
  }

  private buildVoidDreadnought(): THREE.Group {
    const g = new THREE.Group();
    const darkMat = new THREE.MeshLambertMaterial({ color: 0x251e34, emissive: 0x180a1c, emissiveIntensity: 0.45 });
    const trimMat = new THREE.MeshLambertMaterial({ color: 0x52213d, emissive: 0x26091a, emissiveIntensity: 0.4 });
    const redGlow = new THREE.MeshBasicMaterial({ color: 0xff285a });

    const core = this.addOutline(new THREE.Mesh(new THREE.OctahedronGeometry(7.2, 0), darkMat), 1.04);
    core.scale.set(1.15, 0.55, 2.3);

    const prongL = this.addOutline(new THREE.Mesh(new THREE.BoxGeometry(2.6, 2.0, 18), trimMat), 1.04);
    prongL.position.set(-5.2, 0.2, 11.5);
    const prongR = prongL.clone();
    prongR.position.x = 5.2;

    const eyeCore = new THREE.Mesh(new THREE.SphereGeometry(2.8, 12, 10), redGlow);
    eyeCore.position.set(0, 0.5, 9.5);

    const spine = this.addOutline(new THREE.Mesh(new THREE.ConeGeometry(3.4, 12, 5), trimMat), 1.05);
    spine.position.set(0, 5.2, -3);

    g.add(core, prongL, prongR, eyeCore, spine);
    return g;
  }

  private buildStarfighterMesh(faction: 'allied' | 'void', isDrone = false): THREE.Group {
    const g = new THREE.Group();
    const isAllied = faction === 'allied';
    const bodyMat = new THREE.MeshLambertMaterial({
      color: isAllied ? 0xe8f3ff : 0x2b2038,
      emissive: isAllied ? 0x162b4d : 0x260814,
      emissiveIntensity: 0.4
    });
    const accentMat = new THREE.MeshBasicMaterial({
      color: isAllied ? 0x4df0ff : 0xff285a
    });

    if (isDrone) {
      // Hovering Alien Skirmisher Drone (super readable & crisp at low altitude!)
      const hull = this.addOutline(new THREE.Mesh(new THREE.OctahedronGeometry(0.95, 0), bodyMat), 1.08);
      hull.scale.set(1.2, 0.72, 1.35);
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.42, 8, 8), accentMat);
      eye.position.set(0, 0, 0.78);
      const wingRing = new THREE.Mesh(new THREE.TorusGeometry(1.28, 0.1, 6, 12), accentMat);
      wingRing.rotation.x = Math.PI / 2;
      g.add(hull, eye, wingRing);
      return g;
    }

    const fuselage = this.addOutline(new THREE.Mesh(new THREE.ConeGeometry(0.68, 3.2, 5), bodyMat), 1.07);
    fuselage.rotation.x = Math.PI / 2;

    const wings = this.addOutline(
      new THREE.Mesh(new THREE.BoxGeometry(isAllied ? 3.8 : 3.2, 0.16, 1.15), bodyMat),
      1.07
    );
    wings.position.set(0, 0, -0.35);

    const engine = new THREE.Mesh(new THREE.SphereGeometry(0.42, 8, 8), accentMat);
    engine.position.set(0, 0, -1.65);

    g.add(fuselage, wings, engine);
    return g;
  }

  private buildDropPodMesh(): THREE.Group {
    const g = new THREE.Group();
    const hull = this.addOutline(
      new THREE.Mesh(
        new THREE.ConeGeometry(0.95, 2.4, 6),
        new THREE.MeshLambertMaterial({ color: 0x2a2038, emissive: 0x3b1224, emissiveIntensity: 0.5 })
      ),
      1.06
    );
    hull.rotation.x = Math.PI;
    const flame = new THREE.Mesh(
      new THREE.ConeGeometry(0.75, 2.8, 6),
      new THREE.MeshBasicMaterial({ color: 0xff5a28, transparent: true, opacity: 0.88 })
    );
    flame.position.y = 2.0;
    g.add(hull, flame);
    return g;
  }

  private spawnInitialSquadrons(): void {
    // 6 Allied + 6 Void high/mid dogfighters + 2 low-altitude interactive Void Skirmisher Drones!
    for (let i = 0; i < 14; i++) {
      const isLow = i >= 12;
      const faction: 'allied' | 'void' = isLow ? 'void' : i % 2 === 0 ? 'allied' : 'void';
      const mesh = this.buildStarfighterMesh(faction, isLow);
      this.warGroup.add(mesh);

      const angle = (i / 14) * Math.PI * 2;
      const orbitRadius = isLow ? 13 + (i - 12) * 8 : 22 + (i % 5) * 9;
      const baseAlt = isLow ? 4.4 + (i - 12) * 1.4 : 15 + (i % 4) * 7;

      this.fighters.push({
        id: `war-unit-${++this.idCounter}`,
        faction,
        label: isLow
          ? 'Void Skirmisher Drone'
          : faction === 'allied'
            ? 'Allied Starfighter'
            : 'Void Interceptor',
        mesh,
        hp: isLow ? 100 : 80,
        maxHp: isLow ? 100 : 80,
        state: 'flying',
        orbitRadius,
        orbitSpeed: (faction === 'allied' ? 1 : -1) * (isLow ? 0.42 : 0.32 + (i % 3) * 0.1),
        orbitAngle: angle,
        baseAlt,
        altAmp: isLow ? 0.9 : 3.2,
        centerX: isLow ? (i === 12 ? -5 : 18) : (i % 3 - 1) * 12,
        centerZ: isLow ? (i === 12 ? -14 : 12) : -16 + (i % 2) * 12,
        vel: new THREE.Vector3(),
        fireCooldown: 0.8 + Math.random() * 2.4,
        respawnTimer: 0,
        smokeTimer: 0,
        hitRadius: isLow ? 1.85 : 2.6,
        isLowSkirmisher: isLow
      });
    }
  }

  public setVisible(visible: boolean): void {
    this.warGroup.visible = visible;
  }

  /** Launches a dramatic flaming Orbital Drop-Pod down into the open world! */
  public launchDropPod(targetPos: THREE.Vector3): void {
    const pod = this.dropPods.find((p) => !p.active);
    if (!pod) return;
    pod.active = true;
    pod.targetPos.copy(targetPos);
    pod.pos.set(targetPos.x + (Math.random() - 0.5) * 18, 56, targetPos.z - 16);
    pod.vel.copy(targetPos).sub(pod.pos).normalize().multiplyScalar(28);
    pod.mesh.position.copy(pod.pos);
    pod.mesh.lookAt(targetPos);
    pod.mesh.visible = true;
  }

  private fireLaser(origin: THREE.Vector3, dir: THREE.Vector3, speed: number, colorHex: number, scale: number, isCapitalBeam = false): void {
    const idx = this.laserCursor;
    this.laserCursor = (this.laserCursor + 1) % MAX_LASER_BOLTS;
    const b = this.lasers[idx];
    b.active = true;
    b.pos.copy(origin);
    b.vel.copy(dir).normalize().multiplyScalar(speed);
    b.age = 0;
    b.maxAge = isCapitalBeam ? 2.6 : 1.5;
    b.scale = scale;
    b.isCapitalBeam = isCapitalBeam;
    this.laserInst.setColorAt(idx, new THREE.Color(colorHex));
    if (this.laserInst.instanceColor) this.laserInst.instanceColor.needsUpdate = true;
  }

  private spawnSmoke(pos: THREE.Vector3, scale = 1.0): void {
    const idx = this.smokeCursor;
    this.smokeCursor = (this.smokeCursor + 1) % MAX_SMOKE_PUFFS;
    const s = this.smokes[idx];
    s.active = true;
    s.pos.copy(pos);
    s.vel.set((Math.random() - 0.5) * 2.5, 1.2 + Math.random() * 1.8, (Math.random() - 0.5) * 2.5);
    s.age = 0;
    s.maxAge = 1.2 + Math.random() * 0.7;
    s.scale = scale;
  }

  private hideInst(inst: THREE.InstancedMesh, idx: number): void {
    _quat.identity();
    _mat4.compose(_zeroPos, _quat, _zeroScale);
    inst.setMatrixAt(idx, _mat4);
  }

  /** Checks if a ray (Pinch Blast / Aim Reticle / Slash) hits a flying Enemy Interceptor or Drone! */
  public raycastEnemy(origin: THREE.Vector3, direction: THREE.Vector3, maxDist = 95): WarHitResult | null {
    if (!this.warGroup.visible) return null;
    _v1.copy(direction).normalize();
    let best: StarfighterUnit | null = null;
    let bestT = maxDist;

    for (let i = 0; i < this.fighters.length; i++) {
      const f = this.fighters[i];
      if (f.state !== 'flying' || f.faction !== 'void') continue;
      _v2.copy(f.mesh.position).sub(origin);
      const t = _v2.dot(_v1);
      if (t < 1.0 || t > bestT) continue;
      _v3.copy(origin).addScaledVector(_v1, t);
      const perpDistSq = _v3.distanceToSquared(f.mesh.position);
      const r = f.hitRadius * 1.35;
      if (perpDistSq <= r * r) {
        bestT = t;
        best = f;
      }
    }

    if (!best) return null;
    return {
      id: best.id,
      label: best.label,
      position: best.mesh.position.clone(),
      destroyed: false,
      isBossSupport: best.isLowSkirmisher
    };
  }

  /** Applies damage to any Void Starfighter or Skirmisher Drone within `radius` of `point`! */
  public damageEnemiesNear(point: THREE.Vector3, radius: number, damage = 120): WarHitResult[] {
    if (!this.warGroup.visible) return [];
    const results: WarHitResult[] = [];
    for (let i = 0; i < this.fighters.length; i++) {
      const f = this.fighters[i];
      if (f.state !== 'flying' || f.faction !== 'void') continue;
      const dist = f.mesh.position.distanceTo(point);
      if (dist <= radius + f.hitRadius) {
        f.hp -= damage;
        const destroyed = f.hp <= 0;
        if (destroyed) {
          this.triggerFighterCrash(f);
        }
        results.push({
          id: f.id,
          label: f.label,
          position: f.mesh.position.clone(),
          destroyed,
          isBossSupport: f.isLowSkirmisher
        });
      }
    }
    return results;
  }

  private triggerFighterCrash(f: StarfighterUnit): void {
    f.state = 'crashing';
    f.vel.set((Math.random() - 0.5) * 9, -7.5, (Math.random() - 0.5) * 9);
    for (let k = 0; k < 4; k++) {
      this.spawnSmoke(f.mesh.position, 1.35);
    }
  }

  public update(dt: number, elapsedTime: number, callbacks: WarCallbacks): void {
    if (!this.warGroup.visible) return;

    // 1. Slowly orbit the 2 colossal Capital Dreadnoughts across the sky!
    const shipOrbit = elapsedTime * 0.032;
    this.alliedCruiser.position.set(
      Math.cos(shipOrbit + 2.4) * 58,
      50 + Math.sin(elapsedTime * 0.4) * 2.2,
      -26 + Math.sin(shipOrbit + 2.4) * 44
    );
    this.alliedCruiser.lookAt(this.voidDreadnought.position);

    this.voidDreadnought.position.set(
      Math.cos(shipOrbit - 0.7) * 58,
      54 + Math.cos(elapsedTime * 0.35) * 2.4,
      -24 + Math.sin(shipOrbit - 0.7) * 44
    );
    this.voidDreadnought.lookAt(this.alliedCruiser.position);

    // Capital ship turbolaser broadsides across the clouds!
    this.capitalSalvoTimer -= dt;
    if (this.capitalSalvoTimer <= 0) {
      this.capitalSalvoTimer = 0.85 + Math.random() * 0.9;
      const alliedFires = Math.random() > 0.48;
      const from = alliedFires ? this.alliedCruiser.position : this.voidDreadnought.position;
      const to = alliedFires ? this.voidDreadnought.position : this.alliedCruiser.position;
      _v1.copy(to).sub(from);
      _v1.x += (Math.random() - 0.5) * 14;
      _v1.y += (Math.random() - 0.5) * 8;
      _v1.z += (Math.random() - 0.5) * 14;
      this.fireLaser(from, _v1, 72, alliedFires ? 0x42ffd8 : 0xff285a, 7.5, true);
    }

    // Periodic Orbital Drop-Pod streaking down from the Void Dreadnought!
    this.dropPodTimer -= dt;
    if (this.dropPodTimer <= 0) {
      this.dropPodTimer = 18 + Math.random() * 10;
      const a = Math.random() * Math.PI * 2;
      const r = 14 + Math.random() * 24;
      this.launchDropPod(new THREE.Vector3(Math.cos(a) * r, 0.2, -10 + Math.sin(a) * r));
    }

    // 2. Step Dogfighting Starfighters & Crashing Wrecks!
    for (let i = 0; i < this.fighters.length; i++) {
      const f = this.fighters[i];
      if (f.state === 'respawning') {
        f.respawnTimer -= dt;
        if (f.respawnTimer <= 0) {
          f.state = 'flying';
          f.hp = f.maxHp;
          f.mesh.visible = true;
          f.mesh.rotation.set(0, 0, 0);
        }
        continue;
      }

      if (f.state === 'crashing') {
        f.vel.y -= 9.5 * dt;
        f.mesh.position.addScaledVector(f.vel, dt);
        f.mesh.rotation.x += dt * 5.5;
        f.mesh.rotation.z += dt * 7.2;
        f.smokeTimer -= dt;
        if (f.smokeTimer <= 0) {
          f.smokeTimer = 0.06;
          this.spawnSmoke(f.mesh.position, 1.15);
        }
        if (f.mesh.position.y <= 0.6) {
          const crashPos = f.mesh.position.clone();
          crashPos.y = 0.5;
          f.state = 'respawning';
          f.respawnTimer = 11.5;
          f.mesh.visible = false;
          callbacks.onFighterCrash(crashPos, f.label);
        }
        continue;
      }

      // Smooth banking dogfight trajectory
      f.orbitAngle += f.orbitSpeed * dt;
      const nx = f.centerX + Math.cos(f.orbitAngle) * f.orbitRadius;
      const nz = f.centerZ + Math.sin(f.orbitAngle * (f.isLowSkirmisher ? 1.0 : 1.15)) * f.orbitRadius;
      const ny = f.baseAlt + Math.sin(elapsedTime * 1.4 + i * 1.7) * f.altAmp;

      _v1.set(nx, ny, nz).sub(f.mesh.position);
      if (_v1.lengthSq() > 0.0001) {
        _v2.copy(f.mesh.position).add(_v1);
        f.mesh.lookAt(_v2);
        f.mesh.rotateZ(f.orbitSpeed > 0 ? -0.45 : 0.45);
      }
      f.mesh.position.set(nx, ny, nz);

      // Periodic dogfight tracer laser fire!
      f.fireCooldown -= dt;
      if (f.fireCooldown <= 0) {
        f.fireCooldown = 1.4 + Math.random() * 2.2;
        _v1.set(0, 0, 1).applyQuaternion(f.mesh.quaternion).normalize();
        this.fireLaser(
          f.mesh.position,
          _v1,
          56,
          f.faction === 'allied' ? 0x52f2ff : 0xff3060,
          3.4,
          false
        );
      }
    }

    // 3. Step Orbital Drop-Pods
    for (let i = 0; i < this.dropPods.length; i++) {
      const pod = this.dropPods[i];
      if (!pod.active) continue;
      pod.pos.addScaledVector(pod.vel, dt);
      pod.mesh.position.copy(pod.pos);
      if (Math.random() < 0.6) {
        this.spawnSmoke(pod.pos, 1.0);
      }
      if (pod.pos.y <= 0.6) {
        pod.active = false;
        pod.mesh.visible = false;
        callbacks.onDropPodImpact(new THREE.Vector3(pod.pos.x, 0.4, pod.pos.z));
      }
    }

    // 4. Step GPU-instanced Turbolasers
    let laserDirty = false;
    for (let i = 0; i < MAX_LASER_BOLTS; i++) {
      const b = this.lasers[i];
      if (!b.active) continue;
      laserDirty = true;
      b.age += dt;
      if (b.age >= b.maxAge) {
        b.active = false;
        this.hideInst(this.laserInst, i);
      } else {
        b.pos.addScaledVector(b.vel, dt);
        _v1.copy(b.vel).normalize();
        _quat.setFromUnitVectors(_up, _v1);
        _scale.set(b.isCapitalBeam ? 2.4 : 0.9, b.scale, b.isCapitalBeam ? 2.4 : 0.9);
        _mat4.compose(b.pos, _quat, _scale);
        this.laserInst.setMatrixAt(i, _mat4);
      }
    }
    if (laserDirty) this.laserInst.instanceMatrix.needsUpdate = true;

    // 5. Step GPU-instanced Smoke & Flame Trails
    let smokeDirty = false;
    for (let i = 0; i < MAX_SMOKE_PUFFS; i++) {
      const s = this.smokes[i];
      if (!s.active) continue;
      smokeDirty = true;
      s.age += dt;
      if (s.age >= s.maxAge) {
        s.active = false;
        this.hideInst(this.smokeInst, i);
      } else {
        s.pos.addScaledVector(s.vel, dt);
        const t = s.age / s.maxAge;
        const sc = s.scale * (0.6 + t * 1.4) * (1 - t * 0.75);
        _quat.identity();
        _scale.setScalar(Math.max(0.01, sc));
        _mat4.compose(s.pos, _quat, _scale);
        this.smokeInst.setMatrixAt(i, _mat4);
      }
    }
    if (smokeDirty) this.smokeInst.instanceMatrix.needsUpdate = true;
  }
}
