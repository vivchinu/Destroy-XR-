import * as THREE from 'three';

/**
 * Generates crisp, lightweight (256x256) hand-painted-style cel-shaded anime
 * CanvasTextures once at startup so mountains, grass, Japanese roof tiles,
 * shoji walls, tree bark, sakura blossoms, cobblestones, and warrior robes
 * look rich and stylized without hurting Meta Quest 3 frame rate.
 */
export class AnimeTextureAtlas {
  public readonly toonGradient: THREE.DataTexture;
  public readonly rock: THREE.CanvasTexture;
  public readonly grass: THREE.CanvasTexture;
  public readonly cobble: THREE.CanvasTexture;
  public readonly roofTile: THREE.CanvasTexture;
  public readonly dojoWall: THREE.CanvasTexture;
  public readonly woodBark: THREE.CanvasTexture;
  public readonly sakuraLeaves: THREE.CanvasTexture;
  public readonly pineLeaves: THREE.CanvasTexture;
  public readonly kimono: THREE.CanvasTexture;
  public readonly water: THREE.CanvasTexture;
  public readonly animeFaceCalm: THREE.CanvasTexture;
  public readonly animeFacePanic: THREE.CanvasTexture;

  constructor() {
    this.toonGradient = this.createToonGradient();
    this.rock = this.createRockTexture();
    this.grass = this.createGrassTexture();
    this.cobble = this.createCobbleTexture();
    this.roofTile = this.createRoofTileTexture();
    this.dojoWall = this.createDojoWallTexture();
    this.woodBark = this.createWoodBarkTexture();
    this.sakuraLeaves = this.createFoliageTexture('#ff9ec4', '#ffd8e8', '#d45a8b');
    this.pineLeaves = this.createFoliageTexture('#6dc244', '#b8eb52', '#3d7d2e');
    this.kimono = this.createKimonoTexture();
    this.water = this.createWaterTexture();
    this.animeFaceCalm = this.createAnimeFaceTexture(false);
    this.animeFacePanic = this.createAnimeFaceTexture(true);
  }

  private createToonGradient(): THREE.DataTexture {
    const data = new Uint8Array([
      115, 115, 115, 255,
      192, 192, 192, 255,
      255, 255, 255, 255
    ]);
    const tex = new THREE.DataTexture(data, 3, 1, THREE.RGBAFormat);
    tex.minFilter = THREE.NearestFilter;
    tex.magFilter = THREE.NearestFilter;
    tex.generateMipmaps = false;
    tex.needsUpdate = true;
    return tex;
  }

  private makeCanvas(size = 256): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    return { canvas, ctx };
  }

  private finalize(canvas: HTMLCanvasElement, repeatX = 1, repeatY = 1): THREE.CanvasTexture {
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeatX, repeatY);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return tex;
  }

  private createRockTexture(): THREE.CanvasTexture {
    const { canvas, ctx } = this.makeCanvas(256);
    ctx.fillStyle = '#8b97a6';
    ctx.fillRect(0, 0, 256, 256);

    // Layered faceted anime cliff rock bands
    const bands = [
      { y: 0, h: 68, col: '#9aa7b8' },
      { y: 68, h: 60, col: '#7b8798' },
      { y: 128, h: 66, col: '#8d99a8' },
      { y: 194, h: 62, col: '#6e7b8d' }
    ];
    for (const b of bands) {
      ctx.fillStyle = b.col;
      ctx.beginPath();
      ctx.moveTo(0, b.y);
      ctx.lineTo(256, b.y + 8);
      ctx.lineTo(256, b.y + b.h);
      ctx.lineTo(0, b.y + b.h - 6);
      ctx.closePath();
      ctx.fill();
    }

    // Painterly stone highlight wedges
    ctx.fillStyle = 'rgba(225, 236, 248, 0.32)';
    for (let i = 0; i < 18; i++) {
      const x = (i * 47) % 240;
      const y = (i * 73) % 230;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + 32, y + 6);
      ctx.lineTo(x + 18, y + 24);
      ctx.closePath();
      ctx.fill();
    }

    // Bold anime ink strata cracks & subtle crosshatch shading
    ctx.strokeStyle = 'rgba(22, 30, 44, 0.55)';
    ctx.lineWidth = 2.4;
    for (let i = 0; i < 6; i++) {
      const y = 32 + i * 40;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(75, y + (i % 2 === 0 ? 10 : -8));
      ctx.lineTo(165, y - 4);
      ctx.lineTo(256, y + 6);
      ctx.stroke();
    }

    // Manga hatch marks in rock crevices
    ctx.strokeStyle = 'rgba(20, 26, 38, 0.34)';
    ctx.lineWidth = 1.5;
    for (let i = 0; i < 28; i++) {
      const x = (i * 37) % 246;
      const y = (i * 59) % 246;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + 9, y + 14);
      ctx.stroke();
    }

    return this.finalize(canvas, 2, 2);
  }

  private createGrassTexture(): THREE.CanvasTexture {
    const { canvas, ctx } = this.makeCanvas(256);
    ctx.fillStyle = '#6db84b';
    ctx.fillRect(0, 0, 256, 256);

    // Sunlit cel meadow patches
    for (let i = 0; i < 24; i++) {
      const x = (i * 53) % 256;
      const y = (i * 89) % 256;
      ctx.fillStyle = i % 2 === 0 ? 'rgba(148, 224, 78, 0.38)' : 'rgba(62, 134, 48, 0.28)';
      ctx.beginPath();
      ctx.ellipse(x, y, 28 + (i % 3) * 10, 16 + (i % 2) * 8, (i * 0.5) % Math.PI, 0, Math.PI * 2);
      ctx.fill();
    }

    // Crisp stylized anime grass tufts
    ctx.strokeStyle = '#3d7d32';
    ctx.lineWidth = 2;
    for (let i = 0; i < 54; i++) {
      const x = (i * 41 + 7) % 250;
      const y = (i * 67 + 13) % 250;
      ctx.beginPath();
      ctx.moveTo(x, y + 8);
      ctx.lineTo(x - 4, y);
      ctx.moveTo(x, y + 8);
      ctx.lineTo(x + 1, y - 3);
      ctx.moveTo(x, y + 8);
      ctx.lineTo(x + 5, y + 1);
      ctx.stroke();
    }

    // Tiny bright wildflowers
    for (let i = 0; i < 16; i++) {
      const x = (i * 71 + 19) % 248;
      const y = (i * 97 + 23) % 248;
      ctx.fillStyle = i % 3 === 0 ? '#fff6a6' : i % 3 === 1 ? '#ffffff' : '#ffb8d4';
      ctx.beginPath();
      ctx.arc(x, y, 2.4, 0, Math.PI * 2);
      ctx.fill();
    }

    return this.finalize(canvas, 8, 8);
  }

  private createCobbleTexture(): THREE.CanvasTexture {
    const { canvas, ctx } = this.makeCanvas(256);
    ctx.fillStyle = '#9c8364';
    ctx.fillRect(0, 0, 256, 256);

    const rows = 6;
    const cols = 4;
    const cellW = 256 / cols;
    const cellH = 256 / rows;

    for (let r = 0; r < rows; r++) {
      const offset = (r % 2) * (cellW * 0.5);
      for (let c = -1; c <= cols; c++) {
        const x = c * cellW + offset + 3;
        const y = r * cellH + 3;
        const w = cellW - 6;
        const h = cellH - 6;

        ctx.fillStyle = (r + c) % 3 === 0 ? '#c9b291' : (r + c) % 2 === 0 ? '#bda382' : '#b29774';
        ctx.beginPath();
        ctx.roundRect(x, y, w, h, 7);
        ctx.fill();

        // Top sunlit highlight edge
        ctx.fillStyle = 'rgba(255, 248, 232, 0.34)';
        ctx.fillRect(x + 5, y + 3, w - 10, 5);

        // Bold ink outline around flagstone
        ctx.strokeStyle = 'rgba(34, 28, 22, 0.65)';
        ctx.lineWidth = 2.2;
        ctx.stroke();
      }
    }

    return this.finalize(canvas, 2, 10);
  }

  private createRoofTileTexture(): THREE.CanvasTexture {
    const { canvas, ctx } = this.makeCanvas(256);
    ctx.fillStyle = '#243c69';
    ctx.fillRect(0, 0, 256, 256);

    const rows = 8;
    const cols = 8;
    const w = 256 / cols;
    const h = 256 / rows;

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const x = c * w;
        const y = r * h;

        // Scalloped kawara ceramic tile base
        ctx.fillStyle = (r + c) % 2 === 0 ? '#2b477a' : '#213863';
        ctx.fillRect(x, y, w, h);

        // Bright anime ceramic glaze specular streak
        ctx.fillStyle = 'rgba(130, 184, 245, 0.34)';
        ctx.fillRect(x + 4, y + 3, w * 0.42, h - 8);

        // Dark scalloped shadow lip
        ctx.strokeStyle = '#0f192d';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(x + w * 0.5, y + h * 0.68, w * 0.52, 0.1 * Math.PI, 0.9 * Math.PI);
        ctx.stroke();

        // Vertical tile rib
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x, y + h);
        ctx.stroke();
      }
    }

    return this.finalize(canvas, 3, 2);
  }

  private createDojoWallTexture(): THREE.CanvasTexture {
    const { canvas, ctx } = this.makeCanvas(256);
    // Warm traditional Japanese plaster base
    ctx.fillStyle = '#f2ede2';
    ctx.fillRect(0, 0, 256, 256);

    // Subtle paper/plaster horizontal grain
    ctx.fillStyle = 'rgba(195, 182, 160, 0.25)';
    for (let y = 0; y < 256; y += 10) {
      ctx.fillRect(0, y, 256, 2);
    }

    // Dark cedar timber structural columns & crossbeams
    ctx.fillStyle = '#3b2920';
    ctx.fillRect(0, 0, 22, 256);
    ctx.fillRect(234, 0, 22, 256);
    ctx.fillRect(0, 0, 256, 20);
    ctx.fillRect(0, 226, 256, 30);
    ctx.fillRect(0, 120, 256, 14);

    // Shoji lattice panel accent in upper half
    ctx.fillStyle = '#fbfaf5';
    ctx.fillRect(36, 32, 184, 78);
    ctx.strokeStyle = '#4a352a';
    ctx.lineWidth = 3;
    ctx.strokeRect(36, 32, 184, 78);

    ctx.lineWidth = 2;
    for (let x = 66; x < 216; x += 30) {
      ctx.beginPath();
      ctx.moveTo(x, 32);
      ctx.lineTo(x, 110);
      ctx.stroke();
    }
    for (let y = 58; y < 105; y += 26) {
      ctx.beginPath();
      ctx.moveTo(36, y);
      ctx.lineTo(220, y);
      ctx.stroke();
    }

    // Crisp ink edge lines along timber
    ctx.strokeStyle = '#141114';
    ctx.lineWidth = 2.4;
    ctx.strokeRect(1, 1, 254, 254);

    return this.finalize(canvas, 1, 1);
  }

  private createWoodBarkTexture(): THREE.CanvasTexture {
    const { canvas, ctx } = this.makeCanvas(256);
    ctx.fillStyle = '#6c4932';
    ctx.fillRect(0, 0, 256, 256);

    // Cel-shaded vertical bark strips
    for (let x = 0; x < 256; x += 18) {
      ctx.fillStyle = x % 36 === 0 ? '#7d553b' : '#593b28';
      ctx.fillRect(x, 0, 12, 256);
    }

    // Bold ink vertical bark grooves & knots
    ctx.strokeStyle = '#241710';
    ctx.lineWidth = 2.6;
    for (let i = 0; i < 12; i++) {
      const x = 10 + i * 21;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x + (i % 2 === 0 ? 5 : -5), 110);
      ctx.lineTo(x - 2, 256);
      ctx.stroke();
    }

    ctx.beginPath();
    ctx.ellipse(128, 124, 14, 22, 0.1, 0, Math.PI * 2);
    ctx.stroke();

    return this.finalize(canvas, 1, 2);
  }

  private createFoliageTexture(baseHex: string, lightHex: string, darkHex: string): THREE.CanvasTexture {
    const { canvas, ctx } = this.makeCanvas(256);
    ctx.fillStyle = baseHex;
    ctx.fillRect(0, 0, 256, 256);

    // Shadow leaf clusters
    ctx.fillStyle = darkHex;
    for (let i = 0; i < 34; i++) {
      const x = (i * 57) % 256;
      const y = (i * 83) % 256;
      ctx.beginPath();
      ctx.arc(x, y, 16 + (i % 3) * 7, 0, Math.PI * 2);
      ctx.fill();
    }

    // Mid-tone base leaf tufts
    ctx.fillStyle = baseHex;
    for (let i = 0; i < 40; i++) {
      const x = (i * 43 + 17) % 256;
      const y = (i * 71 + 9) % 256;
      ctx.beginPath();
      ctx.arc(x, y, 14 + (i % 4) * 5, 0, Math.PI * 2);
      ctx.fill();
    }

    // Sunlit cel-shaded highlight blossoms/leaves
    ctx.fillStyle = lightHex;
    for (let i = 0; i < 32; i++) {
      const x = (i * 61 + 29) % 256;
      const y = (i * 47 + 15) % 256;
      ctx.beginPath();
      ctx.arc(x, y, 9 + (i % 3) * 4, 0, Math.PI * 2);
      ctx.fill();
    }

    // Crisp manga ink arcs accenting leaf clumps
    ctx.strokeStyle = 'rgba(20, 24, 34, 0.42)';
    ctx.lineWidth = 2.2;
    for (let i = 0; i < 20; i++) {
      const x = (i * 67 + 12) % 244;
      const y = (i * 53 + 18) % 244;
      ctx.beginPath();
      ctx.arc(x, y, 13, 0.15 * Math.PI, 0.85 * Math.PI);
      ctx.stroke();
    }

    return this.finalize(canvas, 2, 2);
  }

  private createKimonoTexture(): THREE.CanvasTexture {
    const { canvas, ctx } = this.makeCanvas(256);
    ctx.fillStyle = '#e8ecf5';
    ctx.fillRect(0, 0, 256, 256);

    // Classic Japanese wave / diamond hem motif
    ctx.strokeStyle = 'rgba(28, 36, 56, 0.42)';
    ctx.lineWidth = 3;
    for (let y = 24; y < 256; y += 32) {
      for (let x = 0; x < 256; x += 32) {
        const ox = (y / 32) % 2 === 0 ? 0 : 16;
        ctx.beginPath();
        ctx.arc(x + ox, y, 15, Math.PI, 0);
        ctx.stroke();
      }
    }

    // Obi waist sash across center
    ctx.fillStyle = '#1d2230';
    ctx.fillRect(0, 114, 256, 28);
    ctx.fillStyle = '#f2c14e';
    ctx.fillRect(0, 124, 256, 8);

    return this.finalize(canvas, 1, 1);
  }

  private createWaterTexture(): THREE.CanvasTexture {
    const { canvas, ctx } = this.makeCanvas(256);
    ctx.fillStyle = '#2998e3';
    ctx.fillRect(0, 0, 256, 256);

    // Crisp cel-shaded anime water caustic ribbons
    ctx.strokeStyle = 'rgba(205, 244, 255, 0.65)';
    ctx.lineWidth = 4;
    for (let y = 18; y < 256; y += 36) {
      ctx.beginPath();
      for (let x = 0; x <= 256; x += 32) {
        const wy = y + Math.sin((x / 256) * Math.PI * 4 + y) * 7;
        if (x === 0) ctx.moveTo(x, wy);
        else ctx.lineTo(x, wy);
      }
      ctx.stroke();
    }

    return this.finalize(canvas, 4, 4);
  }

  private createAnimeFaceTexture(panicked: boolean): THREE.CanvasTexture {
    const { canvas, ctx } = this.makeCanvas(256);
    // Warm cel-shaded anime skin base (wraps cleanly around sphere/head)
    ctx.fillStyle = '#f8cfb3';
    ctx.fillRect(0, 0, 256, 256);

    // Stylized dark hair cap across back & crown of head
    ctx.fillStyle = '#1d2233';
    ctx.fillRect(0, 0, 256, 78);
    // Spiky anime bangs hanging over forehead on front face (u ~ 0.5 -> x ~ 128)
    ctx.beginPath();
    ctx.moveTo(64, 72);
    ctx.lineTo(86, 108);
    ctx.lineTo(106, 76);
    ctx.lineTo(128, 112);
    ctx.lineTo(150, 76);
    ctx.lineTo(170, 106);
    ctx.lineTo(192, 72);
    ctx.closePath();
    ctx.fill();

    // Soft anime cheek blush
    ctx.fillStyle = 'rgba(244, 134, 134, 0.36)';
    ctx.beginPath();
    ctx.ellipse(94, 152, 13, 6, 0, 0, Math.PI * 2);
    ctx.ellipse(162, 152, 13, 6, 0, 0, Math.PI * 2);
    ctx.fill();

    if (panicked) {
      // Wide comedic O_O shocked anime eyes!
      [104, 152].forEach((ex) => {
        ctx.fillStyle = '#ffffff';
        ctx.strokeStyle = '#121520';
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.arc(ex, 132, 15, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#121520';
        ctx.beginPath();
        ctx.arc(ex, 133, 4.5, 0, Math.PI * 2);
        ctx.fill();
      });

      // Raised frantic eyebrows
      ctx.strokeStyle = '#141824';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(88, 109);
      ctx.lineTo(116, 114);
      ctx.moveTo(168, 109);
      ctx.lineTo(140, 114);
      ctx.stroke();

      // Open shouting anime mouth
      ctx.fillStyle = '#a82b3a';
      ctx.strokeStyle = '#121520';
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      ctx.ellipse(128, 168, 13, 15, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Iconic blue anime sweat drop!
      ctx.fillStyle = '#6ad8ff';
      ctx.strokeStyle = '#121520';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(182, 114);
      ctx.quadraticCurveTo(192, 134, 182, 138);
      ctx.quadraticCurveTo(172, 134, 182, 114);
      ctx.fill();
      ctx.stroke();
    } else {
      // Crisp determined cel-shaded anime eyes with bright white highlights
      [104, 152].forEach((ex) => {
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.ellipse(ex, 134, 13, 11, 0, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = '#1d2744';
        ctx.beginPath();
        ctx.ellipse(ex, 134, 8, 10, 0, 0, Math.PI * 2);
        ctx.fill();

        // Anime specular eye glint
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(ex - 3, 130, 3.2, 0, Math.PI * 2);
        ctx.fill();

        // Bold upper eyelid ink lash
        ctx.strokeStyle = '#11141d';
        ctx.lineWidth = 4.5;
        ctx.beginPath();
        ctx.arc(ex, 135, 13, Math.PI * 1.12, Math.PI * 1.88);
        ctx.stroke();
      });

      // Confident anime eyebrows
      ctx.strokeStyle = '#161b29';
      ctx.lineWidth = 3.6;
      ctx.beginPath();
      ctx.moveTo(90, 117);
      ctx.lineTo(116, 121);
      ctx.moveTo(166, 117);
      ctx.lineTo(140, 121);
      ctx.stroke();

      // Subtle anime smile
      ctx.strokeStyle = '#2a1a1a';
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      ctx.arc(128, 156, 12, 0.2 * Math.PI, 0.8 * Math.PI);
      ctx.stroke();
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return tex;
  }
}
