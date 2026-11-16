import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

// Small decorative 3D accent for the hero card: three soft, floating blocks.
export function initHeroScene(canvas) {
  if (!canvas) return;

  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  } catch {
    canvas.remove(); // No WebGL: just hide the decoration.
    return;
  }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 50);
  camera.position.set(0, 0, 9);

  scene.add(new THREE.HemisphereLight(0xffffff, 0x8899aa, 1.6));
  const key = new THREE.DirectionalLight(0xffffff, 2.2);
  key.position.set(4, 6, 5);
  scene.add(key);

  const geometry = new RoundedBoxGeometry(1.4, 1.4, 1.4, 6, 0.3);
  const blocks = [
    { color: 0x0f766e, pos: [-1.2, 0.35, 0], scale: 1 },
    { color: 0x5eead4, pos: [1.15, 0.85, -0.6], scale: 0.72 },
    { color: 0xf5b14c, pos: [0.45, -1.0, 0.5], scale: 0.58 },
  ].map((spec, i) => {
    const mesh = new THREE.Mesh(
      geometry,
      new THREE.MeshStandardMaterial({ color: spec.color, roughness: 0.38, metalness: 0.08 })
    );
    mesh.position.set(...spec.pos);
    mesh.scale.setScalar(spec.scale);
    mesh.rotation.set(0.5 + i * 0.7, 0.6 * i, 0.2);
    mesh.userData.baseY = spec.pos[1];
    return mesh;
  });

  const group = new THREE.Group();
  blocks.forEach((b) => group.add(b));
  scene.add(group);

  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function resize() {
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    if (reduceMotion) renderer.render(scene, camera);
  }
  new ResizeObserver(resize).observe(canvas);
  resize();

  const api = {
    // Recolor the blocks, e.g. to match the kid or parent theme.
    setPalette(colors) {
      blocks.forEach((m, i) => m.material.color.setHex(colors[i % colors.length]));
      if (reduceMotion) renderer.render(scene, camera);
    },
  };

  if (reduceMotion) return api;

  // Gentle tilt toward the mouse.
  let targetX = 0;
  let targetY = 0;
  window.addEventListener('pointermove', (e) => {
    targetY = (e.clientX / window.innerWidth - 0.5) * 0.5;
    targetX = (e.clientY / window.innerHeight - 0.5) * 0.3;
  });

  const timer = new THREE.Timer();
  renderer.setAnimationLoop((time) => {
    timer.update(time);
    const t = timer.getElapsed();
    blocks.forEach((m, i) => {
      m.rotation.y += 0.003 * (i + 1);
      m.rotation.x += 0.0015;
      m.position.y = m.userData.baseY + Math.sin(t * 0.8 + i * 1.7) * 0.12;
    });
    group.rotation.x += (targetX - group.rotation.x) * 0.05;
    group.rotation.y += (targetY - group.rotation.y) * 0.05;
    renderer.render(scene, camera);
  });
  return api;
}
