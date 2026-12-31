/** three.js preview of the city model plus off-screen top-down scan check. */
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { Mesh } from '../core/mesh';
import { decodeQr, type DecodedQr } from '../core/qr';
import { tileName } from '../core/tiles';

const WHITE = new THREE.Color(0xf4f2ec);
const BLACK = new THREE.Color(0x161616);
const ACCENT = 0xf5a524;
/** Buildings rise from the ground over this many ms when a new layout appears. */
const RISE_MS = 600;
/** How far out (in normalised screen units, 1 = edge) the model may reach after a camera reset. */
const FIT_MARGIN = 0.9;

/** Non-indexed geometry with per-triangle colours: above the base plate = white. */
function cityGeometry(mesh: Mesh, baseZ: number, white = WHITE, black = BLACK, normals = true): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(mesh.positions, 3));
  const colors = new Float32Array(mesh.positions.length);
  const p = mesh.positions;
  for (let t = 0; t < mesh.triangleCount; t++) {
    const k = t * 9;
    const cz = (p[k + 2] + p[k + 5] + p[k + 8]) / 3;
    const col = cz > baseZ + 1e-4 ? white : black;
    for (let v = 0; v < 3; v++) {
      colors[k + v * 3] = col.r;
      colors[k + v * 3 + 1] = col.g;
      colors[k + v * 3 + 2] = col.b;
    }
  }
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  if (normals) g.computeVertexNormals();
  g.computeBoundingBox();
  return g;
}

export class Viewer {
  readonly renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private sun: THREE.DirectionalLight;
  private ground: THREE.Mesh;
  private model?: THREE.Mesh;
  private material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.78, metalness: 0.0 });
  private scanMaterial = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide });
  /** Fades out the ground; its distances follow the model size (setModel). */
  private fog = new THREE.Fog(0x1f2733, 400, 1400);
  private footprint = 100;
  private height = 20;
  /** Set when the scene changed; the loop only renders when needed (software WebGL is slow). */
  private dirty = true;
  /** Frames actually rendered (for diagnostics and tests). */
  renders = 0;
  /** Called whenever the camera jumps to a preset view. */
  onViewChange?: (kind: 'perspective' | 'top') => void;
  /** Called when the browser takes the graphics context away (true) and gives it back (false). */
  onContextChange?: (lost: boolean) => void;
  /** See setScrollFriendly(). */
  private scrollFriendly = false;
  /** Running rise-up animation of the model, if any. */
  private rise?: { start: number };

  constructor(private container: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.domElement.setAttribute('role', 'img');
    this.renderer.domElement.setAttribute('aria-label', '3D preview of the city model');
    container.appendChild(this.renderer.domElement);
    // After three.js' own listeners, which keep the context restorable and set it up again.
    this.renderer.domElement.addEventListener('webglcontextlost', () => this.onContextChange?.(true));
    this.renderer.domElement.addEventListener('webglcontextrestored', () => {
      this.requestRender();
      this.onContextChange?.(false);
    });
    // Runs before OrbitControls' own wheel handler on the canvas: when the page should
    // scroll, stop the event there so the browser scrolls instead of zooming the model.
    container.addEventListener(
      'wheel',
      (e) => {
        if (this.scrollFriendly && !e.ctrlKey) e.stopPropagation();
      },
      { capture: true },
    );

    this.scene.background = new THREE.Color(0x1f2733);
    this.scene.fog = this.fog;

    this.camera = new THREE.PerspectiveCamera(40, 1, 0.5, 5000);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.maxPolarAngle = Math.PI * 0.495;

    this.scene.add(new THREE.HemisphereLight(0xcfe3ff, 0x2a2118, 0.9));
    this.sun = new THREE.DirectionalLight(0xfff1dc, 2.2);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.02;
    this.scene.add(this.sun, this.sun.target);

    this.ground = new THREE.Mesh(
      new THREE.CircleGeometry(1, 64),
      new THREE.MeshStandardMaterial({ color: 0x3a4554, roughness: 1 }),
    );
    this.ground.rotation.x = -Math.PI / 2;
    this.ground.position.y = -0.05;
    this.ground.receiveShadow = true;
    this.scene.add(this.ground);

    new ResizeObserver(() => this.resize()).observe(container);
    this.resize();
    this.controls.addEventListener('change', () => this.requestRender());
    const loop = () => {
      requestAnimationFrame(loop);
      // update() returns true while the camera moves (including damping after a drag).
      if (this.rise && this.model) {
        const t = Math.min(1, (performance.now() - this.rise.start) / RISE_MS);
        this.model.scale.z = 0.02 + 0.98 * (1 - (1 - t) ** 3); // ease-out cubic
        if (t >= 1) this.rise = undefined;
        this.dirty = true;
      }
      if (this.controls.update() || this.dirty) {
        this.dirty = false;
        this.renders++;
        this.renderer.render(this.scene, this.camera);
      }
    };
    loop();
  }

  get contextLost(): boolean {
    return this.renderer.getContext().isContextLost();
  }

  requestRender() {
    this.dirty = true;
  }

  /**
   * Let the page scroll through the preview (stacked mobile layout): one finger and the
   * plain mouse wheel scroll the page; two fingers rotate/zoom, Ctrl + wheel zooms.
   */
  setScrollFriendly(on: boolean) {
    this.scrollFriendly = on;
    this.renderer.domElement.style.touchAction = on ? 'pan-y' : 'none';
    this.controls.touches = on
      ? { ONE: null, TWO: THREE.TOUCH.DOLLY_ROTATE }
      : { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };
  }

  private resize() {
    const w = this.container.clientWidth || 1;
    const h = this.container.clientHeight || 1;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.requestRender();
  }

  /** Show a z-up mesh; the scene is y-up, so the model is rotated and centred. */
  setModel(mesh: Mesh, baseZ: number, footprint: number, height: number, refit: boolean, animate = false) {
    if (this.model) {
      this.scene.remove(this.model);
      this.model.geometry.dispose();
      for (const child of this.model.children) {
        // Sprites share one geometry across three.js: only free their material and texture.
        if (child instanceof THREE.Mesh) child.geometry.dispose();
        if (child instanceof THREE.Mesh || child instanceof THREE.Sprite) {
          const mat = child.material as THREE.SpriteMaterial;
          mat.map?.dispose();
          mat.dispose();
        }
      }
    } else {
      refit = true;
    }
    const geo = cityGeometry(mesh, baseZ);
    const m = new THREE.Mesh(geo, this.material);
    m.rotation.x = -Math.PI / 2;
    m.position.set(-footprint / 2, 0, footprint / 2);
    m.castShadow = true;
    m.receiveShadow = true;
    this.scene.add(m);
    this.model = m;
    this.rise = undefined;
    if (animate && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      m.scale.z = 0.02;
      this.rise = { start: performance.now() };
    }

    const sizeChanged = Math.abs(footprint - this.footprint) > 1e-6;
    this.footprint = footprint;
    this.height = height;
    this.ground.scale.setScalar(footprint * 3);
    this.fog.near = footprint * 4;
    this.fog.far = footprint * 14;
    const s = footprint;
    this.sun.position.set(-s * 0.9, s * 1.3, s * 0.6);
    const cam = this.sun.shadow.camera;
    cam.left = cam.bottom = -s;
    cam.right = cam.top = s;
    cam.near = 1;
    cam.far = s * 4;
    cam.updateProjectionMatrix();
    if (refit || sizeChanged) this.view('perspective');
    this.requestRender();
  }

  /**
   * Mark how a large model is split into tiles: orange bands along the cuts at height `z`
   * and a label (A1, A2, …; row A = top edge as read from above) over each tile.
   * `cuts` are the tile edges in mm from the left/top edge, including 0 and `footprint`.
   */
  setTiles(cuts: number[], footprint: number, z: number, labelZ: number) {
    if (!this.model || cuts.length < 3) return;
    const w = footprint * 0.008;
    const pts: number[] = [];
    const quad = (x0: number, y0: number, x1: number, y1: number) =>
      pts.push(x0, y0, z, x1, y0, z, x1, y1, z, x0, y0, z, x1, y1, z, x0, y1, z);
    for (const c of cuts.slice(1, -1)) {
      quad(c - w / 2, 0, c + w / 2, footprint); // column cut (x)
      quad(0, footprint - c - w / 2, footprint, footprint - c + w / 2); // row cut (y, measured from the top)
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    const bands = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: ACCENT, depthTest: false, side: THREE.DoubleSide, toneMapped: false, fog: false }));
    bands.renderOrder = 10;
    this.model.add(bands);

    const n = cuts.length - 1;
    const size = Math.min(cuts[1] - cuts[0], footprint * 0.2) * 0.6;
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        const label = new THREE.Sprite(new THREE.SpriteMaterial({ map: labelTexture(tileName(r, c)), depthTest: false, toneMapped: false, fog: false }));
        label.position.set((cuts[c] + cuts[c + 1]) / 2, footprint - (cuts[r] + cuts[r + 1]) / 2, labelZ);
        label.scale.set(size, size / 2, 1);
        label.renderOrder = 11;
        this.model.add(label);
      }
    }
    this.requestRender();
  }

  view(kind: 'perspective' | 'top') {
    this.onViewChange?.(kind);
    const s = this.footprint;
    const fit = (s / 2 / Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2))) * 1.25;
    const target = this.controls.target.set(0, this.height * 0.25, 0);
    if (kind === 'top') {
      this.camera.position.set(0, fit * 1.15 + this.height, 0.001);
    } else {
      this.camera.position.set(s * 0.55, fit * 0.75, fit * 0.95);
    }
    this.camera.near = Math.max(0.1, s / 200);
    this.camera.far = s * 40;
    this.camera.updateProjectionMatrix();
    // The distance above only fits the footprint into the vertical field of view. On a
    // portrait stage (desktop between the side panels, phones) the horizontal one is
    // narrower, and tall towers stick out at the top, so the model was cut off. Move back
    // along the same viewing direction until every corner of the model is on screen.
    const dir = this.camera.position.clone().sub(target);
    const corner = new THREE.Vector3();
    for (let i = 0; i < 8; i++) {
      this.camera.lookAt(target);
      this.camera.updateMatrixWorld();
      let extent = 0;
      for (const x of [-s / 2, s / 2])
        for (const z of [-s / 2, s / 2])
          for (const y of [0, this.height]) {
            corner.set(x, y, z).project(this.camera);
            extent = Math.max(extent, Math.abs(corner.x), Math.abs(corner.y));
          }
      if (extent <= FIT_MARGIN) break;
      dir.multiplyScalar((extent / FIT_MARGIN) * 1.02);
      this.camera.position.copy(target).add(dir);
    }
    this.camera.far = Math.max(this.camera.far, dir.length() * 4);
    this.camera.updateProjectionMatrix();
    this.controls.update();
    this.requestRender();
  }

  /**
   * Render the mesh from above with unlit black/white colours and decode it (SPEC F20).
   * Decoding is dark-on-light only and the caller checks `upright`, so a mirrored,
   * rotated or colour-inverted model is reported as a failure.
   */
  scanCheck(
    mesh: Mesh,
    baseZ: number,
    footprint: number,
    modules: number,
    phone?: { height: number; distanceFactor: number },
  ): DecodedQr | null {
    const { img, size } = this.renderTop(mesh, baseZ, footprint, modules, phone);
    return decodeQr(img, size, size, false);
  }

  /**
   * Draw the lit 3D model from straight above into `out` (`px` × `px`), as a phone held
   * centred `distanceFactor` footprints over the print sees it: light, shadows and the tower
   * walls that lean outwards towards the edges, upright as the code is read, with no tilt.
   * Used by "Test with your phone"; the orbit view is left unchanged.
   */
  drawTopView(out: HTMLCanvasElement, distanceFactor: number, px = 1024): boolean {
    if (!this.model || this.contextLost) return false;
    const s = this.footprint;
    const dist = s * distanceFactor;
    // Wide enough that the tallest towers at the corners stay in the picture, plus a margin.
    const half = (s / 2) * 1.06;
    const fov = THREE.MathUtils.radToDeg(2 * Math.atan(half / Math.max(dist - this.height, s * 0.25)));
    const cam = new THREE.PerspectiveCamera(fov, 1, s / 100, dist * 4);
    // The scene is y-up and the code's top edge points to -z (see setModel), so look down
    // with -z as "up" on screen: the code appears upright and unmirrored.
    cam.position.set(0, dist, 0);
    cam.up.set(0, 0, -1);
    cam.lookAt(0, 0, 0);
    cam.updateMatrixWorld();

    // Tile cut marks and labels are planning aids, not part of the print.
    const overlays = this.model.children.filter((c) => c.visible);
    for (const c of overlays) c.visible = false;
    const fog = this.scene.fog;
    this.scene.fog = null;
    const ratio = this.renderer.getPixelRatio();
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(px, px, false);
    this.renderer.render(this.scene, cam);
    // Copy in the same task as the render, before the drawing buffer is presented and cleared.
    out.width = out.height = px;
    out.getContext('2d')!.drawImage(this.renderer.domElement, 0, 0, px, px);

    for (const c of overlays) c.visible = true;
    this.scene.fog = fog;
    this.renderer.setPixelRatio(ratio);
    this.resize();
    this.renderer.render(this.scene, this.camera);
    return true;
  }

  /**
   * The model seen from straight above in unlit black and white, as RGBA rows from the top:
   * what the scan check decodes.
   */
  private renderTop(
    mesh: Mesh,
    baseZ: number,
    footprint: number,
    modules: number,
    phone?: { height: number; distanceFactor: number },
  ): { img: Uint8ClampedArray; size: number } {
    const px = Math.min(1600, Math.max(400, modules * 8));
    const pad = Math.round(px * 0.05);
    const size = px + 2 * pad;
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0xffffff);
    const geo = cityGeometry(mesh, baseZ, new THREE.Color(1, 1, 1), new THREE.Color(0, 0, 0), false);
    scene.add(new THREE.Mesh(geo, this.scanMaterial));
    const half = (footprint / 2) * (size / px);
    let cam: THREE.Camera;
    if (phone) {
      // Pinhole camera centred above the model, `distanceFactor` × footprint above the base.
      const dist = footprint * phone.distanceFactor;
      const fov = THREE.MathUtils.radToDeg(2 * Math.atan(half / (dist - phone.height)));
      const pc = new THREE.PerspectiveCamera(fov, 1, 1, dist * 4);
      pc.position.set(footprint / 2, footprint / 2, baseZ + dist);
      cam = pc;
    } else {
      const oc = new THREE.OrthographicCamera(-half, half, half, -half, 0.1, 10000);
      oc.position.set(footprint / 2, footprint / 2, 1000);
      cam = oc;
    }
    cam.up.set(0, 1, 0);
    cam.lookAt(footprint / 2, footprint / 2, 0);
    cam.updateMatrixWorld();

    const target = new THREE.WebGLRenderTarget(size, size, { samples: 0 });
    const prevTone = this.renderer.toneMapping;
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.setRenderTarget(target);
    this.renderer.render(scene, cam);
    const raw = new Uint8Array(size * size * 4);
    this.renderer.readRenderTargetPixels(target, 0, 0, size, size, raw);
    this.renderer.setRenderTarget(null);
    this.renderer.toneMapping = prevTone;
    target.dispose();
    geo.dispose();

    // WebGL rows start at the bottom; flip so row 0 is the top of the image.
    const img = new Uint8ClampedArray(raw.length);
    const row = size * 4;
    for (let y = 0; y < size; y++) img.set(raw.subarray((size - 1 - y) * row, (size - y) * row), y * row);
    return { img, size };
  }

}

/** A small rounded tag with dark text on the accent colour, for tile labels. */
function labelTexture(text: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = `#${ACCENT.toString(16).padStart(6, '0')}`;
  ctx.beginPath();
  ctx.roundRect(4, 4, 120, 56, 18);
  ctx.fill();
  ctx.fillStyle = '#1b1405';
  ctx.font = 'bold 34px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 64, 34);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
