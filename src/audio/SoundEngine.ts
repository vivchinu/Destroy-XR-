import * as THREE from 'three';

/**
 * Procedural 3D Spatial Web Audio Engine for Destroy XR.
 * Synthesizes glass shatters, concrete wall breaches, ceiling collapses,
 * dimensional portal hums, the breathy "/ah/" Wind Cleave slash, 360° LiDAR scan
 * sweeps, and the Black Hole singularity + cosmic floating drone with zero external assets.
 */
export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private muted = false;

  // Continuous wind-slash charge loop nodes
  private windChargeOsc: OscillatorNode | null = null;
  private windChargeNoise: AudioBufferSourceNode | null = null;
  private windChargeGain: GainNode | null = null;
  private windChargeFilter: BiquadFilterNode | null = null;

  // Continuous cosmic space ambience nodes
  private cosmicNodes: Array<AudioNode> = [];
  private cosmicGain: GainNode | null = null;

  public unlock(): void {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : 0.75;

      const compressor = this.ctx.createDynamicsCompressor();
      compressor.threshold.value = -14;
      compressor.knee.value = 18;
      compressor.ratio.value = 6;
      compressor.attack.value = 0.004;
      compressor.release.value = 0.18;

      this.masterGain.connect(compressor);
      compressor.connect(this.ctx.destination);
      this.noiseBuffer = this.createNoiseBuffer(this.ctx, 2.5);
    }

    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.75, this.ctx.currentTime, 0.04);
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  /**
   * Syncs the Web Audio listener with the active Three.js / WebXR camera pose.
   */
  public updateListener(camera: THREE.Camera): void {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const listener = this.ctx.listener;
    const pos = new THREE.Vector3();
    const forward = new THREE.Vector3(0, 0, -1);
    const up = new THREE.Vector3(0, 1, 0);

    camera.getWorldPosition(pos);
    forward.applyQuaternion(camera.quaternion).normalize();
    up.applyQuaternion(camera.quaternion).normalize();

    const now = this.ctx.currentTime;
    if ('positionX' in listener) {
      listener.positionX.setValueAtTime(pos.x, now);
      listener.positionY.setValueAtTime(pos.y, now);
      listener.positionZ.setValueAtTime(pos.z, now);
      listener.forwardX.setValueAtTime(forward.x, now);
      listener.forwardY.setValueAtTime(forward.y, now);
      listener.forwardZ.setValueAtTime(forward.z, now);
      listener.upX.setValueAtTime(up.x, now);
      listener.upY.setValueAtTime(up.y, now);
      listener.upZ.setValueAtTime(up.z, now);
    }
  }

  private createNoiseBuffer(ctx: AudioContext, seconds: number): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * seconds);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  private createPanner(position?: THREE.Vector3): AudioNode {
    if (!this.ctx || !this.masterGain) {
      throw new Error('AudioContext not initialized');
    }
    if (!position) return this.masterGain;
    const panner = this.ctx.createPanner();
    panner.panningModel = 'HRTF';
    panner.distanceModel = 'inverse';
    panner.refDistance = 1.2;
    panner.maxDistance = 24;
    panner.rolloffFactor = 1.1;
    panner.positionX.value = position.x;
    panner.positionY.value = position.y;
    panner.positionZ.value = position.z;
    panner.connect(this.masterGain);
    return panner;
  }

  /** Crisp kinetic pulse shot fired from index-pinch / finger-gun. */
  public playShot(position?: THREE.Vector3): void {
    this.unlock();
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;

    const now = this.ctx.currentTime;
    const dest = this.createPanner(position);

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(640, now);
    osc.frequency.exponentialRampToValueAtTime(72, now + 0.16);
    gain.gain.setValueAtTime(0.42, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    osc.connect(gain).connect(dest);
    osc.start(now);
    osc.stop(now + 0.2);

    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(2200, now);
    bp.frequency.exponentialRampToValueAtTime(480, now + 0.12);
    bp.Q.value = 1.8;
    const nGain = this.ctx.createGain();
    nGain.gain.setValueAtTime(0.28, now);
    nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
    noise.connect(bp).connect(nGain).connect(dest);
    noise.start(now);
    noise.stop(now + 0.16);
  }

  /** Crystalline tempered-glass spiderweb crack and falling glass shards. */
  public playGlassCrack(position?: THREE.Vector3): void {
    this.unlock();
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;

    const now = this.ctx.currentTime;
    const dest = this.createPanner(position);

    // High-frequency crisp snap burst
    const snap = this.ctx.createBufferSource();
    snap.buffer = this.noiseBuffer;
    const hp = this.ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.setValueAtTime(3400, now);
    const snapGain = this.ctx.createGain();
    snapGain.gain.setValueAtTime(0.45, now);
    snapGain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
    snap.connect(hp).connect(snapGain).connect(dest);
    snap.start(now);
    snap.stop(now + 0.28);

    // Cascading crystalline shard pings
    const shardFreqs = [2850, 3620, 4490, 5210, 6180, 3910, 4880];
    shardFreqs.forEach((freq, idx) => {
      if (!this.ctx) return;
      const delay = idx * 0.032 + Math.random() * 0.025;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq + (Math.random() - 0.5) * 280, now + delay);
      osc.frequency.exponentialRampToValueAtTime(freq * 0.92, now + delay + 0.18);
      g.gain.setValueAtTime(0.0001, now + delay);
      g.gain.linearRampToValueAtTime(0.14 / (1 + idx * 0.12), now + delay + 0.005);
      g.gain.exponentialRampToValueAtTime(0.0008, now + delay + 0.22);
      osc.connect(g).connect(dest);
      osc.start(now + delay);
      osc.stop(now + delay + 0.25);
    });
  }

  /** Heavy masonry concrete wall breach with sub-impact and tumbling rubble. */
  public playWallBlast(position?: THREE.Vector3): void {
    this.unlock();
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;

    const now = this.ctx.currentTime;
    const dest = this.createPanner(position);

    // Sub punch
    const sub = this.ctx.createOscillator();
    const subGain = this.ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(140, now);
    sub.frequency.exponentialRampToValueAtTime(32, now + 0.42);
    subGain.gain.setValueAtTime(0.65, now);
    subGain.gain.exponentialRampToValueAtTime(0.001, now + 0.48);
    sub.connect(subGain).connect(dest);
    sub.start(now);
    sub.stop(now + 0.5);

    // Crumbling concrete noise
    const rubble = this.ctx.createBufferSource();
    rubble.buffer = this.noiseBuffer;
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(1600, now);
    lp.frequency.exponentialRampToValueAtTime(220, now + 0.65);
    const rGain = this.ctx.createGain();
    rGain.gain.setValueAtTime(0.55, now);
    rGain.gain.exponentialRampToValueAtTime(0.001, now + 0.72);
    rubble.connect(lp).connect(rGain).connect(dest);
    rubble.start(now);
    rubble.stop(now + 0.76);
  }

  /** Overhead structural ceiling thunder & plaster slab collapse. */
  public playCeilingCollapse(position?: THREE.Vector3): void {
    this.unlock();
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;

    const now = this.ctx.currentTime;
    const dest = this.createPanner(position);

    // Deep cracking timber/slab groan
    const groan = this.ctx.createOscillator();
    const gGain = this.ctx.createGain();
    groan.type = 'sawtooth';
    groan.frequency.setValueAtTime(98, now);
    groan.frequency.exponentialRampToValueAtTime(28, now + 0.85);
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(420, now);
    gGain.gain.setValueAtTime(0.45, now);
    gGain.gain.exponentialRampToValueAtTime(0.001, now + 0.9);
    groan.connect(lp).connect(gGain).connect(dest);
    groan.start(now);
    groan.stop(now + 0.95);

    // Cascading debris roar
    const cascade = this.ctx.createBufferSource();
    cascade.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(840, now);
    bp.frequency.exponentialRampToValueAtTime(180, now + 1.15);
    bp.Q.value = 0.7;
    const cGain = this.ctx.createGain();
    cGain.gain.setValueAtTime(0.5, now);
    cGain.gain.linearRampToValueAtTime(0.62, now + 0.14);
    cGain.gain.exponentialRampToValueAtTime(0.001, now + 1.2);
    cascade.connect(bp).connect(cGain).connect(dest);
    cascade.start(now);
    cascade.stop(now + 1.25);
  }

  /** Ripping/wrecking grab tear sound when pulling chunks off surfaces. */
  public playGrabTear(position?: THREE.Vector3): void {
    this.unlock();
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;

    const now = this.ctx.currentTime;
    const dest = this.createPanner(position);

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(420, now);
    bp.frequency.exponentialRampToValueAtTime(1380, now + 0.18);
    bp.Q.value = 2.4;
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.32, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
    src.connect(bp).connect(gain).connect(dest);
    src.start(now);
    src.stop(now + 0.25);
  }

  /** Short percussive floor/wall clatter when debris bounces. */
  public playDebrisBounce(position: THREE.Vector3, intensity = 0.4, isGlass = false): void {
    if (!this.ctx || this.ctx.state !== 'running' || !this.masterGain || !this.noiseBuffer) return;

    const now = this.ctx.currentTime;
    const dest = this.createPanner(position);
    const amp = Math.min(0.22, Math.max(0.03, intensity * 0.18));

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = isGlass ? 'sine' : 'triangle';
    const baseFreq = isGlass ? 2600 + Math.random() * 1900 : 120 + Math.random() * 110;
    osc.frequency.setValueAtTime(baseFreq, now);
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 0.55, now + 0.08);
    gain.gain.setValueAtTime(amp, now);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.09);
    osc.connect(gain).connect(dest);
    osc.start(now);
    osc.stop(now + 0.1);
  }

  /** Spatial dimensional portal tear and shimmering harmonic open. */
  public playPortalOpen(position?: THREE.Vector3): void {
    this.unlock();
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;

    const now = this.ctx.currentTime;
    const dest = this.createPanner(position);

    const freqs = [196, 293.66, 440, 587.33];
    freqs.forEach((f, i) => {
      if (!this.ctx) return;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = i % 2 === 0 ? 'sine' : 'triangle';
      osc.frequency.setValueAtTime(f * 0.5, now);
      osc.frequency.exponentialRampToValueAtTime(f, now + 0.35);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.11, now + 0.12);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 1.15);
      osc.connect(gain).connect(dest);
      osc.start(now);
      osc.stop(now + 1.2);
    });

    const tear = this.ctx.createBufferSource();
    tear.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(320, now);
    bp.frequency.exponentialRampToValueAtTime(2400, now + 0.42);
    bp.Q.value = 3.2;
    const tGain = this.ctx.createGain();
    tGain.gain.setValueAtTime(0.32, now);
    tGain.gain.exponentialRampToValueAtTime(0.001, now + 0.55);
    tear.connect(bp).connect(tGain).connect(dest);
    tear.start(now);
    tear.stop(now + 0.6);
  }

  /** Begins pressurized wind swirl hum while holding two-hand middle-finger pinch. */
  public setWindCharge(active: boolean, chargeLevel = 0): void {
    if (!active) {
      if (this.windChargeGain && this.ctx) {
        this.windChargeGain.gain.setTargetAtTime(0.0001, this.ctx.currentTime, 0.04);
      }
      if (this.windChargeOsc) {
        try { this.windChargeOsc.stop(this.ctx ? this.ctx.currentTime + 0.12 : 0); } catch { /* noop */ }
        this.windChargeOsc = null;
      }
      if (this.windChargeNoise) {
        try { this.windChargeNoise.stop(this.ctx ? this.ctx.currentTime + 0.12 : 0); } catch { /* noop */ }
        this.windChargeNoise = null;
      }
      this.windChargeGain = null;
      this.windChargeFilter = null;
      return;
    }

    this.unlock();
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;

    const now = this.ctx.currentTime;
    if (!this.windChargeOsc) {
      this.windChargeGain = this.ctx.createGain();
      this.windChargeGain.gain.setValueAtTime(0.001, now);
      this.windChargeGain.connect(this.masterGain);

      this.windChargeFilter = this.ctx.createBiquadFilter();
      this.windChargeFilter.type = 'bandpass';
      this.windChargeFilter.frequency.setValueAtTime(620, now);
      this.windChargeFilter.Q.value = 3.8;
      this.windChargeFilter.connect(this.windChargeGain);

      this.windChargeNoise = this.ctx.createBufferSource();
      this.windChargeNoise.buffer = this.noiseBuffer;
      this.windChargeNoise.loop = true;
      this.windChargeNoise.connect(this.windChargeFilter);
      this.windChargeNoise.start(now);

      this.windChargeOsc = this.ctx.createOscillator();
      this.windChargeOsc.type = 'sine';
      this.windChargeOsc.frequency.setValueAtTime(240, now);
      this.windChargeOsc.connect(this.windChargeGain);
      this.windChargeOsc.start(now);
    }

    const clamped = Math.min(1, Math.max(0, chargeLevel));
    this.windChargeGain?.gain.setTargetAtTime(0.09 + clamped * 0.16, now, 0.05);
    this.windChargeFilter?.frequency.setTargetAtTime(620 + clamped * 1650, now, 0.05);
    this.windChargeOsc?.frequency.setTargetAtTime(240 + clamped * 480, now, 0.05);
  }

  /**
   * Signature "/ah/" Wind Cleave Slash sound:
   * Formant-filtered airy "/ah/" breathy resonance snapping into a razor-sharp
   * supersonic vacuum blade whip & cutting crackle.
   */
  public playWindSlash(position?: THREE.Vector3): void {
    this.unlock();
    this.setWindCharge(false);
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;

    const now = this.ctx.currentTime;
    const dest = this.createPanner(position);

    // 1. Breathy "/ah/" formant air surge (F1 ~ 730Hz, F2 ~ 1120Hz)
    const breathNoise = this.ctx.createBufferSource();
    breathNoise.buffer = this.noiseBuffer;
    const f1 = this.ctx.createBiquadFilter();
    f1.type = 'bandpass';
    f1.frequency.setValueAtTime(730, now);
    f1.frequency.exponentialRampToValueAtTime(980, now + 0.14);
    f1.Q.value = 6.0;

    const f2 = this.ctx.createBiquadFilter();
    f2.type = 'bandpass';
    f2.frequency.setValueAtTime(1120, now);
    f2.frequency.exponentialRampToValueAtTime(1750, now + 0.14);
    f2.Q.value = 7.5;

    const breathGain = this.ctx.createGain();
    breathGain.gain.setValueAtTime(0.001, now);
    breathGain.gain.linearRampToValueAtTime(0.45, now + 0.045);
    breathGain.gain.exponentialRampToValueAtTime(0.001, now + 0.34);

    breathNoise.connect(f1).connect(breathGain);
    breathNoise.connect(f2).connect(breathGain);
    breathGain.connect(dest);
    breathNoise.start(now);
    breathNoise.stop(now + 0.38);

    // 2. Razor supersonic vacuum blade whip
    const whipNoise = this.ctx.createBufferSource();
    whipNoise.buffer = this.noiseBuffer;
    const whipFilter = this.ctx.createBiquadFilter();
    whipFilter.type = 'bandpass';
    whipFilter.frequency.setValueAtTime(4200, now + 0.05);
    whipFilter.frequency.exponentialRampToValueAtTime(620, now + 0.42);
    whipFilter.Q.value = 2.6;
    const whipGain = this.ctx.createGain();
    whipGain.gain.setValueAtTime(0.001, now + 0.04);
    whipGain.gain.linearRampToValueAtTime(0.62, now + 0.08);
    whipGain.gain.exponentialRampToValueAtTime(0.001, now + 0.48);
    whipNoise.connect(whipFilter).connect(whipGain).connect(dest);
    whipNoise.start(now + 0.04);
    whipNoise.stop(now + 0.52);

    // 3. Sharp metallic harmonic cleave ring
    const ring = this.ctx.createOscillator();
    const ringGain = this.ctx.createGain();
    ring.type = 'sine';
    ring.frequency.setValueAtTime(1920, now + 0.06);
    ring.frequency.exponentialRampToValueAtTime(540, now + 0.38);
    ringGain.gain.setValueAtTime(0.24, now + 0.06);
    ringGain.gain.exponentialRampToValueAtTime(0.001, now + 0.42);
    ring.connect(ringGain).connect(dest);
    ring.start(now + 0.06);
    ring.stop(now + 0.45);
  }

  /** Massive Whitebeard-style Quake Fist air-shatter + bass drop + anime boom. */
  public playQuakeBoom(position?: THREE.Vector3): void {
    this.unlock();
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;

    const now = this.ctx.currentTime;
    const dest = this.createPanner(position);

    // 1. Glass/air crack snap on hitstop beat
    const crack = this.ctx.createBufferSource();
    crack.buffer = this.noiseBuffer;
    const hp = this.ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.setValueAtTime(2400, now);
    const cGain = this.ctx.createGain();
    cGain.gain.setValueAtTime(0.55, now);
    cGain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    crack.connect(hp).connect(cGain).connect(dest);
    crack.start(now);
    crack.stop(now + 0.18);

    // 2. Massive sub-bass anime impact drop
    const sub = this.ctx.createOscillator();
    const sGain = this.ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(165, now + 0.02);
    sub.frequency.exponentialRampToValueAtTime(26, now + 0.72);
    sGain.gain.setValueAtTime(0.75, now + 0.02);
    sGain.gain.exponentialRampToValueAtTime(0.001, now + 0.78);
    sub.connect(sGain).connect(dest);
    sub.start(now + 0.02);
    sub.stop(now + 0.82);

    // 3. Shockwave rumble burst
    const roar = this.ctx.createBufferSource();
    roar.buffer = this.noiseBuffer;
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(1400, now + 0.03);
    lp.frequency.exponentialRampToValueAtTime(180, now + 0.85);
    const rGain = this.ctx.createGain();
    rGain.gain.setValueAtTime(0.55, now + 0.03);
    rGain.gain.exponentialRampToValueAtTime(0.001, now + 0.92);
    roar.connect(lp).connect(rGain).connect(dest);
    roar.start(now + 0.03);
    roar.stop(now + 0.96);
  }

  /** Crisp electric finger-flick Hollow Energy Orb release snap. */
  public playHollowSnap(position?: THREE.Vector3): void {
    this.unlock();
    if (!this.ctx || !this.masterGain) return;

    const now = this.ctx.currentTime;
    const dest = this.createPanner(position);

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(1280, now);
    osc.frequency.exponentialRampToValueAtTime(160, now + 0.24);

    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1600, now);
    bp.Q.value = 2.5;

    gain.gain.setValueAtTime(0.38, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
    osc.connect(bp).connect(gain).connect(dest);
    osc.start(now);
    osc.stop(now + 0.3);
  }

  /** 360° spatial scan pulse sweep chime. */
  public playScanPulse(): void {
    this.unlock();
    if (!this.ctx || !this.masterGain) return;

    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(340, now);
    osc.frequency.exponentialRampToValueAtTime(1180, now + 0.85);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.18, now + 0.14);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 1.15);
    osc.connect(gain).connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 1.2);
  }

  /** Deep relativistic black hole gravitational drop & vortex roar. */
  public playBlackHoleIgnition(position?: THREE.Vector3): void {
    this.unlock();
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;

    const now = this.ctx.currentTime;
    const dest = this.createPanner(position);

    // Massive sub-bass singularity drop
    const sub = this.ctx.createOscillator();
    const subGain = this.ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(110, now);
    sub.frequency.exponentialRampToValueAtTime(24, now + 2.6);
    subGain.gain.setValueAtTime(0.001, now);
    subGain.gain.linearRampToValueAtTime(0.7, now + 0.35);
    subGain.gain.exponentialRampToValueAtTime(0.001, now + 3.2);
    sub.connect(subGain).connect(dest);
    sub.start(now);
    sub.stop(now + 3.3);

    // Gravitational shear wind spiral
    const vortex = this.ctx.createBufferSource();
    vortex.buffer = this.noiseBuffer;
    vortex.loop = true;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(180, now);
    bp.frequency.exponentialRampToValueAtTime(1400, now + 2.4);
    bp.frequency.exponentialRampToValueAtTime(90, now + 5.2);
    bp.Q.value = 3.5;
    const vGain = this.ctx.createGain();
    vGain.gain.setValueAtTime(0.001, now);
    vGain.gain.linearRampToValueAtTime(0.45, now + 1.2);
    vGain.gain.exponentialRampToValueAtTime(0.001, now + 5.6);
    vortex.connect(bp).connect(vGain).connect(dest);
    vortex.start(now);
    vortex.stop(now + 5.8);
  }

  /** Ethereal floating 360° deep-space ambient harmonic drone. */
  public startCosmicAmbience(): void {
    this.unlock();
    if (!this.ctx || !this.masterGain || this.cosmicNodes.length > 0) return;

    const now = this.ctx.currentTime;
    this.cosmicGain = this.ctx.createGain();
    this.cosmicGain.gain.setValueAtTime(0.0001, now);
    this.cosmicGain.gain.linearRampToValueAtTime(0.22, now + 2.5);
    this.cosmicGain.connect(this.masterGain);

    // Warm wide open cosmic fifth/ninth chord (D2, A2, E3, F#3, A3)
    const chord = [73.42, 110.0, 164.81, 185.0, 220.0];
    chord.forEach((freq, idx) => {
      if (!this.ctx || !this.cosmicGain) return;
      const osc = this.ctx.createOscillator();
      const lfo = this.ctx.createOscillator();
      const lfoGain = this.ctx.createGain();
      const voiceGain = this.ctx.createGain();

      osc.type = idx < 2 ? 'sine' : 'triangle';
      osc.frequency.setValueAtTime(freq, now);

      lfo.type = 'sine';
      lfo.frequency.setValueAtTime(0.11 + idx * 0.04, now);
      lfoGain.gain.setValueAtTime(1.2 + idx * 0.35, now);
      lfo.connect(lfoGain).connect(osc.frequency);

      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(520 + idx * 140, now);

      voiceGain.gain.value = 0.22 / (1 + idx * 0.3);
      osc.connect(filter).connect(voiceGain).connect(this.cosmicGain);
      osc.start(now);
      lfo.start(now);

      this.cosmicNodes.push(osc, lfo, lfoGain, filter, voiceGain);
    });
  }

  public stopCosmicAmbience(): void {
    if (!this.ctx || this.cosmicNodes.length === 0) return;
    const now = this.ctx.currentTime;
    if (this.cosmicGain) {
      this.cosmicGain.gain.setTargetAtTime(0.0001, now, 0.35);
    }
    const toStop = [...this.cosmicNodes];
    this.cosmicNodes = [];
    this.cosmicGain = null;
    window.setTimeout(() => {
      toStop.forEach((n) => {
        if ('stop' in n && typeof (n as OscillatorNode).stop === 'function') {
          try { (n as OscillatorNode).stop(); } catch { /* noop */ }
        }
        try { n.disconnect(); } catch { /* noop */ }
      });
    }, 900);
  }
}
