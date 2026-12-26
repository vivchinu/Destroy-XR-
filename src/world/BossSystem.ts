import * as THREE from 'three';

export interface BossHudSnapshot {
  engaged: boolean;
  alive: boolean;
  name: string;
  subtitle: string;
  hp: number;
  maxHp: number;
  phase: 1 | 2 | 3;
  shieldsLeft: number;
  staggered: boolean;
}

export interface BossDamageResult {
  hit: boolean;
  damage: number;
  partLabel: string;
  isCrit: boolean;
  isPortalAmbush: boolean;
  partDetached: boolean;
  defeatedNow: boolean;
  hitPoint: THREE.Vector3;
}

export interface BossCallbacks {
  onPartDetached: (mesh: THREE.Mesh, label: string, velocity: THREE.Vector3, radius: number, isExplosive: boolean) => void;
  onMeteorLaunched: (mesh: THREE.Mesh, velocity: THREE.Vector3) => void;
  onBeamSweep: (origin: THREE.Vector3, targetPoint: THREE.Vector3) => void;
  onPhaseChange: (phase: 1 | 2 | 3, message: string) => void;
  onBossDefeated: (center: THREE.Vector3) => void;
  onBossStatusChange: (snap: BossHudSnapshot) => void;
}

interface BossPart {
  id: string;
  label: string;
  mesh: THREE.Mesh;
  kind: 'shield' | 'cannon' | 'core' | 'body';
  hp: number;
  detached: boolean;
  radius: number;
}

const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _worldPos = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);
const _q = new THREE.Quaternion();

/**
 * Multi-Phase Open-World Boss Fight: **KRONOS-IX · INTERGALACTIC WAR TITAN**
 * Stationed inside Domain V · Intergalactic Warfront Crater (`(24, 0, 18)`).
 * - Destructible orbiting Aegis Shield Plates & Shoulder Cannons that physically
 *   sever into grab-able, sliceable physics blocks when struck!
 * - Glowing Plasma Reactor Core weak point (1.5× Crit), Portal Ambush (2.5× Crit!),
 *   and Counterable Plasma Meteors that players can Force-Grab & hurl back!
 */
export class BossSystem {
  public readonly bossGroup = new THREE.Group();
  public readonly arenaCenter = new THREE.Vector3(24, 0, 18);

  private titanRoot = new THREE.Group();
  private shieldOrbitGroup = new THREE.Group();
  private leftArmPivot = new THREE.Group();
  private rightArmPivot = new THREE.Group();
  private overdriveAura: THREE.Mesh;
  private beamMesh: THREE.Mesh;
  private coreMat: THREE.MeshBasicMaterial;
  private armorMat: THREE.MeshLambertMaterial;
  private outlineMat: THREE.MeshBasicMaterial;

  private parts: BossPart[] = [];
  private hp = 2400;
  private readonly maxHp = 2400;
  private phase: 1 | 2 | 3 = 1;
  private alive = true;
  private engaged = false;
  private flashTimer = 0;
  private staggerTimer = 0;
  private attackCooldown = 3.5;
  private beamActiveTimer = 0;
  private beamAngle = 0;
  private deathTimer = 0;
  private lastHudBroadcast = -1;

  constructor(scene: THREE.Scene) {
    this.bossGroup.name = 'DestroyXR_KronosIXBoss';
    this.outlineMat = new THREE.MeshBasicMaterial({ color: 0x0b0e18, side: THREE.BackSide });
    this.armorMat = new THREE.MeshLambertMaterial({
      color: 0x261f38,
      emissive: 0x160a22,
      emissiveIntensity: 0.45
    });
    this.coreMat = new THREE.MeshBasicMaterial({ color: 0xff285a });

    this.overdriveAura = new THREE.Mesh(
      new THREE.IcosahedronGeometry(5.6, 1),
      new THREE.MeshBasicMaterial({
        color: 0xff2458,
        wireframe: true,
        transparent: true,
        opacity: 0.0,
        blending: THREE.AdditiveBlending,
        depthWrite: false
      })
    );
    this.overdriveAura.position.set(0, 4.8, 0);

    // Sweeping Crimson Orbital Laser Beam
    const beamGeo = new THREE.CylinderGeometry(0.28, 0.52, 1.0, 10, 1, true);
    beamGeo.translate(0, 0.5, 0);
    this.beamMesh = new THREE.Mesh(
      beamGeo,
      new THREE.MeshBasicMaterial({
        color: 0xff2456,
        transparent: true,
        opacity: 0.85,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        depthWrite: false
      })
    );
    this.beamMesh.visible = false;

    this.bossGroup.position.copy(this.arenaCenter);
    this.bossGroup.add(this.titanRoot, this.beamMesh);
    this.buildTitanRig();
    scene.add(this.bossGroup);
  }

  private withOutline(mesh: THREE.Mesh, pad = 1.05): THREE.Mesh {
    const out = new THREE.Mesh(mesh.geometry, this.outlineMat);
    out.scale.setScalar(pad);
    mesh.add(out);
    return mesh;
  }

  private buildTitanRig(): void {
    while (this.titanRoot.children.length > 0) {
      this.titanRoot.remove(this.titanRoot.children[0]);
    }
    this.parts = [];

    const trimMat = new THREE.MeshLambertMaterial({
      color: 0x6b1d3c,
      emissive: 0x2a0818,
      emissiveIntensity: 0.5
    });
    const shieldMat = new THREE.MeshLambertMaterial({
      color: 0x3b4868,
      emissive: 0x152548,
      emissiveIntensity: 0.5
    });
    const cyanGlow = new THREE.MeshBasicMaterial({ color: 0x54f2ff });

    // 1. Towering Armored Legs + Pelvis (base stability)
    const legGeo = new THREE.BoxGeometry(1.15, 3.2, 1.35);
    const legL = this.withOutline(new THREE.Mesh(legGeo, this.armorMat), 1.05);
    legL.position.set(-1.35, 1.6, 0);
    const legR = this.withOutline(new THREE.Mesh(legGeo, this.armorMat), 1.05);
    legR.position.set(1.35, 1.6, 0);
    const pelvis = this.withOutline(new THREE.Mesh(new THREE.BoxGeometry(3.4, 1.0, 1.8), trimMat), 1.05);
    pelvis.position.set(0, 3.3, 0);
    this.titanRoot.add(legL, legR, pelvis);

    // 2. Massive Armored Torso Chassis (main hit target)
    const torso = this.withOutline(new THREE.Mesh(new THREE.BoxGeometry(4.2, 3.3, 2.5), this.armorMat), 1.05);
    torso.position.set(0, 5.4, 0);
    this.titanRoot.add(torso);
    this.parts.push({
      id: 'torso',
      label: 'Kronos-IX Armored Chassis',
      mesh: torso,
      kind: 'body',
      hp: 9999,
      detached: false,
      radius: 2.6
    });

    // 3. Glowing Pulsing Plasma Reactor Core (1.5× CRITICAL WEAK POINT!)
    const core = new THREE.Mesh(new THREE.OctahedronGeometry(1.08, 1), this.coreMat);
    core.position.set(0, 5.45, 1.48);
    this.titanRoot.add(core);
    this.parts.push({
      id: 'core',
      label: 'Kronos-IX Plasma Reactor Core',
      mesh: core,
      kind: 'core',
      hp: 9999,
      detached: false,
      radius: 1.35
    });

    // 4. Sculpted Horned Titan Head + Glowing Crimson Visor
    const head = this.withOutline(new THREE.Mesh(new THREE.OctahedronGeometry(1.15, 0), trimMat), 1.06);
    head.scale.set(1.0, 1.15, 1.05);
    head.position.set(0, 7.85, 0.15);
    const visor = new THREE.Mesh(new THREE.BoxGeometry(1.55, 0.34, 0.55), cyanGlow);
    visor.position.set(0, 0.08, 0.85);
    const hornL = this.withOutline(new THREE.Mesh(new THREE.ConeGeometry(0.28, 1.6, 5), this.armorMat), 1.06);
    hornL.position.set(-0.95, 0.95, 0);
    hornL.rotation.z = 0.45;
    const hornR = hornL.clone();
    hornR.position.x = 0.95;
    hornR.rotation.z = -0.45;
    head.add(visor, hornL, hornR);
    this.titanRoot.add(head);

    // 5. Articulated Swinging Titan Arms
    this.leftArmPivot = new THREE.Group();
    this.leftArmPivot.position.set(-2.95, 6.4, 0);
    const armMeshL = this.withOutline(new THREE.Mesh(new THREE.BoxGeometry(1.1, 3.6, 1.2), this.armorMat), 1.05);
    armMeshL.position.set(0, -1.6, 0.3);
    const clawL = new THREE.Mesh(new THREE.OctahedronGeometry(0.72, 0), this.coreMat);
    clawL.position.set(0, -3.55, 0.45);
    this.leftArmPivot.add(armMeshL, clawL);

    this.rightArmPivot = new THREE.Group();
    this.rightArmPivot.position.set(2.95, 6.4, 0);
    const armMeshR = this.withOutline(new THREE.Mesh(new THREE.BoxGeometry(1.1, 3.6, 1.2), this.armorMat), 1.05);
    armMeshR.position.set(0, -1.6, 0.3);
    const clawR = new THREE.Mesh(new THREE.OctahedronGeometry(0.72, 0), this.coreMat);
    clawR.position.set(0, -3.55, 0.45);
    this.rightArmPivot.add(armMeshR, clawR);

    this.titanRoot.add(this.leftArmPivot, this.rightArmPivot);

    // 6. 2 Destructible Sliceable Shoulder Plasma Cannons!
    ([-1, 1] as const).forEach((side, idx) => {
      const cannon = this.withOutline(
        new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.58, 2.3, 8), trimMat),
        1.06
      );
      cannon.rotation.x = Math.PI / 2;
      cannon.position.set(side * 2.4, 7.6, 0.75);
      const muzzle = new THREE.Mesh(new THREE.SphereGeometry(0.44, 8, 8), this.coreMat);
      muzzle.position.set(0, 1.15, 0);
      cannon.add(muzzle);
      this.titanRoot.add(cannon);
      this.parts.push({
        id: `cannon-${idx}`,
        label: side < 0 ? 'Left Shoulder Cannon' : 'Right Shoulder Cannon',
        mesh: cannon,
        kind: 'cannon',
        hp: 220,
        detached: false,
        radius: 1.35
      });
    });

    // 7. 3 Orbiting Destructible Sliceable Aegis Shield Plates!
    this.shieldOrbitGroup = new THREE.Group();
    this.shieldOrbitGroup.position.set(0, 5.1, 0);
    for (let i = 0; i < 3; i++) {
      const ang = (i / 3) * Math.PI * 2;
      const plate = this.withOutline(
        new THREE.Mesh(new THREE.BoxGeometry(2.3, 2.9, 0.38), shieldMat),
        1.06
      );
      const trim = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.25, 0.46), cyanGlow);
      plate.add(trim);
      plate.position.set(Math.cos(ang) * 4.2, 0, Math.sin(ang) * 4.2);
      plate.lookAt(0, 0, 0);
      this.shieldOrbitGroup.add(plate);
      this.parts.push({
        id: `shield-${i}`,
        label: `Aegis Shield Plate ${i + 1}`,
        mesh: plate,
        kind: 'shield',
        hp: 160,
        detached: false,
        radius: 1.65
      });
    }
    this.titanRoot.add(this.shieldOrbitGroup, this.overdriveAura);
  }

  public setVisible(visible: boolean): void {
    this.bossGroup.visible = visible;
  }

  public setArenaPosition(pos: THREE.Vector3): void {
    this.arenaCenter.copy(pos);
    this.bossGroup.position.copy(pos);
  }

  public isAlive(): boolean {
    return this.alive;
  }

  public isEngaged(): boolean {
    return this.engaged;
  }

  public engageBoss(): void {
    this.engaged = true;
  }

  public getSnapshot(): BossHudSnapshot {
    const shieldsLeft = this.parts.filter((p) => p.kind === 'shield' && !p.detached).length;
    return {
      engaged: this.engaged,
      alive: this.alive,
      name: 'KRONOS-IX · INTERGALACTIC WAR TITAN',
      subtitle: !this.alive
        ? 'DEFEATED · DOMAIN V LIBERATED!'
        : this.staggeredText(shieldsLeft),
      hp: Math.max(0, Math.round(this.hp)),
      maxHp: this.maxHp,
      phase: this.phase,
      shieldsLeft,
      staggered: this.staggerTimer > 0
    };
  }

  private staggeredText(shieldsLeft: number): string {
    if (this.staggerTimer > 0) return 'STAGGERED! STRIKE THE PLASMA CORE (2× DMG)!';
    if (this.phase === 3) return 'PHASE III · STAR-SHATTER OVERDRIVE!';
    if (this.phase === 2) return 'PHASE II · GRAB & HURL METEORS BACK!';
    return shieldsLeft > 0
      ? `PHASE I · SLICE ${shieldsLeft} AEGIS SHIELD${shieldsLeft === 1 ? '' : 'S'} OR PORTAL AMBUSH!`
      : 'SHIELDS BROKEN · BLAST THE PLASMA CORE!';
  }

  public respawn(): void {
    this.hp = this.maxHp;
    this.phase = 1;
    this.alive = true;
    this.engaged = true;
    this.staggerTimer = 0;
    this.flashTimer = 0;
    this.beamActiveTimer = 0;
    this.beamMesh.visible = false;
    this.deathTimer = 0;
    this.attackCooldown = 2.5;
    this.titanRoot.visible = true;
    this.titanRoot.position.set(0, 0, 0);
    this.titanRoot.scale.setScalar(1);
    this.buildTitanRig();
  }

  /** Fast ray-sphere intersection test against Boss shields, cannons, core, and torso! */
  public raycastBoss(
    origin: THREE.Vector3,
    direction: THREE.Vector3,
    maxDist = 85
  ): { part: BossPart; point: THREE.Vector3; distance: number } | null {
    if (!this.bossGroup.visible || !this.alive) return null;
    _v1.copy(direction).normalize();
    let best: { part: BossPart; point: THREE.Vector3; distance: number } | null = null;

    for (let i = 0; i < this.parts.length; i++) {
      const part = this.parts[i];
      if (part.detached) continue;
      part.mesh.getWorldPosition(_worldPos);
      _v2.copy(_worldPos).sub(origin);
      const t = _v2.dot(_v1);
      if (t < 0.5 || t > maxDist) continue;
      _v3.copy(origin).addScaledVector(_v1, t);
      const dSq = _v3.distanceToSquared(_worldPos);
      const r = part.radius * 1.15;
      if (dSq <= r * r && (!best || t < best.distance)) {
        best = { part, point: _v3.clone(), distance: t };
      }
    }
    return best;
  }

  /**
   * Applies damage from Dismantle Slash, Pinch Blast, Quake Fist, or Thrown Physics Debris!
   */
  public applyAttack(
    point: THREE.Vector3,
    baseDamage: number,
    attackKind: 'slash' | 'blast' | 'quake' | 'physics-throw',
    callbacks: BossCallbacks,
    isPortalAmbush = false
  ): BossDamageResult {
    const miss: BossDamageResult = {
      hit: false,
      damage: 0,
      partLabel: '',
      isCrit: false,
      isPortalAmbush: false,
      partDetached: false,
      defeatedNow: false,
      hitPoint: point.clone()
    };
    if (!this.bossGroup.visible || !this.alive) return miss;

    // Pick closest active Boss part within impact reach
    let target: BossPart | null = null;
    let bestDist = Infinity;
    const extraReach = attackKind === 'quake' ? 5.2 : attackKind === 'slash' ? 3.2 : 2.2;

    for (let i = 0; i < this.parts.length; i++) {
      const part = this.parts[i];
      if (part.detached) continue;
      part.mesh.getWorldPosition(_worldPos);
      const d = _worldPos.distanceTo(point);
      if (d <= part.radius + extraReach && d < bestDist) {
        bestDist = d;
        target = part;
      }
    }
    if (!target) return miss;

    this.engaged = true;
    const activeShields = this.parts.filter((p) => p.kind === 'shield' && !p.detached).length;
    let dmg = baseDamage;
    let isCrit = false;

    if (target.kind === 'core') {
      dmg *= 1.5;
      isCrit = true;
    }
    if (this.staggerTimer > 0) {
      dmg *= 1.6;
      isCrit = true;
    }
    if (isPortalAmbush) {
      dmg *= 2.5;
      isCrit = true;
    }
    if (attackKind === 'physics-throw') {
      dmg *= 2.0;
      isCrit = true;
      this.staggerTimer = Math.max(this.staggerTimer, 3.8);
    }
    if (target.kind === 'body' && activeShields > 0 && !isPortalAmbush && attackKind !== 'physics-throw') {
      dmg *= 0.65;
    }

    let partDetached = false;
    if (target.kind === 'shield' || target.kind === 'cannon') {
      const partDmg = attackKind === 'slash' ? dmg * 1.45 : dmg;
      target.hp -= partDmg;
      if (target.hp <= 0) {
        partDetached = true;
        this.detachBossPart(target, callbacks);
        this.staggerTimer = Math.max(this.staggerTimer, 2.8);
      }
    }

    const finalDmg = Math.round(dmg);
    this.hp = Math.max(0, this.hp - finalDmg);
    this.flashTimer = 0.16;

    // Phase escalation checks!
    const hpRatio = this.hp / this.maxHp;
    if (this.hp > 0 && this.phase === 1 && hpRatio <= 0.66) {
      this.phase = 2;
      callbacks.onPhaseChange(2, 'KRONOS-IX PHASE II — Counterable Plasma Meteors & Drop-Pods!');
    } else if (this.hp > 0 && this.phase === 2 && hpRatio <= 0.33) {
      this.phase = 3;
      callbacks.onPhaseChange(3, 'KRONOS-IX PHASE III — STAR-SHATTER OVERDRIVE!!');
    }

    let defeatedNow = false;
    if (this.hp <= 0 && this.alive) {
      this.alive = false;
      defeatedNow = true;
      this.beamMesh.visible = false;
      this.beamActiveTimer = 0;
      this.deathTimer = 2.0;
      // Detach any remaining shields & cannons dramatically!
      for (const p of this.parts) {
        if ((p.kind === 'shield' || p.kind === 'cannon') && !p.detached) {
          this.detachBossPart(p, callbacks);
        }
      }
      const center = this.arenaCenter.clone().add(new THREE.Vector3(0, 5.0, 0));
      callbacks.onBossDefeated(center);
    }

    callbacks.onBossStatusChange(this.getSnapshot());
    target.mesh.getWorldPosition(_worldPos);

    return {
      hit: true,
      damage: finalDmg,
      partLabel: target.label,
      isCrit,
      isPortalAmbush,
      partDetached,
      defeatedNow,
      hitPoint: _worldPos.clone()
    };
  }

  private detachBossPart(part: BossPart, callbacks: BossCallbacks): void {
    part.detached = true;
    part.mesh.updateMatrixWorld(true);
    const worldPos = new THREE.Vector3();
    const worldQuat = new THREE.Quaternion();
    part.mesh.getWorldPosition(worldPos);
    part.mesh.getWorldQuaternion(worldQuat);

    part.mesh.parent?.remove(part.mesh);
    part.mesh.position.copy(worldPos);
    part.mesh.quaternion.copy(worldQuat);

    const outDir = worldPos.clone().sub(this.arenaCenter).setY(0.8).normalize();
    const vel = outDir.multiplyScalar(8.5).add(new THREE.Vector3(0, 4.5, 0));
    callbacks.onPartDetached(part.mesh, `Severed ${part.label}`, vel, part.radius * 0.72, part.kind === 'cannon');
  }

  public update(dt: number, elapsedTime: number, playerPos: THREE.Vector3, callbacks: BossCallbacks): void {
    if (!this.bossGroup.visible) return;

    const distToPlayer = Math.hypot(playerPos.x - this.arenaCenter.x, playerPos.z - this.arenaCenter.z);
    if (!this.engaged && this.alive && distToPlayer < 26) {
      this.engaged = true;
      callbacks.onBossStatusChange(this.getSnapshot());
    }

    if (!this.alive) {
      if (this.deathTimer > 0) {
        this.deathTimer = Math.max(0, this.deathTimer - dt);
        this.titanRoot.position.y -= dt * 3.8;
        this.titanRoot.rotation.x += dt * 0.75;
        this.titanRoot.scale.setScalar(Math.max(0.01, this.deathTimer / 2.0));
        if (this.deathTimer <= 0) {
          this.titanRoot.visible = false;
        }
      }
      return;
    }

    // Hit flash feedback
    if (this.flashTimer > 0) {
      this.flashTimer = Math.max(0, this.flashTimer - dt);
      this.armorMat.emissive.setHex(this.flashTimer > 0 ? 0xff4477 : 0x160a22);
      this.armorMat.emissiveIntensity = this.flashTimer > 0 ? 1.4 : 0.45;
    }

    if (this.staggerTimer > 0) {
      this.staggerTimer = Math.max(0, this.staggerTimer - dt);
      this.titanRoot.rotation.x = Math.sin(elapsedTime * 22) * 0.14 + 0.18;
      this.titanRoot.position.y = Math.sin(elapsedTime * 16) * 0.15;
    } else {
      // Face the player smoothly & hover ominously!
      const targetYaw = Math.atan2(playerPos.x - this.arenaCenter.x, playerPos.z - this.arenaCenter.z);
      this.titanRoot.rotation.y = THREE.MathUtils.lerp(this.titanRoot.rotation.y, targetYaw, 0.06);
      this.titanRoot.rotation.x = THREE.MathUtils.lerp(this.titanRoot.rotation.x, 0, 0.1);
      this.titanRoot.position.y = Math.sin(elapsedTime * 2.1) * 0.35;
    }

    // Spin Aegis Shield Plates (faster in Phase III!)
    const shieldSpeed = this.phase === 3 ? 2.1 : this.phase === 2 ? 1.35 : 0.85;
    this.shieldOrbitGroup.rotation.y += dt * shieldSpeed;

    // Pulse Plasma Core & Phase III Star-Shatter Overdrive Aura
    const pulse = 0.85 + 0.25 * Math.sin(elapsedTime * (this.phase === 3 ? 14 : 6));
    this.coreMat.color.setHex(this.staggerTimer > 0 ? 0x54f2ff : this.phase === 3 ? 0xff6228 : 0xff285a);
    this.overdriveAura.rotation.y -= dt * 1.4;
    this.overdriveAura.rotation.x += dt * 0.9;
    const auraMat = this.overdriveAura.material as THREE.MeshBasicMaterial;
    auraMat.opacity = this.phase === 3 ? 0.32 * pulse : 0;

    // Arm animation
    this.leftArmPivot.rotation.x = Math.sin(elapsedTime * 2.4) * 0.28 - (this.beamActiveTimer > 0 ? 0.8 : 0);
    this.rightArmPivot.rotation.x = -Math.sin(elapsedTime * 2.4) * 0.28 - (this.beamActiveTimer > 0 ? 0.8 : 0);

    // Boss Combat Attacks (only when player is actively engaging near Domain V!)
    if (this.engaged && distToPlayer < 42 && this.staggerTimer <= 0) {
      this.attackCooldown -= dt;
      if (this.attackCooldown <= 0) {
        this.attackCooldown = this.phase === 3 ? 3.2 : this.phase === 2 ? 4.4 : 5.4;

        if (this.phase >= 2 && Math.random() < 0.65) {
          // Launch Counterable Glowing Plasma Meteor (Grab & hurl back at Kronos-IX!)
          const meteorGeo = new THREE.DodecahedronGeometry(0.75, 0);
          const meteorMat = new THREE.MeshBasicMaterial({ color: 0xff5a22 });
          const meteorMesh = this.withOutline(new THREE.Mesh(meteorGeo, meteorMat), 1.09);
          const launchOrigin = this.arenaCenter.clone().add(new THREE.Vector3((Math.random() - 0.5) * 3.5, 6.8, 0));
          meteorMesh.position.copy(launchOrigin);

          const vel = playerPos
            .clone()
            .add(new THREE.Vector3((Math.random() - 0.5) * 3.0, 0.8, (Math.random() - 0.5) * 3.0))
            .sub(launchOrigin)
            .normalize()
            .multiplyScalar(this.phase === 3 ? 13.5 : 10.5);
          vel.y += 3.4;
          callbacks.onMeteorLaunched(meteorMesh, vel);
        } else {
          // Sweeping Crimson Orbital Laser Beam!
          this.beamActiveTimer = 1.6;
          this.beamAngle = -0.55;
        }
      }
    }

    // Update Sweeping Crimson Orbital Laser Beam
    if (this.beamActiveTimer > 0) {
      this.beamActiveTimer = Math.max(0, this.beamActiveTimer - dt);
      this.beamAngle += dt * 0.72;
      this.beamMesh.visible = true;

      const beamOriginLocal = new THREE.Vector3(0, 5.5, 1.4).applyAxisAngle(_up, this.titanRoot.rotation.y);
      const toPlayerLocal = playerPos.clone().sub(this.arenaCenter);
      toPlayerLocal.y = 0.6;
      toPlayerLocal.applyAxisAngle(_up, this.beamAngle);
      const len = Math.max(8, Math.min(28, toPlayerLocal.length()));
      toPlayerLocal.normalize().multiplyScalar(len);

      _v1.copy(toPlayerLocal).sub(beamOriginLocal);
      const beamLen = _v1.length();
      this.beamMesh.position.copy(beamOriginLocal);
      _q.setFromUnitVectors(_up, _v1.clone().normalize());
      this.beamMesh.quaternion.copy(_q);
      this.beamMesh.scale.set(1, beamLen, 1);

      if (Math.random() < 0.25) {
        callbacks.onBeamSweep(
          this.arenaCenter.clone().add(beamOriginLocal),
          this.arenaCenter.clone().add(toPlayerLocal)
        );
      }
    } else {
      this.beamMesh.visible = false;
    }

    if (this.engaged && elapsedTime - this.lastHudBroadcast > 0.35) {
      this.lastHudBroadcast = elapsedTime;
      callbacks.onBossStatusChange(this.getSnapshot());
    }
  }
}
