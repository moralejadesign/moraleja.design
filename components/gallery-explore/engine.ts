import {
  CanvasTexture,
  Euler,
  Mesh,
  PerspectiveCamera,
  PlaneGeometry,
  Quaternion,
  Scene,
  ShaderMaterial,
  Texture,
  Vector2,
  Vector3,
  VideoTexture,
  WebGLRenderer,
} from "three";

export type ExploreMode = "wall" | "drift";

export interface ExploreAsset {
  id: number;
  url: string;
  type: string;
}

export interface ScreenRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

interface EngineOptions {
  container: HTMLElement;
  assets: ExploreAsset[];
  mode: ExploreMode;
  onProgress: (loaded: number, total: number) => void;
  onReady: () => void;
  onHover: (assetId: number | null) => void;
  onSelect: (assetId: number) => void;
}

/** One gallery piece: its picture and proportions, shared by every tile showing it */
interface Piece {
  asset: ExploreAsset;
  texture: Texture | null;
  /** width / height */
  aspect: number;
}

interface Pose {
  position: Vector3;
  quaternion: Quaternion;
  width: number;
  height: number;
  /** 1 follows the wall's curve, 0 is flat */
  bend: number;
  alpha: number;
  dim: number;
}

interface Slot {
  column: number;
  y: number;
  height: number;
  /** Where the slot belongs once late pictures reveal their proportions; y and height ease to it */
  targetY: number;
  targetHeight: number;
}

interface Tile {
  piece: Piece;
  mesh: Mesh<PlaneGeometry, ShaderMaterial>;
  /** Wall slot. Null for the extra tiles that only exist in drift */
  slot: Slot | null;
  /** Drift position, each axis 0..1 of the volume */
  seed: Vector3;
  spin: Quaternion;
  delay: number;
  hover: number;
  /** Fade from card to picture */
  reveal: number;
}

const FOV = 50;
const TAN = Math.tan((FOV / 2) * (Math.PI / 180));

const TILE_WIDTH = 1.75;
const GAP = 0.14;
const COLUMN = TILE_WIDTH + GAP;
/** Vertical offset between neighbouring columns, so rows never line up */
const COLUMN_SHIFT = 1.37;
/** Curve radius of the wall, seen from inside */
const RADIUS_X = 11;
const RADIUS_Y = 24;

const ZOOM_MIN = 5;
const ZOOM_MAX = 14;

const DRIFT_DEPTH = 28;
const DRIFT_SIZE = 1.6;

const MODE_SECONDS = 1.5;
const MODE_STAGGER = 0.45;
const ENTER_SECONDS = 1.7;
const ENTER_STAGGER = 0.5;
const FLIGHT_SECONDS = 0.7;
/** How long to wait for pictures before hanging the wall without the stragglers */
const LOAD_TIMEOUT = 8000;
/** Videos keep loading behind the hung wall, but not forever */
const VIDEO_TIMEOUT = 45000;
const DRAG_THRESHOLD = 6;
/** Until a picture loads. On the wide side, so columns grow rather than shrink below the view */
const DEFAULT_ASPECT = 1.6;

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const mod = (v: number, n: number) => ((v % n) + n) % n;
/** Wraps v into -n/2..n/2 */
const wrap = (v: number, n: number) => mod(v + n / 2, n) - n / 2;
const smoothstep = (a: number, b: number, v: number) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
const easeInOut = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);
const easeOut = (t: number) => 1 - (1 - t) ** 4;
/** Frame-rate independent smoothing factor */
const damp = (rate: number, dt: number) => 1 - Math.exp(-rate * dt);

function random(seed: number) {
  const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}

const createPose = (): Pose => ({
  position: new Vector3(),
  quaternion: new Quaternion(),
  width: 1,
  height: 1,
  bend: 0,
  alpha: 1,
  dim: 0,
});

function mixPose(out: Pose, target: Pose, t: number) {
  out.position.lerp(target.position, t);
  out.quaternion.slerp(target.quaternion, t);
  out.width = mix(out.width, target.width, t);
  out.height = mix(out.height, target.height, t);
  out.bend = mix(out.bend, target.bend, t);
  out.alpha = mix(out.alpha, target.alpha, t);
  out.dim = mix(out.dim, target.dim, t);
}

const vertexShader = /* glsl */ `
  uniform vec2 uSize;
  uniform float uBend;
  varying vec2 vUv;
  void main() {
    vUv = uv;
    vec2 p = position.xy * uSize;
    float lift = p.x * p.x / ${(2 * RADIUS_X).toFixed(1)} + p.y * p.y / ${(2 * RADIUS_Y).toFixed(1)};
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position.xy, lift * uBend, 1.0);
  }
`;

// Colors stay in sRGB from texture to screen, so pieces match the DOM exactly
const fragmentShader = /* glsl */ `
  uniform sampler2D uMap;
  uniform float uHasMap;
  uniform float uMapAspect;
  uniform vec2 uSize;
  uniform float uAlpha;
  uniform float uDim;
  varying vec2 vUv;
  void main() {
    float aspect = uSize.x / uSize.y;
    vec2 cover = aspect > uMapAspect ? vec2(1.0, uMapAspect / aspect) : vec2(aspect / uMapAspect, 1.0);
    vec4 texel = texture2D(uMap, (vUv - 0.5) * cover + 0.5);
    vec3 card = vec3(0.09);
    vec3 color = mix(card, mix(card, texel.rgb, texel.a), uHasMap);
    gl_FragColor = vec4(mix(color, vec3(0.039), uDim), uAlpha);
  }
`;

const optimizedUrl = (url: string, width: number) =>
  `/_next/image?url=${encodeURIComponent(url)}&w=${width}&q=75`;

async function loadImage(url: string, width: number): Promise<HTMLImageElement> {
  const image = new Image();
  image.src = optimizedUrl(url, width);
  await image.decode();
  return image;
}

/** Grabs a still from near the start of a video */
function loadVideoStill(url: string, signal: AbortSignal): Promise<HTMLCanvasElement> {
  return new Promise((resolve, reject) => {
    const video = document.createElement("video");
    const release = () => {
      video.removeAttribute("src");
      video.load();
    };
    const fail = () => {
      release();
      reject(new Error("Video still unavailable"));
    };
    signal.addEventListener("abort", fail, { once: true });
    video.crossOrigin = "anonymous";
    video.muted = true;
    video.playsInline = true;
    video.preload = "metadata";
    video.onerror = () => {
      video.onerror = null;
      signal.removeEventListener("abort", fail);
      fail();
    };
    video.onloadedmetadata = () => {
      video.currentTime = Math.min(1, Math.max(0.1, video.duration * 0.1 || 0));
    };
    video.onseeked = () => {
      const canvas = document.createElement("canvas");
      const scale = Math.min(1, 640 / video.videoWidth);
      canvas.width = Math.round(video.videoWidth * scale);
      canvas.height = Math.round(video.videoHeight * scale);
      canvas.getContext("2d")?.drawImage(video, 0, 0, canvas.width, canvas.height);
      video.onerror = null;
      signal.removeEventListener("abort", fail);
      release();
      resolve(canvas);
    };
    video.src = url;
  });
}

export class ExploreEngine {
  private renderer: WebGLRenderer;
  private scene = new Scene();
  private camera = new PerspectiveCamera(FOV, 1, 0.1, 100);
  private geometry = new PlaneGeometry(1, 1, 12, 8);
  private placeholder = new Texture();
  private pieces: Piece[];
  private tiles: Tile[] = [];
  private columnHeights: number[] = [];
  private columnTargets: number[] = [];
  private reflowing = false;
  private abort = new AbortController();
  private resizeObserver: ResizeObserver;

  private width = 1;
  private height = 1;
  private frame = 0;
  private lastTime = 0;
  private disposed = false;
  private hung = false;
  private paused = false;
  private readonly reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  private readonly coarse = window.matchMedia("(pointer: coarse)").matches;

  private mode: ExploreMode;
  /** 0 is wall, 1 is drift */
  private modeClock: number;
  private enterClock = 0;

  private wallPan = new Vector2();
  private driftPan = new Vector2();
  private travel = 0;
  private velocity = new Vector2();
  private travelVelocity = 0;
  private idle = 0;
  private zoom = 10;
  private zoomTarget = 10;

  private pointers = new Map<number, Vector2>();
  private pointer = new Vector2();
  private pointerInside = false;
  private parallax = new Vector2();
  private dragDistance = 0;
  private lastPinch = 0;
  private hovered: Tile | null = null;

  private flown: { tile: Tile; rect: ScreenRect; progress: number; direction: 1 | -1; done?: () => void } | null = null;
  private sharpTexture: Texture | null = null;

  private video: HTMLVideoElement | null = null;
  private videoTexture: VideoTexture | null = null;
  private videoTile: Tile | null = null;

  private pose = createPose();
  private scratch = createPose();
  private euler = new Euler();
  private corner = new Vector3();

  constructor(private options: EngineOptions) {
    // Throws when WebGL is unavailable; the caller falls back to the grid
    this.renderer = new WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" });
    this.mode = options.mode;
    this.modeClock = this.mode === "drift" ? 1 : 0;
    this.pieces = options.assets.map((asset) => ({ asset, texture: null, aspect: DEFAULT_ASPECT }));

    const canvas = this.renderer.domElement;
    canvas.style.cssText = "display:block;width:100%;height:100%;touch-action:none;cursor:grab";
    canvas.setAttribute("aria-hidden", "true");
    options.container.appendChild(canvas);

    canvas.addEventListener("pointerdown", this.onPointerDown);
    canvas.addEventListener("pointermove", this.onPointerMove);
    canvas.addEventListener("pointerup", this.onPointerUp);
    canvas.addEventListener("pointercancel", this.onPointerUp);
    canvas.addEventListener("pointerleave", this.onPointerLeave);
    canvas.addEventListener("wheel", this.onWheel, { passive: false });

    this.resizeObserver = new ResizeObserver(this.resize);
    this.resizeObserver.observe(options.container);
    this.resize();
    // Narrow screens start further back so more than two columns fit
    this.zoom = this.zoomTarget = this.camera.aspect < 0.8 ? 13 : 10;

    void this.load();
  }

  // ---- Public controls ----

  setMode(mode: ExploreMode) {
    this.mode = mode;
    this.velocity.set(0, 0);
    this.travelVelocity = 0;
    if (this.reducedMotion) this.modeClock = mode === "drift" ? 1 : 0;
  }

  /** Positive moves closer */
  zoomBy(amount: number) {
    if (this.mode === "wall") {
      this.zoomTarget = clamp(this.zoomTarget - amount, ZOOM_MIN, ZOOM_MAX);
    } else {
      this.travelVelocity += amount * 4;
    }
  }

  panBy(x: number, y: number) {
    this.velocity.x += x;
    this.velocity.y += y;
  }

  getAspect(assetId: number) {
    return this.pieces.find((p) => p.asset.id === assetId)?.aspect;
  }

  /** Stops drawing while the viewer covers the canvas */
  setPaused(paused: boolean) {
    this.paused = paused;
  }

  /** Lifts the selected piece off and grows it to fill a screen rectangle */
  fly(assetId: number, rect: ScreenRect): Promise<void> {
    const tile = this.hovered?.piece.asset.id === assetId ? this.hovered : this.closestTile(assetId);
    this.setHovered(null);
    if (!tile) return Promise.resolve();
    this.settleFlight();
    void this.sharpen(tile);
    return new Promise((done) => {
      this.flown = { tile, rect, progress: this.reducedMotion ? 1 : 0, direction: 1, done };
      this.velocity.set(0, 0);
      this.travelVelocity = 0;
    });
  }

  /** Puts a piece where the viewer shows it, ready to land. If it isn't the one that flew out, the scene moves to it. */
  hold(assetId: number, rect: ScreenRect) {
    if (this.flown?.tile.piece.asset.id === assetId) return;
    this.settleFlight();
    const tile = this.closestTile(assetId);
    if (!tile) return;
    this.centerOn(tile);
    this.flown = { tile, rect, progress: 1, direction: 1 };
    void this.sharpen(tile);
  }

  /** Sends the piece back to its place */
  land() {
    if (!this.flown) return;
    this.flown.done?.();
    this.flown.done = undefined;
    this.flown.direction = -1;
    if (this.reducedMotion) this.flown.progress = 0;
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.frame);
    this.abort.abort();
    this.resizeObserver.disconnect();
    this.stopVideo();
    this.flown?.done?.();
    this.sharpTexture?.dispose();
    this.pieces.forEach((p) => p.texture?.dispose());
    this.tiles.forEach((t) => t.mesh.material.dispose());
    this.placeholder.dispose();
    this.geometry.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }

  // ---- Loading and layout ----

  private async load() {
    const total = this.pieces.length;
    // Separate queues, so heavy videos never hold up the pictures
    const images = this.pieces.filter((p) => p.asset.type !== "video");
    const videos = this.pieces.filter((p) => p.asset.type === "video");
    let loaded = 0;
    this.options.onProgress(0, total);

    const worker = async (queue: Piece[]) => {
      for (let piece = queue.shift(); piece && !this.disposed; piece = queue.shift()) {
        try {
          const isVideo = piece.asset.type === "video";
          const source = isVideo
            ? await loadVideoStill(piece.asset.url, AbortSignal.any([this.abort.signal, AbortSignal.timeout(VIDEO_TIMEOUT)]))
            : await this.loadStill(piece.asset.url);
          if (this.disposed) return;
          const texture = source instanceof HTMLCanvasElement ? new CanvasTexture(source) : new Texture(source);
          texture.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
          texture.needsUpdate = true;
          // Upload now, so the entrance doesn't stutter
          this.renderer.initTexture(texture);
          piece.texture = texture;
          piece.aspect = source.width / source.height;
          this.tiles.forEach((t) => t.piece === piece && this.setMap(t, texture, piece.aspect));
          if (this.hung) this.reflow();
        } catch {
          // The tile stays a plain card
        }
        if (this.disposed) return;
        loaded += 1;
        if (!this.hung) this.options.onProgress(loaded, total);
      }
    };

    const everything = Promise.all([
      ...Array.from({ length: 10 }, () => worker(images)),
      ...Array.from({ length: 3 }, () => worker(videos)),
    ]);
    await Promise.race([everything, new Promise((r) => setTimeout(r, LOAD_TIMEOUT))]);
    if (this.disposed) return;
    this.hang();
  }

  /** The optimizer can time out on the first request for a large original, so ask twice */
  private loadStill(url: string) {
    const width = this.coarse ? 384 : 640;
    return loadImage(url, width).catch((error) => {
      if (this.disposed) throw error;
      return loadImage(url, width);
    });
  }

  private hang() {
    this.hung = true;
    const ratio = Math.max(this.camera.aspect, window.screen.width / window.screen.height, 1);
    // Enough columns and rows to cover the view at the furthest zoom without a seam
    const viewHeight = 2 * TAN * ZOOM_MAX;
    const columns = clamp(Math.ceil((viewHeight * ratio) / COLUMN) + 2, 8, 22);
    this.columnHeights = Array.from({ length: columns }, () => 0);

    const fullHeight = viewHeight + 4;
    const placed = new Map<Piece, Vector2[]>();
    const spanX = columns * COLUMN;
    // The wall needs more tiles than there are pieces. Each slot takes the piece whose copies hang furthest away.
    const farthest = (x: number, y: number) => {
      let best = this.pieces[0];
      let bestDistance = -1;
      for (const piece of this.pieces) {
        const copies = placed.get(piece);
        if (!copies) return piece;
        const distance = Math.min(...copies.map((c) => Math.hypot(wrap(c.x - x, spanX), wrap(c.y - y, fullHeight))));
        if (distance > bestDistance) {
          best = piece;
          bestDistance = distance;
        }
      }
      return best;
    };
    while (placed.size < this.pieces.length || Math.min(...this.columnHeights) < fullHeight) {
      const column = this.columnHeights.indexOf(Math.min(...this.columnHeights));
      const top = this.columnHeights[column];
      const x = column * COLUMN;
      const hangsAt = top - column * COLUMN_SHIFT;
      const piece = farthest(x, hangsAt);
      placed.set(piece, [...(placed.get(piece) ?? []), new Vector2(x, hangsAt)]);
      const height = this.slotHeight(piece);
      const y = top + height / 2;
      this.addTile(piece, { column, y, height, targetY: y, targetHeight: height });
      this.columnHeights[column] += height + GAP;
    }
    this.columnTargets = [...this.columnHeights];
    const driftCount = this.coarse ? 260 : 420;
    for (let i = 0; this.tiles.length < driftCount; i++) this.addTile(this.pieces[i % this.pieces.length], null);

    if (this.reducedMotion) this.enterClock = 1;
    this.options.onReady();
    this.lastTime = performance.now();
    this.frame = requestAnimationFrame(this.tick);
  }

  private slotHeight(piece: Piece) {
    return TILE_WIDTH / clamp(piece.aspect, 0.5, 2.4);
  }

  /** Restacks every column with the proportions known so far */
  private reflow() {
    this.columnTargets.fill(0);
    for (const { slot, piece } of this.tiles) {
      if (!slot) continue;
      slot.targetHeight = this.slotHeight(piece);
      slot.targetY = this.columnTargets[slot.column] + slot.targetHeight / 2;
      this.columnTargets[slot.column] += slot.targetHeight + GAP;
    }
    this.reflowing = true;
  }

  private stepReflow(dt: number) {
    if (!this.reflowing) return;
    const t = damp(5, dt);
    let remaining = 0;
    this.columnHeights = this.columnHeights.map((height, i) => {
      remaining = Math.max(remaining, Math.abs(this.columnTargets[i] - height));
      return mix(height, this.columnTargets[i], t);
    });
    for (const { slot } of this.tiles) {
      if (!slot) continue;
      remaining = Math.max(remaining, Math.abs(slot.targetY - slot.y));
      slot.y = mix(slot.y, slot.targetY, t);
      slot.height = mix(slot.height, slot.targetHeight, t);
    }
    this.reflowing = remaining > 0.001;
  }

  private addTile(piece: Piece, slot: Tile["slot"]) {
    const i = this.tiles.length + 1;
    const material = new ShaderMaterial({
      vertexShader,
      fragmentShader,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        uMap: { value: this.placeholder },
        uHasMap: { value: 0 },
        uMapAspect: { value: 1 },
        uSize: { value: new Vector2(1, 1) },
        uBend: { value: 0 },
        uAlpha: { value: 1 },
        uDim: { value: 0 },
      },
    });
    const mesh = new Mesh(this.geometry, material);
    mesh.frustumCulled = false;
    this.scene.add(mesh);
    const tile: Tile = {
      piece,
      mesh,
      slot,
      // R3 sequence: scattered, but without clumps or holes
      seed: new Vector3(mod(i * 0.8191725, 1), mod(i * 0.6710436, 1), mod(i * 0.5497005, 1)),
      spin: new Quaternion().setFromEuler(
        new Euler((random(i) - 0.5) * 2.4, (random(i + 0.3) - 0.5) * 2.4, (random(i + 0.6) - 0.5) * 2.4)
      ),
      delay: random(i + 0.9),
      hover: 0,
      reveal: piece.texture ? 1 : 0,
    };
    this.tiles.push(tile);
    if (piece.texture) this.setMap(tile, piece.texture, piece.aspect);
  }

  private setMap(tile: Tile, texture: Texture, aspect: number) {
    const { uniforms } = tile.mesh.material;
    uniforms.uMap.value = texture;
    uniforms.uMapAspect.value = aspect;
  }

  private resize = () => {
    const { clientWidth, clientHeight } = this.options.container;
    if (!clientWidth || !clientHeight) return;
    this.width = clientWidth;
    this.height = clientHeight;
    this.camera.aspect = clientWidth / clientHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(clientWidth, clientHeight, false);
    if (this.hung) this.renderer.render(this.scene, this.camera);
  };

  // ---- Poses ----

  private wallPose(tile: Tile, out: Pose) {
    if (!tile.slot) {
      this.driftPose(tile, out);
      out.alpha = 0;
      return;
    }
    const { column, y: slotY, height } = tile.slot;
    const x = wrap(column * COLUMN + this.wallPan.x, this.columnHeights.length * COLUMN);
    // Every column loops on its own height, offset so rows never line up
    const y = wrap(-slotY + column * COLUMN_SHIFT + this.wallPan.y, this.columnHeights[column]);
    const yaw = x / RADIUS_X;
    out.position.set(Math.sin(yaw) * RADIUS_X, y, (1 - Math.cos(yaw)) * RADIUS_X + (y * y) / (2 * RADIUS_Y));
    out.quaternion.setFromEuler(this.euler.set(Math.atan(y / RADIUS_Y), -yaw, 0, "YXZ"));
    out.width = TILE_WIDTH;
    out.height = height;
    out.bend = 1;
    out.alpha = 1;
    out.dim = 0;
  }

  private driftSpan(out: Vector2) {
    const height = 2 * TAN * DRIFT_DEPTH * 0.8;
    return out.set(height * Math.max(this.camera.aspect, 0.7), height);
  }

  private span = new Vector2();
  private driftPose(tile: Tile, out: Pose) {
    const span = this.driftSpan(this.span);
    const depth = mod(tile.seed.z * DRIFT_DEPTH - this.travel, DRIFT_DEPTH);
    out.position.set(
      wrap(tile.seed.x * span.x + this.driftPan.x, span.x),
      wrap(tile.seed.y * span.y + this.driftPan.y, span.y),
      this.camera.position.z - depth
    );
    out.quaternion.identity();
    const root = Math.sqrt(clamp(tile.piece.aspect, 0.5, 2.4));
    out.width = DRIFT_SIZE * root;
    out.height = DRIFT_SIZE / root;
    out.bend = 0;
    // Pieces still loading stay out of the drift instead of floating as blank cards
    out.alpha = smoothstep(2, 4.5, depth) * tile.reveal;
    out.dim = smoothstep(DRIFT_DEPTH * 0.3, DRIFT_DEPTH * 0.97, depth);
  }

  /** Pose that covers a screen rectangle, just in front of the camera */
  private heldPose(rect: ScreenRect, out: Pose) {
    const distance = 4;
    const unit = (2 * TAN * distance) / this.height;
    const { x, y, z } = this.camera.position;
    out.position.set(
      x + (rect.left + rect.width / 2 - this.width / 2) * unit,
      y - (rect.top + rect.height / 2 - this.height / 2) * unit,
      z - distance
    );
    out.quaternion.identity();
    out.width = rect.width * unit;
    out.height = rect.height * unit;
    out.bend = 0;
    out.alpha = 1;
    out.dim = 0;
  }

  private slotPose(tile: Tile, out: Pose) {
    const local = this.modeClock * (1 + MODE_STAGGER) - tile.delay * MODE_STAGGER;
    const t = clamp(local, 0, 1);
    if (t >= 1) return this.driftPose(tile, out);
    this.wallPose(tile, out);
    if (t <= 0) return;
    this.driftPose(tile, this.scratch);
    mixPose(out, this.scratch, easeInOut(t));
    // Tumble and gather mid-flight, so the change reads as pieces coming loose
    const loose = Math.sin(t * Math.PI);
    out.quaternion.slerp(tile.spin, loose * 0.7);
    out.position.multiplyScalar(1 - loose * 0.22);
  }

  private tilePose(tile: Tile, out: Pose) {
    this.slotPose(tile, out);

    if (this.enterClock < 1) {
      const reach = clamp(Math.hypot(out.position.x, out.position.y) / 14, 0, 1);
      const delay = (reach * 0.6 + tile.delay * 0.4) * ENTER_STAGGER;
      const t = easeOut(clamp(this.enterClock * (1 + ENTER_STAGGER) - delay, 0, 1));
      // Rises from a distant cluster in the middle
      out.position.x *= t;
      out.position.y *= t;
      out.position.z = mix(-26 + tile.delay * 4, out.position.z, t);
      out.quaternion.slerp(tile.spin, (1 - t) * 0.6);
      out.dim = mix(1, out.dim, t);
      out.alpha *= smoothstep(0, 0.12, t);
    }

    const lift = 1 + tile.hover * 0.05;
    out.width *= lift;
    out.height *= lift;

    if (this.flown) {
      const t = easeInOut(this.flown.progress);
      if (this.flown.tile === tile) {
        this.heldPose(this.flown.rect, this.scratch);
        mixPose(out, this.scratch, t);
      } else {
        out.dim = mix(out.dim, 0.95, t);
      }
    }
  }

  // ---- Frame ----

  private tick = (time: number) => {
    this.frame = requestAnimationFrame(this.tick);
    const dt = Math.min((time - this.lastTime) / 1000, 0.05);
    this.lastTime = time;
    if (this.paused) return;

    this.enterClock = Math.min(1, this.enterClock + dt / ENTER_SECONDS);
    const modeTarget = this.mode === "drift" ? 1 : 0;
    const modeStep = dt / MODE_SECONDS;
    this.modeClock += clamp(modeTarget - this.modeClock, -modeStep, modeStep);

    this.stepFlight(dt);
    this.stepMotion(dt);
    this.stepReflow(dt);

    for (const tile of this.tiles) {
      tile.hover += ((tile === this.hovered ? 1 : 0) - tile.hover) * damp(12, dt);
      this.tilePose(tile, this.pose);
      const { mesh } = tile;
      const { position, quaternion, width, height, bend, alpha, dim } = this.pose;
      mesh.position.copy(position);
      mesh.quaternion.copy(quaternion);
      mesh.scale.set(width, height, 1);
      mesh.visible = alpha > 0.004;
      mesh.renderOrder = this.flown?.tile === tile ? 1 : 0;
      const { uniforms } = mesh.material;
      uniforms.uSize.value.set(width, height);
      if (uniforms.uMap.value !== this.placeholder) tile.reveal = Math.min(1, tile.reveal + dt / 0.4);
      uniforms.uHasMap.value = tile.reveal;
      uniforms.uBend.value = bend;
      uniforms.uAlpha.value = alpha;
      uniforms.uDim.value = dim;
    }

    this.renderer.render(this.scene, this.camera);
    this.updateHover();
  };

  private stepFlight(dt: number) {
    const { flown } = this;
    if (!flown) return;
    flown.progress = clamp(flown.progress + (flown.direction * dt) / FLIGHT_SECONDS, 0, 1);
    if (flown.direction === 1 && flown.progress === 1) {
      flown.done?.();
      flown.done = undefined;
    } else if (flown.direction === -1 && flown.progress === 0) {
      this.settleFlight();
    }
  }

  private stepMotion(dt: number) {
    const dragging = this.pointers.size > 0;
    const free = !this.flown;
    this.idle += ((free && !dragging && !this.reducedMotion ? 1 : 0) - this.idle) * damp(2, dt);

    if (!dragging) {
      this.move(this.velocity.x * dt, this.velocity.y * dt);
      this.velocity.multiplyScalar(Math.exp(-3.2 * dt));
    }
    this.travelVelocity *= Math.exp(-3 * dt);

    if (this.mode === "wall") {
      this.wallPan.x -= 0.16 * this.idle * dt;
      this.wallPan.y += 0.05 * this.idle * dt;
    } else {
      // Slows under the cursor, so a piece is easy to catch
      const cruise = (this.hovered ? 0.25 : 1) * this.idle;
      this.advance((this.travelVelocity + cruise) * dt);
    }

    this.zoom += (this.zoomTarget - this.zoom) * damp(7, dt);
    const sway = this.pointerInside && free && !this.coarse && !this.reducedMotion ? 0.35 : 0;
    this.parallax.x += (this.pointer.x * sway - this.parallax.x) * damp(3, dt);
    this.parallax.y += (this.pointer.y * sway - this.parallax.y) * damp(3, dt);
    this.camera.position.set(this.parallax.x, this.parallax.y, mix(this.zoom, 10, this.modeClock));
    this.camera.updateMatrixWorld();
  }

  /** Moves through the drift along the cursor's line of sight, so what you point at stays under it */
  private advance(distance: number) {
    this.travel += distance;
    if (!this.pointerInside || Math.abs(this.travelVelocity) < 0.4) return;
    this.driftPan.x -= this.pointer.x * TAN * this.camera.aspect * distance;
    this.driftPan.y -= this.pointer.y * TAN * distance;
  }

  private move(x: number, y: number) {
    const pan = this.mode === "wall" ? this.wallPan : this.driftPan;
    pan.x += x;
    pan.y += y;
  }

  // ---- Flight helpers ----

  private settleFlight() {
    this.flown?.done?.();
    const tile = this.flown?.tile;
    this.flown = null;
    if (tile?.piece.texture) this.setMap(tile, tile.piece.texture, tile.piece.aspect);
    this.sharpTexture?.dispose();
    this.sharpTexture = null;
  }

  private async sharpen(tile: Tile) {
    if (tile.piece.asset.type === "video") return;
    try {
      const image = await loadImage(tile.piece.asset.url, 1200);
      if (this.disposed || this.flown?.tile !== tile) return;
      const texture = new Texture(image);
      texture.needsUpdate = true;
      this.sharpTexture = texture;
      this.setMap(tile, texture, image.width / image.height);
    } catch {
      // Keep the regular texture
    }
  }

  private closestTile(assetId: number) {
    let best: Tile | null = null;
    let bestDistance = Infinity;
    for (const tile of this.tiles) {
      if (tile.piece.asset.id !== assetId || (this.mode === "wall" && !tile.slot)) continue;
      const { x, y } = tile.mesh.position;
      const distance = Math.hypot(x, y);
      if (distance < bestDistance) {
        best = tile;
        bestDistance = distance;
      }
    }
    return best;
  }

  private centerOn(tile: Tile) {
    if (this.mode === "wall" && tile.slot) {
      this.wallPan.x = -tile.slot.column * COLUMN;
      this.wallPan.y = tile.slot.y - tile.slot.column * COLUMN_SHIFT;
    } else {
      const span = this.driftSpan(this.span);
      this.driftPan.set(-tile.seed.x * span.x, -tile.seed.y * span.y);
      this.travel = tile.seed.z * DRIFT_DEPTH - 8;
    }
  }

  // ---- Input ----

  private get interactive() {
    return this.hung && !this.flown && !this.paused;
  }

  private worldPerPixel() {
    const distance = this.mode === "wall" ? this.zoom : 9;
    return (2 * TAN * distance) / this.height;
  }

  private readPointer(event: PointerEvent | WheelEvent) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.set(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      1 - ((event.clientY - rect.top) / rect.height) * 2
    );
    this.pointerInside = true;
  }

  private onPointerDown = (event: PointerEvent) => {
    if (event.button !== 0 || !this.interactive) return;
    this.renderer.domElement.setPointerCapture(event.pointerId);
    this.readPointer(event);
    if (this.pointers.size === 0) this.dragDistance = 0;
    this.pointers.set(event.pointerId, new Vector2(event.clientX, event.clientY));
    this.lastPinch = 0;
    this.velocity.set(0, 0);
    this.dragTime = event.timeStamp;
  };

  private dragTime = 0;
  private onPointerMove = (event: PointerEvent) => {
    this.readPointer(event);
    const last = this.pointers.get(event.pointerId);
    if (!last) return;
    const dx = event.clientX - last.x;
    const dy = event.clientY - last.y;
    last.set(event.clientX, event.clientY);
    this.dragDistance += Math.hypot(dx, dy);

    if (this.pointers.size === 2) {
      const [a, b] = [...this.pointers.values()];
      const pinch = a.distanceTo(b);
      if (this.lastPinch) this.zoomBy(((pinch - this.lastPinch) / this.height) * (this.mode === "wall" ? 16 : 8));
      this.lastPinch = pinch;
      this.dragDistance = Infinity;
      return;
    }
    if (this.dragDistance < DRAG_THRESHOLD) return;

    this.renderer.domElement.style.cursor = "grabbing";
    const unit = this.worldPerPixel();
    this.move(dx * unit, -dy * unit);
    const seconds = Math.max((event.timeStamp - this.dragTime) / 1000, 0.004);
    this.dragTime = event.timeStamp;
    this.velocity.lerp(this.corner2.set((dx * unit) / seconds, (-dy * unit) / seconds).clampLength(0, 40), 0.35);
  };
  private corner2 = new Vector2();

  private onPointerUp = (event: PointerEvent) => {
    if (!this.pointers.delete(event.pointerId)) return;
    this.lastPinch = 0;
    // A pause before letting go means the drag ended still
    if (event.timeStamp - this.dragTime > 80) this.velocity.set(0, 0);
    if (this.pointers.size > 0) return;
    this.renderer.domElement.style.cursor = "grab";
    const tapped = event.type === "pointerup" && this.dragDistance < DRAG_THRESHOLD;
    if (tapped && this.interactive && this.enterClock > 0.7) {
      const tile = this.pick();
      if (tile) {
        this.setHovered(tile);
        this.options.onSelect(tile.piece.asset.id);
      }
    }
    if (event.pointerType !== "mouse") this.pointerInside = false;
  };

  private onPointerLeave = () => {
    this.pointerInside = false;
  };

  private onWheel = (event: WheelEvent) => {
    event.preventDefault();
    if (!this.interactive) return;
    this.readPointer(event);
    const scale = event.deltaMode === 1 ? 16 : 1;
    const dx = event.deltaX * scale;
    const dy = event.deltaY * scale;
    if (this.mode === "drift") {
      // Scrolling up or pinching out goes deeper
      this.travelVelocity = clamp(this.travelVelocity - dy * (event.ctrlKey ? 0.2 : 0.03), -30, 30);
      if (!event.ctrlKey) this.velocity.x -= dx * 0.03;
    } else if (event.ctrlKey) {
      this.zoomBy(-dy * 0.05);
    } else {
      const unit = this.worldPerPixel();
      // Matches the 3.2 decay in stepMotion, so the wall travels exactly as far as the scroll
      this.velocity.x -= dx * unit * 3.2;
      this.velocity.y += dy * unit * 3.2;
    }
  };

  // ---- Hover ----

  private updateHover() {
    const active = this.interactive && this.pointerInside && this.pointers.size === 0 && this.enterClock > 0.8;
    // While pieces are changing places nothing holds still long enough to point at
    const settled = this.modeClock === 0 || this.modeClock === 1;
    if (this.coarse) return;
    this.setHovered(active && settled ? this.pick() : null);
  }

  /** Frontmost tile under the pointer */
  private pick(): Tile | null {
    let best: Tile | null = null;
    let bestZ = -Infinity;
    const { x: px, y: py } = this.pointer;
    for (const tile of this.tiles) {
      const { mesh } = tile;
      const { uAlpha, uDim } = mesh.material.uniforms;
      if (!mesh.visible || uAlpha.value < 0.5 || uDim.value > 0.75 || mesh.position.z < bestZ) continue;
      let inside = true;
      let previousX = 0;
      let previousY = 0;
      for (let i = 0; i <= 4 && inside; i++) {
        const k = i % 4;
        this.corner.set(k === 0 || k === 3 ? -0.5 : 0.5, k < 2 ? -0.5 : 0.5, 0);
        this.corner.applyMatrix4(mesh.matrixWorld).project(this.camera);
        const { x, y, z } = this.corner;
        if (z > 1) inside = false;
        if (i > 0) inside &&= (x - previousX) * (py - previousY) - (y - previousY) * (px - previousX) >= 0;
        previousX = x;
        previousY = y;
      }
      if (inside) {
        best = tile;
        bestZ = mesh.position.z;
      }
    }
    return best;
  }

  private setHovered(tile: Tile | null) {
    if (tile === this.hovered) return;
    this.hovered = tile;
    if (!this.pointers.size) this.renderer.domElement.style.cursor = tile ? "pointer" : "grab";
    this.options.onHover(tile?.piece.asset.id ?? null);
    this.stopVideo();
    if (tile?.piece.asset.type === "video" && !this.coarse) this.playVideo(tile);
  }

  private playVideo(tile: Tile) {
    const video = document.createElement("video");
    video.crossOrigin = "anonymous";
    video.muted = true;
    video.loop = true;
    video.playsInline = true;
    video.src = tile.piece.asset.url;
    this.video = video;
    this.videoTile = tile;
    video.onplaying = () => {
      if (this.video !== video || this.videoTexture) return;
      this.videoTexture = new VideoTexture(video);
      this.setMap(tile, this.videoTexture, video.videoWidth / video.videoHeight);
    };
    video.play().catch(() => {
      // Autoplay refused: the still remains
    });
  }

  private stopVideo() {
    const { video, videoTile: tile } = this;
    if (!video) return;
    video.pause();
    video.removeAttribute("src");
    video.load();
    if (tile?.piece.texture) this.setMap(tile, tile.piece.texture, tile.piece.aspect);
    else if (tile) {
      tile.mesh.material.uniforms.uMap.value = this.placeholder;
      tile.reveal = 0;
    }
    this.videoTexture?.dispose();
    this.video = this.videoTexture = this.videoTile = null;
  }
}
