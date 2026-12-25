import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { AnimeTextureAtlas } from './AnimeTextureAtlas';

export type BundledModelId =
  | 'house'
  | 'gazebo'
  | 'market_stall'
  | 'well'
  | 'cart'
  | 'bonfire'
  | 'barrel'
  | 'crate'
  | 'boat_sail'
  | 'dock'
  | 'tree_1'
  | 'tree_4'
  | 'katana'
  | 'knight';

export interface BakedModelPart {
  name: string;
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
  localCenter: THREE.Vector3;
  halfSize: THREE.Vector3;
  radius: number;
  tintHex: number;
  triCount: number;
}

export interface BakedModelTemplate {
  id: string;
  parts: BakedModelPart[];
  totalHeight: number;
  totalRadius: number;
}

const BUNDLED_MODEL_FILES: Record<BundledModelId, string> = {
  house: 'models/house.glb',
  gazebo: 'models/gazebo.glb',
  market_stall: 'models/market_stall.glb',
  well: 'models/well.glb',
  cart: 'models/cart.glb',
  bonfire: 'models/bonfire.glb',
  barrel: 'models/barrel.glb',
  crate: 'models/crate.glb',
  boat_sail: 'models/boat_sail.glb',
  dock: 'models/dock.glb',
  tree_1: 'models/tree_1.glb',
  tree_4: 'models/tree_4.glb',
  katana: 'models/katana.glb',
  knight: 'models/knight.glb'
};

/**
 * Loads bundled CC0 stylized GLB models (Quaternius CC0-1.0) AND user-imported
 * Sketchfab / local `.glb` models via Three.js `GLTFLoader`, automatically
 * converting materials to crisp 3-band anime cel-shading (`MeshToonMaterial`)
 * and baking clean sub-meshes ready for real-time 3D multi-chop slicing!
 */
export class ModelLibrary {
  private loader = new GLTFLoader();
  private cache = new Map<string, BakedModelTemplate>();
  private inflight = new Map<string, Promise<BakedModelTemplate | null>>();

  constructor(private readonly atlas: AnimeTextureAtlas) {}

  public getBaseUrl(): string {
    const meta = import.meta as ImportMeta & { env?: { BASE_URL?: string } };
    const base = meta.env?.BASE_URL || './';
    return base.endsWith('/') ? base : `${base}/`;
  }

  public async loadBundled(id: BundledModelId): Promise<BakedModelTemplate | null> {
    const cached = this.cache.get(id);
    if (cached) return cached;

    const existing = this.inflight.get(id);
    if (existing) return existing;

    const url = `${this.getBaseUrl()}${BUNDLED_MODEL_FILES[id]}`;
    const promise = this.loadFromUrl(id, url);
    this.inflight.set(id, promise);
    const result = await promise;
    this.inflight.delete(id);
    return result;
  }

  public async preloadAllBundled(): Promise<Map<BundledModelId, BakedModelTemplate>> {
    const ids = Object.keys(BUNDLED_MODEL_FILES) as BundledModelId[];
    const results = await Promise.all(ids.map(async (id) => [id, await this.loadBundled(id)] as const));
    const map = new Map<BundledModelId, BakedModelTemplate>();
    for (const [id, tpl] of results) {
      if (tpl) map.set(id, tpl);
    }
    return map;
  }

  /**
   * Loads ANY user-selected free `.glb` / `.gltf` downloaded from Sketchfab or
   * locally, converts it to cel-shaded anime style, and returns a spawnable template!
   */
  public async loadFromFile(file: File): Promise<BakedModelTemplate | null> {
    const blobUrl = URL.createObjectURL(file);
    try {
      const cleanName = file.name.replace(/\.(glb|gltf)$/i, '');
      const tpl = await this.loadFromUrl(`user-${cleanName}-${Date.now()}`, blobUrl);
      return tpl;
    } finally {
      URL.revokeObjectURL(blobUrl);
    }
  }

  private async loadFromUrl(id: string, url: string): Promise<BakedModelTemplate | null> {
    try {
      const gltf = await this.loader.loadAsync(url);
      const tpl = this.bakeSceneToTemplate(id, gltf.scene);
      if (tpl) this.cache.set(id, tpl);
      return tpl;
    } catch (err) {
      console.warn(`[ModelLibrary] Failed to load ${id} (${url}):`, err);
      return null;
    }
  }

  private stylizeMaterial(srcMat: THREE.Material): { mat: THREE.MeshToonMaterial; tintHex: number } {
    let colorHex = 0xd8dee9;
    let map: THREE.Texture | null = null;
    let vertexColors = false;

    const anyMat = srcMat as THREE.MeshStandardMaterial;
    if (anyMat.color instanceof THREE.Color) {
      // Boost saturation slightly so imported GLB models pop in bright anime sunlight!
      const hsl = { h: 0, s: 0, l: 0 };
      anyMat.color.getHSL(hsl);
      const boosted = new THREE.Color().setHSL(
        hsl.h,
        Math.min(1, hsl.s * 1.18),
        Math.min(0.92, Math.max(0.16, hsl.l * 1.08))
      );
      colorHex = boosted.getHex();
    }
    if (anyMat.map instanceof THREE.Texture) {
      map = anyMat.map;
      map.colorSpace = THREE.SRGBColorSpace;
    }
    if (anyMat.vertexColors) {
      vertexColors = true;
    }

    const mat = new THREE.MeshToonMaterial({
      color: map ? 0xffffff : colorHex,
      map,
      vertexColors,
      gradientMap: this.atlas.toonGradient
    });

    return { mat, tintHex: colorHex };
  }

  private bakeSceneToTemplate(id: string, root: THREE.Object3D): BakedModelTemplate | null {
    root.updateMatrixWorld(true);
    const fullBox = new THREE.Box3().setFromObject(root);
    if (fullBox.isEmpty()) return null;

    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    fullBox.getSize(size);
    fullBox.getCenter(center);

    const maxDim = Math.max(size.x, size.y, size.z, 0.001);
    const normScale = 1 / maxDim; // Normalized so max dimension = 1.0m; callers multiply by desired meters!
    const baseY = fullBox.min.y;

    const normMatrix = new THREE.Matrix4()
      .makeScale(normScale, normScale, normScale)
      .multiply(new THREE.Matrix4().makeTranslation(-center.x, -baseY, -center.z));

    const parts: BakedModelPart[] = [];

    root.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const srcGeo = obj.geometry as THREE.BufferGeometry | undefined;
      if (!srcGeo || !srcGeo.getAttribute('position')) return;

      // Bake world + normalization transform into geometry vertices
      const baked = srcGeo.clone();
      // Drop skinning attributes so baked rest-pose characters slice cleanly without skinning shaders!
      baked.deleteAttribute('skinIndex');
      baked.deleteAttribute('skinWeight');

      const combined = new THREE.Matrix4().multiplyMatrices(normMatrix, obj.matrixWorld);
      baked.applyMatrix4(combined);
      if (!baked.getAttribute('normal')) {
        baked.computeVertexNormals();
      }
      baked.computeBoundingBox();

      const partBox = baked.boundingBox!;
      if (partBox.isEmpty()) {
        baked.dispose();
        return;
      }

      const partCenter = new THREE.Vector3();
      const partSize = new THREE.Vector3();
      partBox.getCenter(partCenter);
      partBox.getSize(partSize);

      // Re-center each part around its own origin so slicing & physics pivot cleanly!
      baked.translate(-partCenter.x, -partCenter.y, -partCenter.z);
      baked.computeBoundingSphere();

      const firstSrcMat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
      const { mat, tintHex } = this.stylizeMaterial(firstSrcMat);

      const idxAttr = baked.getIndex();
      const posAttr = baked.getAttribute('position');
      const triCount = idxAttr ? idxAttr.count / 3 : posAttr.count / 3;

      parts.push({
        name: obj.name || id,
        geometry: baked,
        material: mat,
        localCenter: partCenter,
        halfSize: partSize.multiplyScalar(0.5),
        radius: Math.max(0.06, partSize.length() * 0.45),
        tintHex,
        triCount
      });
    });

    if (parts.length === 0) return null;

    return {
      id,
      parts,
      totalHeight: size.y * normScale,
      totalRadius: Math.hypot(size.x, size.z) * 0.5 * normScale
    };
  }
}
