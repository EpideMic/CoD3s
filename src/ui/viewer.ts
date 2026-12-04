/** three.js preview of the city model plus off-screen top-down scan check. */
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { Mesh } from '../core/mesh';
import { decodeQr, type DecodedQr } from '../core/qr';

const WHITE = new THREE.Color(0xf4f2ec);
const BLACK = new THREE.Color(0x161616);

/** Non-indexed geometry with per-triangle colours: above the base plate = white. */
export function cityGeometry(mesh: Mesh, baseZ: number, white = WHITE, black = BLACK, normals = true): THREE.BufferGeometry {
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
  private footprint = 100;
  private height = 20;
  private frame = 0;
  /** Set when the scene changed; the loop only renders when needed (software WebGL is slow). */
  private dirty = true;
  /** Frames actually rendered (for diagnostics and tests). */
  renders = 0;
  /** Called whenever the camera jumps to a preset view. */
  onViewChange?: (kind: 'perspective' | 'top') => void;
  /** See setScrollFriendly(). */
  private scrollFriendly = false;

  constructor(private container: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    container.appendChild(this.renderer.domElement);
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
    this.scene.fog = new THREE.Fog(0x1f2733, 400, 1400);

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
      this.frame = requestAnimationFrame(loop);
      // update() returns true while the camera moves (including damping after a drag).
      if (this.controls.update() || this.dirty) {
        this.dirty = false;
        this.renders++;
        this.renderer.render(this.scene, this.camera);
      }
    };
    loop();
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
  setModel(mesh: Mesh, baseZ: number, footprint: number, height: number, refit: boolean) {
    if (this.model) {
      this.scene.remove(this.model);
      this.model.geometry.dispose();
      for (const child of this.model.children) {
        if (child instanceof THREE.LineSegments) {
          child.geometry.dispose();
          (child.material as THREE.Material).dispose();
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

    const sizeChanged = Math.abs(footprint - this.footprint) > 1e-6;
    this.footprint = footprint;
    this.height = height;
    this.ground.scale.setScalar(footprint * 3);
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

  /** Draw tile cut lines at the given X and Y positions (mm, model coordinates) over the model. */
  setCuts(xs: number[], ys: number[], footprint: number, z: number) {
    if (!this.model || xs.length + ys.length === 0) return;
    const pts: number[] = [];
    for (const x of xs) pts.push(x, 0, z, x, footprint, z);
    for (const y of ys) pts.push(0, y, z, footprint, y, z);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    const lines = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0xf5a524, depthTest: false }));
    lines.renderOrder = 10;
    this.model.add(lines);
    this.requestRender();
  }

  view(kind: 'perspective' | 'top') {
    this.onViewChange?.(kind);
    const s = this.footprint;
    const fit = (s / 2 / Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2))) * 1.25;
    if (kind === 'top') {
      this.camera.position.set(0, fit * 1.15 + this.height, 0.001);
    } else {
      this.camera.position.set(s * 0.55, fit * 0.75, fit * 0.95);
    }
    this.controls.target.set(0, this.height * 0.25, 0);
    this.camera.near = Math.max(0.1, s / 200);
    this.camera.far = s * 40;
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
    return decodeQr(img, size, size, false);
  }

  dispose() {
    cancelAnimationFrame(this.frame);
    this.renderer.dispose();
  }
}
