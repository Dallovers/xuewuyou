/*
 * 工作室级 PBR 三维实验视图（5 模型统一渲染）
 * - 加载生成的无缝 PBR 橡木实验台贴图与拉丝金属贴图
 * - 使用 PMREMGenerator 构建虚拟工作室柔光箱环境贴图（IBL）+ ACESFilmic 色调映射 + PCF 软阴影
 * - 支持：单摆（精密铸铁底座/量角器/车削黄铜摆球）、矩阵（光学玻璃板/面积平行四边形）、
 *   弹簧振子（拉丝导轨/3D 螺旋弹簧/配重小车）、二重积分（高度着色光滑曲面 + 黎曼柱体）、
 *   排序可视化（清漆金属柱体与动态状态高亮）
 * - 支持拖摆球调初始角、拖空白处环绕旋转视角、滚轮缩放、双击复位视角
 */
import * as THREE from 'three';

const SELECT_COLOR = 0xb5893d;
const VECTOR_COLOR = 0x1e3f31;
const RESULT_COLOR = 0xb5443c;
const BOB_PALETTE = [0xc99636, 0x245642, 0x2b6a72, 0xa84b3e];

function assetUrl(relative) {
  if (typeof document !== 'undefined' && document.baseURI) {
    return new URL(relative, document.baseURI).href;
  }
  return relative;
}

function makeLabel(text, color = '#1e293b', scaleX = 1.55) {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 72;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = 'rgba(255,255,255,0.92)';
  ctx.beginPath();
  ctx.roundRect(6, 8, 244, 56, 16);
  ctx.fill();
  ctx.strokeStyle = 'rgba(148,163,184,0.35)';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.font = '600 28px system-ui, -apple-system, sans-serif';
  ctx.fillStyle = color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(String(text), 128, 36);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: false }));
  sprite.scale.set(scaleX, 0.44, 1);
  return sprite;
}

function makeValueLabel(text) {
  const canvas = document.createElement('canvas');
  canvas.width = 144;
  canvas.height = 76;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = 'rgba(255,255,255,0.97)';
  ctx.beginPath();
  ctx.roundRect(6, 6, 132, 64, 18);
  ctx.fill();
  ctx.strokeStyle = 'rgba(51,65,85,0.45)';
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.font = '700 38px system-ui, -apple-system, sans-serif';
  ctx.fillStyle = '#0f172a';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(String(text), 72, 39);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: false }));
  sprite.scale.set(0.72, 0.38, 1);
  return sprite;
}

function makeProtractorTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, 512, 256);
  const cx = 256, cy = 24, r = 200;
  // 半透明亚克力量角扇形（-60° 到 +60°）
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.arc(cx, cy, r, Math.PI / 2 - Math.PI / 3, Math.PI / 2 + Math.PI / 3);
  ctx.closePath();
  ctx.fillStyle = 'rgba(241, 245, 249, 0.72)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(180, 132, 48, 0.85)';
  ctx.lineWidth = 4;
  ctx.stroke();
  for (let deg = -60; deg <= 60; deg += 10) {
    const rad = Math.PI / 2 - (deg * Math.PI) / 180;
    const major = deg % 30 === 0;
    const r0 = major ? r - 28 : r - 16;
    ctx.beginPath();
    ctx.moveTo(cx + r0 * Math.cos(rad), cy + r0 * Math.sin(rad));
    ctx.lineTo(cx + r * Math.cos(rad), cy + r * Math.sin(rad));
    ctx.strokeStyle = major ? '#92400e' : '#64748b';
    ctx.lineWidth = major ? 3 : 1.5;
    ctx.stroke();
    if (major) {
      ctx.font = '600 18px system-ui, sans-serif';
      ctx.fillStyle = '#334155';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(`${deg}°`, cx + (r - 46) * Math.cos(rad), cy + (r - 46) * Math.sin(rad));
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function setCylinderBetween(mesh, start, end) {
  const direction = new THREE.Vector3().subVectors(end, start);
  const length = direction.length();
  mesh.position.copy(start).add(end).multiplyScalar(0.5);
  mesh.scale.set(1, Math.max(length, 0.001), 1);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.normalize());
}

function buildHelixGeometry(length, turns = 12, radius = 0.12, tubeRadius = 0.018) {
  const points = [];
  const segments = turns * 14;
  const lead = 0.14;
  const coilLen = Math.max(0.16, length - 2 * lead);
  points.push(new THREE.Vector3(0, 0, 0));
  points.push(new THREE.Vector3(lead, 0, 0));
  for (let i = 0; i <= segments; i += 1) {
    const t = i / segments;
    const angle = t * turns * Math.PI * 2;
    points.push(new THREE.Vector3(lead + t * coilLen, Math.cos(angle) * radius, Math.sin(angle) * radius));
  }
  points.push(new THREE.Vector3(lead + coilLen + lead, 0, 0));
  const curve = new THREE.CatmullRomCurve3(points);
  return new THREE.TubeGeometry(curve, segments + 8, tubeRadius, 8, false);
}

function surfaceHeight(fnId, x, y) {
  if (fnId === 'paraboloid') return (x * x + y * y) / 3;
  if (fnId === 'saddle') return (x * x - y * y) / 3;
  if (fnId === 'gaussian') return 2 * Math.exp(-0.5 * (x * x + y * y));
  if (fnId === 'wave') return Math.sin(x) * Math.cos(y) + 1.2;
  return 0;
}

function createStudioEnvironment(renderer) {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color(0xe6edf6);

  const addPanel = (color, pos, rot, size) => {
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(size[0], size[1]),
      new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide })
    );
    mesh.position.set(...pos);
    mesh.rotation.set(...rot);
    envScene.add(mesh);
  };
  // 顶置柔光箱 + 暖色桌面反光 + 冷青轮廓光带
  addPanel(0xffffff, [0, 8, 2], [Math.PI / 2, 0, 0], [14, 10]);
  addPanel(0xfff4e0, [8, 3, 4], [0, -Math.PI / 2, 0], [10, 8]);
  addPanel(0xdbeafe, [-8, 4, -3], [0, Math.PI / 2, 0], [12, 8]);
  addPanel(0xcbb394, [0, -5, 0], [-Math.PI / 2, 0, 0], [18, 18]);

  const target = pmrem.fromScene(envScene, 0.04);
  pmrem.dispose();
  envScene.traverse((n) => { if (n.geometry) n.geometry.dispose(); if (n.material) n.material.dispose(); });
  return target;
}

export function createView3D({ canvas, onSelect, onDragAngle, onDragEnd, onError } = {}) {
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'high-performance' });
  } catch (error) {
    onError && onError(`三维渲染初始化失败：${error.message}`);
    return { syncScene() {}, updateSample() {}, setSelected() {}, resize() {}, render() {}, dispose() {}, available: false };
  }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setClearColor(0xf3eee4, 1);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0xf3eee4, 19, 36);

  const envRT = createStudioEnvironment(renderer);
  scene.environment = envRT.texture;

  const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 100);
  const orbitTarget = new THREE.Vector3(0, 1.5, 0);
  const orbitState = { theta: 0, phi: 1.24, radius: 10.2 };

  function applyCamera() {
    const sinPhi = Math.sin(orbitState.phi);
    camera.position.set(
      orbitTarget.x + orbitState.radius * sinPhi * Math.sin(orbitState.theta),
      orbitTarget.y + orbitState.radius * Math.cos(orbitState.phi),
      orbitTarget.z + orbitState.radius * sinPhi * Math.cos(orbitState.theta)
    );
    camera.lookAt(orbitTarget);
  }

  function resetCameraForModel(modelId) {
    if (modelId === 'surface-integral') {
      orbitTarget.set(0, 1.35, 0);
      orbitState.theta = 0.65;
      orbitState.phi = 0.92;
      orbitState.radius = 12.6;
    } else if (modelId === 'spring-cart') {
      orbitTarget.set(0, 0.9, 0);
      orbitState.theta = 0.24;
      orbitState.phi = 1.1;
      orbitState.radius = 9.4;
    } else if (modelId === 'sorting') {
      orbitTarget.set(0, 1.6, 0);
      orbitState.theta = 0.12;
      orbitState.phi = 1.24;
      orbitState.radius = 10.2;
    } else if (modelId === 'matrix2d') {
      orbitTarget.set(0, 2.35, 0);
      orbitState.theta = 0;
      orbitState.phi = 1.46;
      orbitState.radius = 10.0;
    } else {
      orbitTarget.set(0, 1.7, 0);
      orbitState.theta = 0.12;
      orbitState.phi = 1.32;
      orbitState.radius = 9.8;
    }
    applyCamera();
  }
  resetCameraForModel('pendulum');

  // 工作室三点布光
  scene.add(new THREE.HemisphereLight(0xf8fbff, 0xcab89d, 0.85));
  const keyLight = new THREE.DirectionalLight(0xfffaf0, 1.85);
  keyLight.position.set(5.5, 11, 7.5);
  keyLight.castShadow = true;
  keyLight.shadow.mapSize.set(2048, 2048);
  keyLight.shadow.camera.near = 1;
  keyLight.shadow.camera.far = 28;
  keyLight.shadow.camera.left = -8;
  keyLight.shadow.camera.right = 8;
  keyLight.shadow.camera.top = 8;
  keyLight.shadow.camera.bottom = -8;
  keyLight.shadow.bias = -0.0004;
  keyLight.shadow.radius = 3;
  scene.add(keyLight);

  const rimLight = new THREE.DirectionalLight(0xdbeafe, 0.85);
  rimLight.position.set(-6.5, 6.5, -5.5);
  scene.add(rimLight);

  // 加载生成的无缝 PBR 实验室木质台面与拉丝金属贴图
  const texLoader = new THREE.TextureLoader();
  const woodMap = texLoader.load(assetUrl('./assets/lab-bench-oak.jpg'), () => renderer.render(scene, camera));
  woodMap.colorSpace = THREE.SRGBColorSpace;
  woodMap.wrapS = THREE.RepeatWrapping;
  woodMap.wrapT = THREE.RepeatWrapping;
  woodMap.repeat.set(3.5, 2.5);
  woodMap.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());

  const metalMap = texLoader.load(assetUrl('./assets/brushed-metal.jpg'), () => renderer.render(scene, camera));
  metalMap.colorSpace = THREE.SRGBColorSpace;
  metalMap.wrapS = THREE.RepeatWrapping;
  metalMap.wrapT = THREE.RepeatWrapping;
  metalMap.repeat.set(2, 2);
  metalMap.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());

  const protractorMap = makeProtractorTexture();

  // 真实橡木实验室操作台 + 铝合金包边（覆盖完整取景深度，不露网格断层）
  const benchMat = new THREE.MeshStandardMaterial({
    map: woodMap,
    bumpMap: woodMap,
    bumpScale: 0.014,
    roughness: 0.62,
    metalness: 0.04
  });
  const bench = new THREE.Mesh(new THREE.BoxGeometry(20, 0.36, 14), benchMat);
  bench.position.set(0, -0.18, 0);
  bench.receiveShadow = true;
  scene.add(bench);

  const trimMat = new THREE.MeshStandardMaterial({
    map: metalMap,
    color: 0xcbd5e1,
    roughness: 0.32,
    metalness: 0.78
  });
  const frontTrim = new THREE.Mesh(new THREE.BoxGeometry(20.06, 0.38, 0.08), trimMat);
  frontTrim.position.set(0, -0.18, 7.02);
  scene.add(frontTrim);

  const grid = new THREE.GridHelper(10, 20, 0x94a3b8, 0xcbd5e1);
  grid.position.y = 0.004;
  grid.material.transparent = true;
  grid.material.opacity = 0.14;
  scene.add(grid);

  const root = new THREE.Group();
  scene.add(root);

  let currentScene = null;
  let lastModelId = null;
  let selectedId = null;
  let bobMeshes = [];
  let objectNodes = new Map();
  let dragging = null;
  let orbiting = null;
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  const dragPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);

  function clearRoot() {
    root.traverse((node) => {
      if (node.geometry) node.geometry.dispose();
      if (node.material) {
        const materials = Array.isArray(node.material) ? node.material : [node.material];
        materials.forEach((material) => {
          if (material.map && material.map !== woodMap && material.map !== metalMap && material.map !== protractorMap) {
            material.map.dispose();
          }
          material.dispose();
        });
      }
    });
    root.clear();
    bobMeshes = [];
    objectNodes = new Map();
  }

  /* ---------------- 1. 精密实验室单摆 ---------------- */
  function buildPendulum(object, index) {
    const group = new THREE.Group();
    group.userData.id = object.id;
    const [x, , z] = object.position;

    const castIronMat = new THREE.MeshStandardMaterial({ color: 0x263140, roughness: 0.55, metalness: 0.62 });
    const chromeMat = new THREE.MeshStandardMaterial({ map: metalMap, color: 0xe2e8f0, roughness: 0.22, metalness: 0.88 });
    const brassMat = new THREE.MeshPhysicalMaterial({ color: 0xc89b3c, roughness: 0.24, metalness: 0.88, clearcoat: 0.5 });
    const accentMat = new THREE.MeshStandardMaterial({ color: 0xb5893d, roughness: 0.32, metalness: 0.72 });
    const bobColor = BOB_PALETTE[index % BOB_PALETTE.length];
    const bobMat = new THREE.MeshPhysicalMaterial({
      color: bobColor,
      roughness: 0.18,
      metalness: 0.82,
      clearcoat: 0.75,
      clearcoatRoughness: 0.15
    });

    // 车削阶梯铸铁底座
    const baseProfile = [
      new THREE.Vector2(0, 0), new THREE.Vector2(0.76, 0), new THREE.Vector2(0.76, 0.06),
      new THREE.Vector2(0.68, 0.14), new THREE.Vector2(0.32, 0.16), new THREE.Vector2(0.22, 0.24), new THREE.Vector2(0, 0.24)
    ];
    const base = new THREE.Mesh(new THREE.LatheGeometry(baseProfile, 36), castIronMat);
    base.position.set(x, 0, z);
    base.castShadow = true;
    base.receiveShadow = true;
    group.add(base);

    // 立柱 + 底部黄铜锁紧环
    const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.12, 0.14, 24), brassMat);
    collar.position.set(x - 0.46, 0.16, z);
    collar.castShadow = true;
    group.add(collar);

    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.052, 3.16, 20), chromeMat);
    pole.position.set(x - 0.46, 1.66, z);
    pole.castShadow = true;
    group.add(pole);

    // 精密直角夹具与旋钮
    const clamp = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.2, 0.18), castIronMat);
    clamp.position.set(x - 0.46, 3.05, z);
    clamp.castShadow = true;
    group.add(clamp);

    const knob = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.12, 16), accentMat);
    knob.rotation.z = Math.PI / 2;
    knob.position.set(x - 0.62, 3.05, z);
    group.add(knob);

    // 横臂 + 挂点黄铜套筒
    const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 1.02, 16), chromeMat);
    arm.rotation.z = Math.PI / 2;
    arm.position.set(x - 0.02, 3.05, z);
    arm.castShadow = true;
    group.add(arm);

    const pivotHub = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.068, 0.12, 20), brassMat);
    pivotHub.rotation.x = Math.PI / 2;
    pivotHub.position.set(x, 3.0, z);
    group.add(pivotHub);

    // 刻度量角器
    const protractor = new THREE.Mesh(
      new THREE.PlaneGeometry(1.15, 0.58),
      new THREE.MeshBasicMaterial({ map: protractorMap, transparent: true, side: THREE.DoubleSide, depthWrite: false })
    );
    protractor.position.set(x, 2.75, z - 0.06);
    group.add(protractor);

    // 钢丝绳
    const rope = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 1, 10), chromeMat);
    rope.castShadow = true;
    group.add(rope);

    // 按质量微调摆球半径 + 顶部挂耳
    const bobRadius = 0.17 + Math.cbrt(object.params.mass || 1) * 0.055;
    const bobGroup = new THREE.Group();
    const bob = new THREE.Mesh(new THREE.SphereGeometry(bobRadius, 36, 28), bobMat);
    bob.userData.id = object.id;
    bob.userData.role = 'bob';
    bob.castShadow = true;
    bobGroup.add(bob);
    const eyelet = new THREE.Mesh(new THREE.TorusGeometry(0.045, 0.012, 8, 18), brassMat);
    eyelet.position.y = bobRadius + 0.02;
    bobGroup.add(eyelet);
    bobMeshes.push(bob);
    group.add(bobGroup);

    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(bobRadius + 0.1, 0.02, 10, 44),
      new THREE.MeshBasicMaterial({ color: SELECT_COLOR, transparent: true, opacity: 0.92 })
    );
    ring.rotation.x = Math.PI / 2;
    ring.visible = false;
    group.add(ring);

    const label = makeLabel(object.id);
    label.position.set(x, 3.65, z);
    group.add(label);

    root.add(group);
    objectNodes.set(object.id, { kind: 'pendulum', group, bobGroup, bob, rope, ring, label, pivot: new THREE.Vector3(x, 3, z) });
  }

  /* ---------------- 2. 光学亚克力二维矩阵板 ---------------- */
  function arrow(from, to, color, opacity = 1) {
    const direction = new THREE.Vector3(to[0] - from[0], to[1] - from[1], 0);
    if (direction.length() < 0.0001) return null;
    const mesh = new THREE.ArrowHelper(direction.clone().normalize(), new THREE.Vector3(from[0], from[1], 0.05), direction.length(), color, 0.22, 0.12);
    mesh.line.material.transparent = true;
    mesh.line.material.opacity = opacity;
    mesh.cone.material.transparent = true;
    mesh.cone.material.opacity = opacity;
    return mesh;
  }

  function buildMatrix(object) {
    const group = new THREE.Group();
    group.userData.id = object.id;
    const scale = 0.62;
    const baseY = 2.4;

    // 磨砂光学玻璃坐标板 + 阳极氧化铝合金外框与支脚
    const boardMat = new THREE.MeshPhysicalMaterial({
      color: 0xf8fafc,
      roughness: 0.16,
      metalness: 0.04,
      transmission: 0.18,
      transparent: true,
      opacity: 0.92,
      clearcoat: 0.7
    });
    const board = new THREE.Mesh(new THREE.BoxGeometry(7.2, 4.6, 0.08), boardMat);
    board.position.set(0, baseY, -0.04);
    board.castShadow = true;
    board.receiveShadow = true;
    group.add(board);

    const frameMat = new THREE.MeshStandardMaterial({ map: metalMap, color: 0x334155, roughness: 0.32, metalness: 0.8 });
    const topBar = new THREE.Mesh(new THREE.BoxGeometry(7.42, 0.12, 0.14), frameMat);
    topBar.position.set(0, baseY + 2.34, -0.03);
    topBar.castShadow = true;
    group.add(topBar);
    const botBar = new THREE.Mesh(new THREE.BoxGeometry(7.42, 0.14, 0.16), frameMat);
    botBar.position.set(0, baseY - 2.35, -0.03);
    botBar.castShadow = true;
    group.add(botBar);
    [-3.65, 3.65].forEach((sx) => {
      const sideBar = new THREE.Mesh(new THREE.BoxGeometry(0.12, 4.8, 0.14), frameMat);
      sideBar.position.set(sx, baseY, -0.03);
      sideBar.castShadow = true;
      group.add(sideBar);
    });

    const footMat = new THREE.MeshStandardMaterial({ map: metalMap, color: 0x64748b, roughness: 0.28, metalness: 0.86 });
    [-2.8, 2.8].forEach((fx) => {
      const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.26, 0.24, 24), footMat);
      foot.position.set(fx, 0.12, 0);
      foot.castShadow = true;
      group.add(foot);
    });

    const grid2d = new THREE.GridHelper(6.6, 16, 0x64748b, 0xcbd5e1);
    grid2d.rotation.x = Math.PI / 2;
    grid2d.scale.set(1, 1, 4.2 / 6.6);
    grid2d.position.set(0, baseY, 0.01);
    group.add(grid2d);

    group.add(arrow([0, baseY], [3.2, baseY], 0x334155, 0.9));
    group.add(arrow([0, baseY], [0, baseY + 2.1], 0x334155, 0.9));

    // 单位正方形变换后的半透明面积多边形
    const areaGeo = new THREE.BufferGeometry();
    areaGeo.setAttribute('position', new THREE.Float32BufferAttribute([0, baseY, 0.02, scale, baseY, 0.02, scale, baseY + scale, 0.02, 0, baseY, 0.02, scale, baseY + scale, 0.02, 0, baseY + scale, 0.02], 3));
    const areaMesh = new THREE.Mesh(
      areaGeo,
      new THREE.MeshBasicMaterial({ color: RESULT_COLOR, transparent: true, opacity: 0.16, side: THREE.DoubleSide })
    );
    group.add(areaMesh);

    const inputArrows = [];
    const resultArrows = [];
    object.params.vectors.forEach(() => {
      const a = arrow([0, baseY], [scale, baseY], VECTOR_COLOR, 0.78);
      const b = arrow([0, baseY], [scale, baseY], RESULT_COLOR, 1);
      if (a) { group.add(a); inputArrows.push(a); }
      if (b) { group.add(b); resultArrows.push(b); }
    });

    const outline = new THREE.LineLoop(
      new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(0, baseY, 0.03), new THREE.Vector3(scale, baseY, 0.03),
        new THREE.Vector3(scale, baseY + scale, 0.03), new THREE.Vector3(0, baseY + scale, 0.03)
      ]),
      new THREE.LineDashedMaterial({ color: RESULT_COLOR, dashSize: 0.09, gapSize: 0.05 })
    );
    outline.computeLineDistances();
    group.add(outline);

    const label = makeLabel(object.id);
    label.position.set(0, baseY + 2.75, 0);
    group.add(label);
    root.add(group);
    objectNodes.set(object.id, { kind: 'matrix2d', group, scale, inputArrows, resultArrows, outline, areaMesh, base: [0, baseY] });
  }

  /* ---------------- 3. 精密气垫导轨弹簧振子 ---------------- */
  function buildSpringCart(object, index) {
    const group = new THREE.Group();
    group.userData.id = object.id;
    const z = object.position[2] || (index === 0 ? -0.9 : 0.9);
    const railMat = new THREE.MeshStandardMaterial({ map: metalMap, color: 0xdbe4ef, roughness: 0.28, metalness: 0.85 });
    const darkMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.5, metalness: 0.65 });
    const springMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.22, metalness: 0.92 });
    const cartColor = BOB_PALETTE[index % BOB_PALETTE.length];
    const cartMat = new THREE.MeshPhysicalMaterial({ color: cartColor, roughness: 0.24, metalness: 0.72, clearcoat: 0.65 });

    // 铝合金气垫导轨与支座
    const rail = new THREE.Mesh(new THREE.BoxGeometry(7.2, 0.16, 0.58), railMat);
    rail.position.set(0, 0.18, z);
    rail.castShadow = true;
    rail.receiveShadow = true;
    group.add(rail);

    [-3.1, 3.1].forEach((px) => {
      const foot = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.1, 0.68), darkMat);
      foot.position.set(px, 0.05, z);
      group.add(foot);
    });

    // 左侧固定墙与右端限位挡板
    const wall = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.82, 0.64), darkMat);
    wall.position.set(-3.45, 0.58, z);
    wall.castShadow = true;
    group.add(wall);

    const endStop = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.34, 0.56), darkMat);
    endStop.position.set(3.52, 0.42, z);
    group.add(endStop);

    // 3D 螺旋弹簧（初始长度 3.15 m，运行时按小车位移实时缩放）
    const springRestLen = 3.0;
    const springMesh = new THREE.Mesh(buildHelixGeometry(springRestLen, 13, 0.12, 0.018), springMat);
    springMesh.position.set(-3.33, 0.55, z);
    springMesh.castShadow = true;
    group.add(springMesh);

    // 小车车身 + 配重块 + 4 车轮
    const cartGroup = new THREE.Group();
    const cartBody = new THREE.Mesh(new THREE.BoxGeometry(0.74, 0.36, 0.48), cartMat);
    cartBody.position.y = 0.24;
    cartBody.castShadow = true;
    cartGroup.add(cartBody);

    const weightH = 0.08 + Math.min(0.35, (object.params.mass || 1) * 0.045);
    const weight = new THREE.Mesh(
      new THREE.CylinderGeometry(0.15, 0.17, weightH, 24),
      new THREE.MeshStandardMaterial({ color: 0xc89b3c, roughness: 0.26, metalness: 0.88 })
    );
    weight.position.y = 0.42 + weightH / 2;
    weight.castShadow = true;
    cartGroup.add(weight);

    const wheelGeo = new THREE.CylinderGeometry(0.08, 0.08, 0.06, 18);
    wheelGeo.rotateX(Math.PI / 2);
    [[-0.22, -0.24], [0.22, -0.24], [-0.22, 0.24], [0.22, 0.24]].forEach(([wx, wz]) => {
      const wheel = new THREE.Mesh(wheelGeo, darkMat);
      wheel.position.set(wx, 0.08, wz);
      cartGroup.add(wheel);
    });
    cartGroup.position.set(0, 0.26, z);
    group.add(cartGroup);

    const label = makeLabel(object.id);
    label.position.set(index % 2 === 0 ? -1.4 : 1.4, 1.38, z);
    group.add(label);

    root.add(group);
    objectNodes.set(object.id, { kind: 'spring-cart', group, cartGroup, springMesh, springRestLen, wallX: -3.33, z });
  }

  /* ---------------- 4. 二元曲面与二重积分黎曼柱体 ---------------- */
  function buildSurfaceIntegral(object) {
    const group = new THREE.Group();
    group.userData.id = object.id;
    const { fnId, xMin, xMax, yMin, yMax, gridN } = object.params;
    const scale = 0.92;
    const baseY = 1.15;

    // 光滑高度着色曲面（覆盖 [-3, 3]²）
    const segs = 36;
    const planeGeo = new THREE.PlaneGeometry(6 * scale, 6 * scale, segs, segs);
    planeGeo.rotateX(-Math.PI / 2);
    const posAttr = planeGeo.attributes.position;
    const colors = [];
    const tmpColor = new THREE.Color();
    for (let i = 0; i < posAttr.count; i += 1) {
      const x = posAttr.getX(i) / scale;
      const y = -posAttr.getZ(i) / scale;
      const z = surfaceHeight(fnId, x, y);
      posAttr.setY(i, baseY + z * 0.55);
      const t = Math.max(0, Math.min(1, (z + 2) / 5));
      tmpColor.setHSL(0.58 - t * 0.52, 0.72, 0.56);
      colors.push(tmpColor.r, tmpColor.g, tmpColor.b);
    }
    planeGeo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    planeGeo.computeVertexNormals();

    const surfaceMat = new THREE.MeshPhysicalMaterial({
      vertexColors: true,
      roughness: 0.28,
      metalness: 0.08,
      transparent: true,
      opacity: 0.72,
      side: THREE.DoubleSide,
      clearcoat: 0.4
    });
    const surfaceMesh = new THREE.Mesh(planeGeo, surfaceMat);
    group.add(surfaceMesh);

    const wire = new THREE.Mesh(
      planeGeo.clone(),
      new THREE.MeshBasicMaterial({ color: 0x334155, wireframe: true, transparent: true, opacity: 0.14 })
    );
    group.add(wire);

    // 积分区域底框（z = 0 基准平面）
    const framePts = [
      new THREE.Vector3(xMin * scale, baseY, -yMin * scale),
      new THREE.Vector3(xMax * scale, baseY, -yMin * scale),
      new THREE.Vector3(xMax * scale, baseY, -yMax * scale),
      new THREE.Vector3(xMin * scale, baseY, -yMax * scale)
    ];
    const frame = new THREE.LineLoop(
      new THREE.BufferGeometry().setFromPoints(framePts),
      new THREE.LineBasicMaterial({ color: SELECT_COLOR })
    );
    group.add(frame);

    // 黎曼柱体池
    const dx = ((xMax - xMin) / gridN) * scale;
    const dy = ((yMax - yMin) / gridN) * scale;
    const colGeo = new THREE.BoxGeometry(Math.max(0.03, dx * 0.88), 1, Math.max(0.03, dy * 0.88));
    const posMat = new THREE.MeshPhysicalMaterial({ color: 0x2a6a6f, roughness: 0.24, metalness: 0.16, transparent: true, opacity: 0.64 });
    const negMat = new THREE.MeshPhysicalMaterial({ color: 0xb5443c, roughness: 0.24, metalness: 0.16, transparent: true, opacity: 0.64 });
    const prisms = [];
    for (let i = 0; i < gridN; i += 1) {
      const cx = xMin + (i + 0.5) * ((xMax - xMin) / gridN);
      for (let j = 0; j < gridN; j += 1) {
        const cy = yMin + (j + 0.5) * ((yMax - yMin) / gridN);
        const z = surfaceHeight(fnId, cx, cy);
        const h = Math.max(0.015, Math.abs(z) * 0.55);
        const mesh = new THREE.Mesh(colGeo, z >= 0 ? posMat : negMat);
        mesh.scale.y = h;
        mesh.position.set(cx * scale, baseY + (z >= 0 ? h / 2 : -h / 2), -cy * scale);
        group.add(mesh);
        prisms.push(mesh);
      }
    }

    const label = makeLabel(object.id);
    label.position.set(0, baseY + 2.6, 0);
    group.add(label);

    root.add(group);
    objectNodes.set(object.id, { kind: 'surface-integral', group, prisms });
  }

  /* ---------------- 5. 排序算法 3D 柱体阵列 ---------------- */
  function buildSorting(object) {
    const group = new THREE.Group();
    group.userData.id = object.id;
    const count = object.params.values.length;
    const spacing = Math.min(0.85, 7.6 / Math.max(1, count));
    const startX = -((count - 1) * spacing) / 2;

    const deck = new THREE.Mesh(
      new THREE.BoxGeometry(Math.max(4.5, count * spacing + 1.0), 0.14, 1.3),
      new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.42, metalness: 0.55 })
    );
    deck.position.set(0, 0.07, 0);
    deck.receiveShadow = true;
    group.add(deck);

    const bars = [];
    const barW = Math.max(0.24, spacing * 0.64);
    for (let i = 0; i < count; i += 1) {
      const mat = new THREE.MeshPhysicalMaterial({ color: 0x3a6c70, roughness: 0.22, metalness: 0.48, clearcoat: 0.72 });
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(barW, 1, 0.42), mat);
      mesh.position.set(startX + i * spacing, 0.64, 0);
      mesh.castShadow = true;
      group.add(mesh);
      const badge = makeValueLabel(String(object.params.values[i]));
      badge.position.set(startX + i * spacing, 1.4, 0);
      group.add(badge);
      bars.push({ mesh, badge, x: startX + i * spacing, lastVal: object.params.values[i] });
    }

    root.add(group);
    objectNodes.set(object.id, { kind: 'sorting', group, bars });
  }

  function syncScene(sceneDesc) {
    currentScene = sceneDesc;
    clearRoot();
    if (lastModelId !== sceneDesc.modelId) {
      lastModelId = sceneDesc.modelId;
      resetCameraForModel(sceneDesc.modelId);
    }
    sceneDesc.objects.forEach((object, index) => {
      if (object.kind === 'pendulum') buildPendulum(object, index);
      else if (object.kind === 'matrix2d') buildMatrix(object);
      else if (object.kind === 'spring-cart') buildSpringCart(object, index);
      else if (object.kind === 'surface-integral') buildSurfaceIntegral(object);
      else if (object.kind === 'sorting') buildSorting(object);
    });
    setSelected(selectedId);
  }

  function updateSample(sample) {
    if (!sample || !Array.isArray(sample.objects)) return;
    sample.objects.forEach((item) => {
      const node = objectNodes.get(item.id);
      if (!node) return;

      if (node.kind === 'pendulum' && item.pivot && item.position) {
        const pivot = new THREE.Vector3(...item.pivot);
        const bobPosition = new THREE.Vector3(...item.position);
        node.bobGroup.position.copy(bobPosition);
        setCylinderBetween(node.rope, pivot, bobPosition);
        if (node.ring) {
          node.ring.position.set(bobPosition.x, bobPosition.y, bobPosition.z + 0.01);
          node.ring.visible = item.id === selectedId;
        }
      } else if (node.kind === 'matrix2d' && item.vectors) {
        const progress = Number.isFinite(item.progress) ? item.progress : 1;
        item.vectors.forEach((vector, index) => {
          const updateArrow = (mesh, source, weight) => {
            if (!mesh) return;
            const direction = new THREE.Vector3(source[0] * weight, source[1] * weight, 0);
            if (direction.length() < 0.0001) { mesh.visible = false; return; }
            mesh.visible = true;
            mesh.setDirection(direction.clone().normalize());
            mesh.setLength(direction.length(), 0.2, 0.11);
          };
          updateArrow(node.inputArrows[index], vector.input, node.scale);
          const output = [
            vector.input[0] + (vector.output[0] - vector.input[0]) * progress,
            vector.input[1] + (vector.output[1] - vector.input[1]) * progress
          ];
          updateArrow(node.resultArrows[index], output, node.scale);
        });
        if (node.outline && currentScene) {
          const obj = currentScene.objects.find((o) => o.id === item.id);
          if (obj) {
            const m = obj.params.matrix;
            const s = node.scale;
            const corners = [[0, 0], [1, 0], [1, 1], [0, 1]].map(([u, v]) => {
              const tx = (1 - progress) * u + progress * (m[0][0] * u + m[0][1] * v);
              const ty = (1 - progress) * v + progress * (m[1][0] * u + m[1][1] * v);
              return new THREE.Vector3(node.base[0] + tx * s, node.base[1] + ty * s, 0.03);
            });
            node.outline.geometry.dispose();
            node.outline.geometry = new THREE.BufferGeometry().setFromPoints(corners);
            node.outline.computeLineDistances();
            if (node.areaMesh) {
              const p = corners;
              node.areaMesh.geometry.dispose();
              const geo = new THREE.BufferGeometry();
              geo.setAttribute('position', new THREE.Float32BufferAttribute([
                p[0].x, p[0].y, 0.02, p[1].x, p[1].y, 0.02, p[2].x, p[2].y, 0.02,
                p[0].x, p[0].y, 0.02, p[2].x, p[2].y, 0.02, p[3].x, p[3].y, 0.02
              ], 3));
              node.areaMesh.geometry = geo;
            }
          }
        }
      } else if (node.kind === 'spring-cart' && typeof item.x === 'number') {
        const cartX = Math.max(-2.4, Math.min(2.6, item.x * 1.15));
        node.cartGroup.position.x = cartX;
        const springLen = Math.max(0.4, (cartX - 0.37) - node.wallX);
        node.springMesh.scale.x = springLen / node.springRestLen;
      } else if (node.kind === 'surface-integral' && node.prisms) {
        const active = typeof item.activeCells === 'number' ? item.activeCells : node.prisms.length;
        node.prisms.forEach((mesh, idx) => { mesh.visible = idx < active; });
      } else if (node.kind === 'sorting' && Array.isArray(item.array) && node.bars) {
        const minV = Math.min(...item.array, 0);
        const maxV = Math.max(...item.array, 1);
        const span = Math.max(1, maxV - minV);
        const comparing = new Set(item.comparing || []);
        const swapping = new Set(item.swapping || []);
        const sorted = new Set(item.sortedIndices || []);
        item.array.forEach((val, idx) => {
          const b = node.bars[idx];
          if (!b) return;
          const h = 0.25 + ((val - minV) / span) * 2.85;
          b.mesh.scale.y = h;
          const lift = swapping.has(idx) ? 0.18 : (comparing.has(idx) ? 0.08 : 0);
          b.mesh.position.y = 0.14 + h / 2 + lift;
          let color = 0x3a6c70;
          if (swapping.has(idx)) color = 0xb5443c;
          else if (comparing.has(idx)) color = 0xc99636;
          else if (idx === item.pivotIndex) color = 0x6e527c;
          else if (sorted.has(idx)) color = 0x1e3f31;
          b.mesh.material.color.setHex(color);
          b.badge.position.y = 0.14 + h + lift + 0.3;
          if (b.lastVal !== val) {
            b.lastVal = val;
            if (b.badge.material.map) b.badge.material.map.dispose();
            const fresh = makeValueLabel(String(val));
            b.badge.material.map = fresh.material.map;
            b.badge.material.needsUpdate = true;
            fresh.material.dispose();
          }
        });
      }
    });
  }

  function setSelected(id) {
    selectedId = id;
    objectNodes.forEach((node, objectId) => {
      if (node.ring) node.ring.visible = objectId === id;
      if (node.group) node.group.traverse((child) => {
        if (child.isSprite && child.material) child.material.opacity = objectId === id ? 1 : 0.78;
      });
    });
  }

  function pick(event) {
    const rect = canvas.getBoundingClientRect();
    pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);
    const hits = raycaster.intersectObjects([...bobMeshes, ...[...objectNodes.values()].map(node => node.group).filter(Boolean)], true);
    return hits.find(hit => hit.object.userData && hit.object.userData.role === 'bob') || hits[0] || null;
  }

  function pointerDown(event) {
    const hit = pick(event);
    if (hit && hit.object.userData && hit.object.userData.role === 'bob' && currentScene) {
      let node = hit.object;
      while (node && !node.userData.id) node = node.parent;
      if (node && node.userData.id) {
        onSelect && onSelect(node.userData.id);
        const object = currentScene.objects.find(item => item.id === node.userData.id);
        if (object) {
          dragging = { id: object.id, z: object.position[2] };
          dragPlane.constant = -dragging.z;
          canvas.setPointerCapture(event.pointerId);
          onDragAngle && onDragAngle(object.id, null, true);
          pointerMove(event);
          return;
        }
      }
    }
    if (hit) {
      let node = hit.object;
      while (node && !node.userData.id) node = node.parent;
      if (node && node.userData.id) onSelect && onSelect(node.userData.id);
    }
    // 拖动非摆球区域平滑环绕观察三维实验装置
    orbiting = { x: event.clientX, y: event.clientY, theta: orbitState.theta, phi: orbitState.phi };
    try { canvas.setPointerCapture(event.pointerId); } catch { /* ignore */ }
  }

  function pointerMove(event) {
    if (dragging) {
      const rect = canvas.getBoundingClientRect();
      pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const point = new THREE.Vector3();
      if (!raycaster.ray.intersectPlane(dragPlane, point)) return;
      const node = objectNodes.get(dragging.id);
      if (!node) return;
      const dx = point.x - node.pivot.x;
      const dy = point.y - node.pivot.y;
      const theta = Math.max(-Math.PI / 3, Math.min(Math.PI / 3, Math.atan2(dx, -dy)));
      onDragAngle && onDragAngle(dragging.id, theta, false);
      return;
    }
    if (orbiting) {
      const dx = event.clientX - orbiting.x;
      const dy = event.clientY - orbiting.y;
      orbitState.theta = orbiting.theta - dx * 0.007;
      orbitState.phi = Math.max(0.35, Math.min(1.52, orbiting.phi - dy * 0.006));
      applyCamera();
      renderer.render(scene, camera);
    }
  }

  function pointerUp(event) {
    if (dragging) {
      try { canvas.releasePointerCapture(event.pointerId); } catch { /* ignore */ }
      dragging = null;
      onDragEnd && onDragEnd();
    }
    if (orbiting) {
      try { canvas.releasePointerCapture(event.pointerId); } catch { /* ignore */ }
      orbiting = null;
    }
  }

  function dblClick() {
    resetCameraForModel(currentScene ? currentScene.modelId : 'pendulum');
    renderer.render(scene, camera);
  }

  function wheel(event) {
    event.preventDefault();
    orbitState.radius = Math.min(17, Math.max(5.5, orbitState.radius + Math.sign(event.deltaY) * 0.65));
    applyCamera();
    renderer.render(scene, camera);
  }

  function resize() {
    const width = Math.max(1, canvas.clientWidth);
    const height = Math.max(1, canvas.clientHeight);
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  }

  canvas.addEventListener('pointerdown', pointerDown);
  canvas.addEventListener('pointermove', pointerMove);
  canvas.addEventListener('pointerup', pointerUp);
  canvas.addEventListener('pointercancel', pointerUp);
  canvas.addEventListener('dblclick', dblClick);
  canvas.addEventListener('wheel', wheel, { passive: false });

  return {
    available: true,
    syncScene,
    updateSample,
    setSelected,
    resize,
    render() { renderer.render(scene, camera); },
    dispose() {
      canvas.removeEventListener('pointerdown', pointerDown);
      canvas.removeEventListener('pointermove', pointerMove);
      canvas.removeEventListener('pointerup', pointerUp);
      canvas.removeEventListener('pointercancel', pointerUp);
      canvas.removeEventListener('dblclick', dblClick);
      canvas.removeEventListener('wheel', wheel);
      clearRoot();
      bench.geometry.dispose();
      bench.material.dispose();
      frontTrim.geometry.dispose();
      frontTrim.material.dispose();
      grid.geometry.dispose();
      grid.material.dispose();
      woodMap.dispose();
      metalMap.dispose();
      protractorMap.dispose();
      envRT.dispose();
      renderer.dispose();
    }
  };
}
