import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

declare global {
  interface Window {
    __MODEL_READY?: boolean;
    __MODEL_ERROR?: string;
    __MODEL_INFO?: unknown;
  }
}

const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(1);
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.1;
renderer.shadowMap.enabled = true;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color('#1a1d22');
const camera = new THREE.PerspectiveCamera(38, window.innerWidth / window.innerHeight, 0.01, 100);
camera.position.set(2.2, 1.5, 3.0);

scene.add(new THREE.HemisphereLight('#dfe8ff', '#3a2a1c', 1.2));
const sun = new THREE.DirectionalLight('#ffe4bd', 3.2);
sun.position.set(4, 7, 5);
sun.castShadow = true;
scene.add(sun);

const ground = new THREE.Mesh(
  new THREE.CircleGeometry(6, 48),
  new THREE.MeshStandardMaterial({ color: '#3b3a38', roughness: 0.95 }),
);
ground.rotation.x = -Math.PI / 2;
ground.receiveShadow = true;
scene.add(ground);

const params = new URLSearchParams(location.search);
const modelUrl = params.get('model') || '/assets/models/white/pawn.glb';

const loader = new GLTFLoader();
loader.setMeshoptDecoder(MeshoptDecoder);
loader.load(
  modelUrl,
  (gltf) => {
    const root = gltf.scene;
    root.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.isMesh) {
        mesh.castShadow = true;
        mesh.receiveShadow = true;
      }
    });
    scene.add(root);
    root.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(root);
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    root.position.x -= center.x;
    root.position.z -= center.z;
    root.position.y -= box.min.y;
    root.updateMatrixWorld(true);
    const height = size.y;
    camera.position.set(height * 0.95, height * 0.72, height * 1.75);
    camera.lookAt(0, height * 0.5, 0);
    window.__MODEL_INFO = {
      size: size.toArray().map((n) => +n.toFixed(3)),
      center: center.toArray().map((n) => +n.toFixed(3)),
      animations: gltf.animations.map((a) => a.name),
      meshes: (() => {
        let n = 0;
        root.traverse((o) => {
          if ((o as THREE.Mesh).isMesh) n += 1;
        });
        return n;
      })(),
    };
    window.__MODEL_READY = true;
  },
  undefined,
  (err) => {
    window.__MODEL_ERROR = String(err?.message || err);
  },
);

function animate() {
  requestAnimationFrame(animate);
  renderer.render(scene, camera);
}
animate();
