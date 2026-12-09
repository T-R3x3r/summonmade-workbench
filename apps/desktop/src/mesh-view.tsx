import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { ThreeMFLoader } from "three/examples/jsm/loaders/3MFLoader.js";
import { STLLoader } from "three/examples/jsm/loaders/STLLoader.js";

/**
 * A mesh file (STL or 3MF) in 3D, with z up as in CAD programs. The camera starts in the oblique
 * projection of the board view (one unit along x goes 60 right and 34 up on screen, along y 60 left
 * and 34 up, along z 70 up) and fits the part. Drag to turn, scroll to zoom.
 */

const RIGHT = new THREE.Vector3(60, -60, 0).normalize();
const UP = new THREE.Vector3(34, 34, 70).normalize();
const BACK = new THREE.Vector3().crossVectors(RIGHT, UP).normalize();

function meshOf(name: string, bytes: Uint8Array, color: string): THREE.Object3D {
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  if (/\.3mf$/i.test(name)) return new ThreeMFLoader().parse(buffer);
  const geometry = new STLLoader().parse(buffer);
  geometry.computeVertexNormals();
  return new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color, roughness: 0.55, metalness: 0.1 }));
}

export function MeshView({ name, bytes, theme }: { name: string; bytes: Uint8Array; theme: "light" | "dark" }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let object: THREE.Object3D;
    try {
      object = meshOf(name, bytes, theme === "dark" ? "#8d8d93" : "#a9a9a4");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return;
    }
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(window.devicePixelRatio);
    renderer.toneMapping = THREE.NeutralToneMapping;
    host.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    const pmrem = new THREE.PMREMGenerator(renderer);
    const env = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = env;
    const sun = new THREE.DirectionalLight(0xffffff, 1.2);
    scene.add(sun, sun.target, object);

    const bounds = new THREE.Box3().setFromObject(object);
    const center = bounds.getCenter(new THREE.Vector3());
    const radius = Math.max(bounds.getSize(new THREE.Vector3()).length() / 2, 0.001);
    sun.target.position.copy(center);
    sun.position.copy(center).add(new THREE.Vector3(-0.471, -0.108, 0.875).multiplyScalar(radius * 3));

    const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, -radius * 20, radius * 20);
    camera.up.copy(UP);
    camera.position.copy(center).addScaledVector(BACK, radius * 4);
    camera.lookAt(center);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.copy(center);
    const render = () => renderer.render(scene, camera);
    controls.addEventListener("change", render);

    const fit = () => {
      const width = Math.max(1, host.clientWidth);
      const height = Math.max(1, host.clientHeight);
      renderer.setSize(width, height);
      const aspect = width / height;
      const half = radius * 1.08;
      camera.left = -half * Math.max(aspect, 1);
      camera.right = half * Math.max(aspect, 1);
      camera.top = half / Math.min(aspect, 1);
      camera.bottom = -half / Math.min(aspect, 1);
      camera.updateProjectionMatrix();
      controls.update();
      render();
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(host);
    return () => {
      ro.disconnect();
      controls.dispose();
      object.traverse((o) => {
        const mesh = o as THREE.Mesh;
        mesh.geometry?.dispose();
        for (const material of [mesh.material ?? []].flat()) material.dispose();
      });
      env.dispose();
      pmrem.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, [name, bytes, theme]);

  if (error) return <p className="danger">The 3D view could not read this file: {error}</p>;
  return (
    <figure className="mesh-view">
      <div ref={hostRef} className="mesh-stage" />
      <figcaption className="muted small">Drag to turn, scroll to zoom.</figcaption>
    </figure>
  );
}
