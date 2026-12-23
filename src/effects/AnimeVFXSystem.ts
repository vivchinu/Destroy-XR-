import * as THREE from 'three';
import type { SoundEngine } from '../audio/SoundEngine';

interface StarburstSlot {
  group: THREE.Group;
  starMat: THREE.ShaderMaterial;
  lightningLines: THREE.LineSegments;
  active: boolean;
  age: number;
  maxAge: number;
  maxScale: number;
}

interface FireballSlot {
  group: THREE.Group;
  coreMesh: THREE.Mesh;
  smokePuffs: Array<{ mesh: THREE.Mesh; vel: THREE.Vector3; baseScale: number }>;
  active: boolean;
  age: number;
  maxAge: number;
}

export interface HollowOrb {
  group: THREE.Group;
  velocity: THREE.Vector3;
  age: number;
  maxAge: number;
  power: number;
}

/**
 * Custom GLSL Manga Ink Impact-Frame Shader (inspired by Frame 4 of the reel):
 * Renders a crisp single-beat (165ms) high-contrast black-and-white manga frame
 * with concentric shockwave rings, radiating speed lines, halftone brushwork,
 * and a blazing crimson-magenta or electric-cyan diagonal slash flash!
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

        // Radiating high-contrast anime speed lines & ink spikes
        float sector = floor((angle + 3.14159) * 14.0 + uSeed * 7.0);
        float spike = hash(sector);
        float speedLines = step(0.58, sin(angle * 36.0 + spike * 6.0) * 0.5 + 0.5)
                         * smoothstep(0.24, 0.78, r);

        // Concentric bold manga shockwave ink rings
        float rings = step(0.74, sin(r * 28.0 - uProgress * 22.0) * 0.5 + 0.5)
                    * smoothstep(0.18, 0.92, r);

        // Blazing straight diagonal/horizontal slash tear right across the frame
        float cs = cos(uSlashAngle);
        float sn = sin(uSlashAngle);
        vec2 rp = vec2(p.x * cs - p.y * sn, p.x * sn + p.y * cs);
        float slashTaper = pow(max(0.0, 1.0 - abs(rp.x) * 0.75), 0.7);
        float slashCore = exp(-abs(rp.y) * 28.0 / max(0.15, slashTaper));
        float slashRim = exp(-abs(rp.y) * 9.0 / max(0.15, slashTaper));

        // Phase 1 (0..0.48): Stark inverted black-and-white manga ink flash
        // Phase 2 (0.48..1.0): Rapid crisp wipe-out leaving the blazing slash line
        float inkIntensity = (1.0 - smoothstep(0.35, 0.72, uProgress));
        float monoPattern = clamp(speedLines * 0.85 + rings * 0.55, 0.0, 1.0);
        vec3 mangaBw = mix(vec3(0.02, 0.02, 0.03), vec3(0.98, 0.98, 1.0), step(0.46, monoPattern));

        // Combine bold ink frame with blazing crimson/cyan slash across center
        vec3 slashCol = mix(uAccentColor * 1.45, vec3(1.0, 0.98, 0.99), clamp(slashCore * 1.3, 0.0, 1.0));
        vec3 col = mix(mangaBw, slashCol, clamp(slashRim, 0.0, 1.0));

        // Keep center slightly clear on late frames so the sliced mountain shines through
        float edgeMask = smoothstep(0.08, 0.65, r);
        float alpha = max(
          inkIntensity * (0.48 + edgeMask * 0.44),
          slashRim * (1.0 - smoothstep(0.5, 1.0, uProgress))
        );

        if (alpha < 0.01) discard;
        gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.94));
      }
    `
  });
}

/**
 * Custom GLSL Jagged Manga Starburst & Halftone Air-Fracture Shader
 * (directly recreating the Fist-Charge burst in Frame 6 of the reel!).
 */
function createQuakeStarburstMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 },
      uProgress: { value: 0 },
      uColorOuter: { value: new THREE.Color(0xff2c55) },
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

        // Bold 14-point jagged anime comic starburst silhouette
        float spikes = 0.68 + 0.24 * abs(sin(a * 7.0 + uTime * 3.0)) + 0.08 * sin(a * 17.0);
        if (r > spikes) discard;

        // Inner halftone crosshatch manga shatter glass pattern!
        vec2 hatch = abs(fract((p * 14.0)) - 0.5);
        float crosshatch = step(0.36, max(hatch.x, hatch.y));
        float crackLines = smoothstep(0.92, 0.99, abs(sin(a * 11.0 + r * 6.0)));

        float ringBand = smoothstep(spikes - 0.16, spikes - 0.02, r);
        float coreGlow = smoothstep(0.38, 0.02, r);

        vec3 mangaInterior = mix(vec3(0.06, 0.07, 0.10), vec3(0.96, 0.97, 1.0), crosshatch * 0.72 + crackLines);
        vec3 col = mix(mangaInterior, uColorInner * 1.4, coreGlow);
        col = mix(col, uColorOuter * 1.35, ringBand * 0.85);
        col = mix(col, vec3(1.0), smoothstep(0.18, 0.0, r));

        float fade = 1.0 - smoothstep(0.55, 1.0, uProgress);
        gl_FragColor = vec4(col, fade * 0.94);
      }
    `
  });
}

/**
 * Manages the iconic Anime VFX from the Instagram Reel:
 * 1) Stereo-safe monochrome Manga Impact Frame snap with radial speed lines & slash flash
 * 2) Fist-Charge Jagged Manga Starburst + Crackling Lightning Arcs + Cel-Shaded Cartoon Fireball
 * 3) Pinch-Flick Hollow Energy Orb projectile
 * 4) Fist-Charge Aura Sphere between/around hand while holding Quake Charge
 */
export class AnimeVFXSystem {
  public readonly vfxGroup = new THREE.Group();

  // Camera-attached stereo-safe Manga Impact Frame plane
  private impactMesh: THREE.Mesh;
  private impactMat: THREE.ShaderMaterial;
  private impactAge = 1;
  private impactDuration = 0.175;
  private lastImpactTime = -10;
  private reducedMotion = false;

  // Pooled Quake Starbursts + Fireballs
  private starbursts: StarburstSlot[] = [];
  private fireballs: FireballSlot[] = [];
  public readonly hollowOrbs: HollowOrb[] = [];

  // Hand Quake Charge Aura
  private quakeChargeGroup = new THREE.Group();
  private quakeCoreMesh: THREE.Mesh;
  private quakeRingMesh: THREE.Mesh;

  private sharedPlaneGeo = new THREE.PlaneGeometry(1, 1);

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

    // 1. Stereo-safe Manga Impact Frame quad mounted right in front of the active camera
    this.impactMat = createMangaImpactFrameMaterial();
    this.impactMesh = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 1.8), this.impactMat);
    this.impactMesh.position.set(0, 0, -0.45);
    this.impactMesh.renderOrder = 999;
    this.impactMesh.frustumCulled = false;
    this.impactMesh.visible = false;
    camera.add(this.impactMesh);

    // 2. Pre-build 4 reusable Jagged Quake Starbursts with crackling lightning arcs
    for (let i = 0; i < 4; i++) {
      const group = new THREE.Group();
      const starMat = createQuakeStarburstMaterial();
      const starMesh = new THREE.Mesh(this.sharedPlaneGeo, starMat);
      group.add(starMesh);

      const boltPositions = new Float32Array(12 * 4 * 2 * 3);
      const boltGeo = new THREE.BufferGeometry();
      boltGeo.setAttribute('position', new THREE.BufferAttribute(boltPositions, 3));
      const lightningLines = new THREE.LineSegments(
        boltGeo,
        new THREE.LineBasicMaterial({
          color: 0x62f4ff,
          transparent: true,
          opacity: 0.95
        })
      );
      group.add(lightningLines);
      group.visible = false;
      this.vfxGroup.add(group);
      this.starbursts.push({
        group,
        starMat,
        lightningLines,
        active: false,
        age: 0,
        maxAge: 0.72,
        maxScale: 4.5
      });
    }

    // 3. Pre-build 4 reusable Cel-Shaded Cartoon Fireball + Puffy Smoke Clouds
    const smokeGeo = new THREE.IcosahedronGeometry(0.45, 1);
    const outlineMat = new THREE.MeshBasicMaterial({ color: 0x12151e, side: THREE.BackSide });
    for (let i = 0; i < 4; i++) {
      const group = new THREE.Group();
      const coreMesh = new THREE.Mesh(
        new THREE.IcosahedronGeometry(0.95, 1),
        new THREE.MeshBasicMaterial({ color: 0xff5a1f })
      );
      const coreOutline = new THREE.Mesh(coreMesh.geometry, outlineMat);
      coreOutline.scale.setScalar(1.07);
      coreMesh.add(coreOutline);
      group.add(coreMesh);

      const smokePuffs: FireballSlot['smokePuffs'] = [];
      for (let p = 0; p < 7; p++) {
        const puff = new THREE.Mesh(
          smokeGeo,
          new THREE.MeshBasicMaterial({
            color: p % 2 === 0 ? 0xd9dde6 : 0x9aa2b2,
            transparent: true,
            opacity: 0.92
          })
        );
        const puffOutline = new THREE.Mesh(smokeGeo, outlineMat);
        puffOutline.scale.setScalar(1.08);
        puff.add(puffOutline);
        group.add(puff);
        smokePuffs.push({
          mesh: puff,
          vel: new THREE.Vector3(),
          baseScale: 0.7 + (p % 3) * 0.35
        });
      }

      group.visible = false;
      this.vfxGroup.add(group);
      this.fireballs.push({
        group,
        coreMesh,
        smokePuffs,
        active: false,
        age: 0,
        maxAge: 1.35
      });
    }

    // 4. Stylized Quake Fist Charge Aura (crisp anime energy sphere + crackling arcs — ZERO rings!)
    this.quakeCoreMesh = new THREE.Mesh(
      new THREE.IcosahedronGeometry(0.085, 1),
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.88
      })
    );
    const arcPositions = new Float32Array(8 * 3 * 2 * 3);
    const arcGeo = new THREE.BufferGeometry();
    arcGeo.setAttribute('position', new THREE.BufferAttribute(arcPositions, 3));
    this.quakeRingMesh = new THREE.LineSegments(
      arcGeo,
      new THREE.LineBasicMaterial({
        color: 0x52e5ff,
        transparent: true,
        opacity: 0.92
      })
    ) as unknown as THREE.Mesh;
    this.quakeChargeGroup.add(this.quakeCoreMesh, this.quakeRingMesh);
    this.quakeChargeGroup.visible = false;
    this.vfxGroup.add(this.quakeChargeGroup);
  }

  public warmUp(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera): void {
    this.impactMesh.visible = true;
    this.impactMat.uniforms.uProgress.value = 0.99;
    renderer.compile(scene, camera);
    this.impactMesh.visible = false;
    this.impactMat.uniforms.uProgress.value = 1.0;
  }

  /**
   * Snaps a crisp single-beat Manga Ink Impact Frame (capped to >= 0.65s spacing
   * so it stays well below WCAG 3Hz flash limits and honors prefers-reduced-motion).
   */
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
    const s = 0.48 + ratio * 1.25;
    this.quakeChargeGroup.scale.setScalar(s);
    const arcMat = this.quakeRingMesh.material as THREE.LineBasicMaterial;
    if (ratio < 0.5) arcMat.color.setHex(0x47e2ff);
    else if (ratio < 0.85) arcMat.color.setHex(0xffa63d);
    else arcMat.color.setHex(0xff2855);

    const posAttr = this.quakeRingMesh.geometry.attributes.position as THREE.BufferAttribute;
    let idx = 0;
    for (let b = 0; b < 8; b++) {
      const a = (b / 8) * Math.PI * 2 + Math.random() * 0.5;
      const elev = (Math.random() - 0.5) * 1.4;
      let cx = Math.cos(a) * 0.07;
      let cy = Math.sin(elev) * 0.07;
      let cz = Math.sin(a) * 0.07;
      for (let seg = 1; seg <= 3; seg++) {
        const r = 0.08 + seg * (0.055 + ratio * 0.035);
        const nx = Math.cos(a + (Math.random() - 0.5) * 0.55) * r;
        const ny = Math.sin(elev + (Math.random() - 0.5) * 0.55) * r;
        const nz = Math.sin(a + (Math.random() - 0.5) * 0.55) * r;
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
   * Unleashes the iconic Quake Fist Jagged Manga Starburst + Crackling Lightning
   * + Cel-Shaded Cartoon Fireball Explosion (Frame 6 of the Instagram Reel!).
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
    slot.maxAge = 0.68;
    slot.maxScale = 3.2 + power * 2.8;
    slot.group.position.copy(position);
    slot.group.scale.setScalar(0.35);
    slot.group.visible = true;

    const camPos = new THREE.Vector3();
    camera.getWorldPosition(camPos);
    slot.group.lookAt(camPos);

    // Populate jagged radiating anime lightning arcs around the starburst
    const posAttr = slot.lightningLines.geometry.attributes.position as THREE.BufferAttribute;
    let idx = 0;
    for (let b = 0; b < 12; b++) {
      const baseAngle = (b / 12) * Math.PI * 2 + (Math.random() - 0.5) * 0.25;
      let cx = Math.cos(baseAngle) * 0.25;
      let cy = Math.sin(baseAngle) * 0.25;
      for (let seg = 1; seg <= 4; seg++) {
        const len = 0.25 + seg * 0.24;
        const jAngle = baseAngle + (Math.random() - 0.5) * 0.32;
        const nx = Math.cos(jAngle) * len;
        const ny = Math.sin(jAngle) * len;
        posAttr.setXYZ(idx++, cx, cy, 0.02);
        posAttr.setXYZ(idx++, nx, ny, 0.02);
        cx = nx;
        cy = ny;
      }
    }
    posAttr.needsUpdate = true;

    if (withFireball) {
      this.spawnCartoonFireball(position, power);
    }

    this.triggerImpactFrame((Math.random() - 0.5) * 0.6, 0xff2855);
    this.sound.playQuakeBoom(position);
  }

  public spawnCartoonFireball(position: THREE.Vector3, scale = 1.0): void {
    const fb = this.fireballs.find((f) => !f.active) ?? this.fireballs[0];
    fb.active = true;
    fb.age = 0;
    fb.maxAge = 1.3;
    fb.group.position.copy(position);
    fb.group.visible = true;
    fb.coreMesh.scale.setScalar(0.4 * scale);

    fb.smokePuffs.forEach((p, idx) => {
      const ang = (idx / fb.smokePuffs.length) * Math.PI * 2;
      p.mesh.position.set(Math.cos(ang) * 0.4, 0.15, Math.sin(ang) * 0.4);
      p.vel.set(
        Math.cos(ang) * (1.8 + Math.random() * 1.4),
        1.6 + Math.random() * 2.2,
        Math.sin(ang) * (1.8 + Math.random() * 1.4)
      );
      p.mesh.scale.setScalar(p.baseScale * scale);
      (p.mesh.material as THREE.MeshBasicMaterial).opacity = 0.92;
    });
  }

  /**
   * Launches a crackling pinch-flick Hollow Energy Orb (Frame 8 gesture!) that
   * explodes with a manga shockwave and blasts mountains/walls on impact.
   */
  public launchHollowOrb(origin: THREE.Vector3, direction: THREE.Vector3, power = 1.0): void {
    const group = new THREE.Group();
    group.position.copy(origin);

    const core = new THREE.Mesh(
      new THREE.IcosahedronGeometry(0.18 + power * 0.1, 1),
      new THREE.MeshBasicMaterial({ color: 0xffffff })
    );
    const halo = new THREE.Mesh(
      new THREE.IcosahedronGeometry(0.32 + power * 0.16, 1),
      new THREE.MeshBasicMaterial({
        color: 0xff2d5f,
        transparent: true,
        opacity: 0.58,
        blending: THREE.AdditiveBlending
      })
    );
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(0.36 + power * 0.14, 0.022, 8, 28),
      new THREE.MeshBasicMaterial({
        color: 0x56f0ff,
        transparent: true,
        opacity: 0.9,
        blending: THREE.AdditiveBlending
      })
    );
    group.add(core, halo, ring);
    this.vfxGroup.add(group);

    this.hollowOrbs.push({
      group,
      velocity: direction.clone().normalize().multiplyScalar(24.0),
      age: 0,
      maxAge: 2.2,
      power
    });
    this.sound.playHollowSnap(origin);
  }

  public update(
    dt: number,
    elapsedTime: number,
    camera: THREE.Camera,
    onHollowOrbCheck: (orb: HollowOrb, stepDist: number) => boolean
  ): void {
    // 1. Update single-beat Manga Impact Frame
    if (this.impactMesh.visible) {
      this.impactAge += dt;
      const t = Math.min(1, this.impactAge / this.impactDuration);
      this.impactMat.uniforms.uProgress.value = t;
      if (t >= 1) {
        this.impactMesh.visible = false;
      }
    }

    // 2. Animate Quake Fist Charge Aura
    if (this.quakeChargeGroup.visible) {
      this.quakeCoreMesh.rotation.y += dt * 7;
      this.quakeCoreMesh.rotation.x += dt * 5;
      this.quakeRingMesh.rotation.z -= dt * 9;
      this.quakeRingMesh.rotation.x += dt * 4;
    }

    // 3. Animate Jagged Manga Starbursts
    const camPos = new THREE.Vector3();
    camera.getWorldPosition(camPos);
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
        s.group.lookAt(camPos);
        s.starMat.uniforms.uTime.value = elapsedTime;
        s.starMat.uniforms.uProgress.value = t;
        (s.lightningLines.material as THREE.LineBasicMaterial).opacity = Math.max(0, 1 - t * 1.4);
      }
    }

    // 4. Animate Cel-Shaded Cartoon Fireballs & Puffy Smoke
    for (let i = 0; i < this.fireballs.length; i++) {
      const fb = this.fireballs[i];
      if (!fb.active) continue;
      fb.age += dt;
      const t = fb.age / fb.maxAge;
      if (t >= 1) {
        fb.active = false;
        fb.group.visible = false;
      } else {
        const coreScale = t < 0.35 ? 0.5 + (t / 0.35) * 2.2 : Math.max(0.01, 2.7 * (1 - (t - 0.35) / 0.65));
        fb.coreMesh.scale.setScalar(coreScale);
        fb.coreMesh.rotation.y += dt * 3;

        for (let p = 0; p < fb.smokePuffs.length; p++) {
          const puff = fb.smokePuffs[p];
          puff.mesh.position.addScaledVector(puff.vel, dt);
          puff.vel.multiplyScalar(0.94);
          puff.mesh.scale.setScalar(puff.baseScale * (1 + t * 1.65) * (1 - t * 0.45));
          (puff.mesh.material as THREE.MeshBasicMaterial).opacity = Math.max(0, 0.92 * (1 - t * 1.1));
        }
      }
    }

    // 5. Step Hollow Energy Orbs
    for (let i = this.hollowOrbs.length - 1; i >= 0; i--) {
      const orb = this.hollowOrbs[i];
      orb.age += dt;
      const stepDist = orb.velocity.length() * dt;
      const hit = onHollowOrbCheck(orb, stepDist);
      if (hit || orb.age >= orb.maxAge) {
        this.vfxGroup.remove(orb.group);
        this.hollowOrbs.splice(i, 1);
      } else {
        orb.group.position.addScaledVector(orb.velocity, dt);
        orb.group.rotation.y += dt * 10;
        orb.group.rotation.x += dt * 7;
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
    for (const fb of this.fireballs) {
      fb.active = false;
      fb.group.visible = false;
    }
    for (const orb of this.hollowOrbs) {
      this.vfxGroup.remove(orb.group);
    }
    this.hollowOrbs.length = 0;
  }
}
