"use client";

import { scanFile } from "@/lib/client/scans";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Billboard, OrbitControls } from "@react-three/drei";
import * as THREE from "three";
import type { MeshRef, Vec3 } from "@/lib/domain/types";

// The brain as glass, with the lesions inside it. Every surface is real geometry: the
// shell is the brain outline of the first scan, each lesion is its own mask's surface.
// Rings are markers (a 3 mm focus would otherwise be invisible); they are not sizes.

export type Frame3D = { label: string; lesions: Lesion3D[] };
export type Lesion3D = { id: number; mesh: string; color: string; ghost: boolean; centre: Vec3; radius: number };

type Props = {
  meshUrl: string;
  meshes: Record<string, MeshRef>;
  centre: Vec3;
  lesions: Lesion3D[];
  selected: number | null;
  onSelect?: (id: number) => void;
  slab?: number | null; // z (mm) of the slice on screen
  spin?: boolean;
  /** Shown in the view's place until its surfaces have arrived and the first frames are drawn. */
  placeholder?: ReactNode;
  distance?: number; // camera distance in mm; larger for wide, short panes
  follow?: boolean; // turn to face the selected lesion (default) or keep spinning
  frames?: Frame3D[]; // every scan in turn, for the time-lapse
};

const glass = () =>
  new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: { tint: { value: new THREE.Color("#9fc2ff") } },
    vertexShader: `varying vec3 vN; varying vec3 vV;
      void main() { vec4 mv = modelViewMatrix * vec4(position, 1.0); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `uniform vec3 tint; varying vec3 vN; varying vec3 vV;
      void main() { vec3 n = normalize(vN); float f = pow(1.0 - abs(dot(n, normalize(vV))), 2.2); float lit = pow(max(dot(n, normalize(vec3(0.35, 0.8, 0.5))), 0.0), 3.0); gl_FragColor = vec4(tint + lit * 0.25, 0.03 + f * 0.52 + lit * 0.07); }`,
  });

function geometry(buf: ArrayBuffer, ref: MeshRef) {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(buf, ref.v, ref.vn * 3), 3));
  g.setIndex(new THREE.BufferAttribute(new Uint32Array(buf, ref.i, ref.in), 1));
  g.computeVertexNormals();
  return g;
}

function Ring({ radius, color, active }: { radius: number; color: string; active: boolean }) {
  const ref = useRef<THREE.Mesh>(null);
  useFrame(({ clock }) => {
    if (!ref.current) return;
    const s = active ? 1 + 0.18 * Math.sin(clock.elapsedTime * 3.2) : 1;
    ref.current.scale.setScalar(s);
  });
  const r = Math.max(radius * 1.25, 4.5);
  return (
    <Billboard>
      <mesh ref={ref} renderOrder={5}>
        <ringGeometry args={[r, r + (active ? 1.5 : 0.8), 48]} />
        <meshBasicMaterial color={color} transparent opacity={active ? 1 : 0.75} depthTest={false} side={THREE.DoubleSide} />
      </mesh>
    </Billboard>
  );
}

/** Turns the camera, at its current distance, until the chosen lesion faces the viewer. */
function FaceLesion({ target, controls }: { target: THREE.Vector3 | null; controls: React.RefObject<{ update: () => void } | null> }) {
  const { camera } = useThree();
  const goal = useRef<THREE.Vector3 | null>(null);
  useEffect(() => {
    // Lesions near the centre look the same from every side; leave the view alone.
    goal.current = target && target.length() > 12 ? target.clone().normalize().lerp(new THREE.Vector3(0, 0.25, 0), 0.25).normalize() : null;
  }, [target]);
  useFrame((_, dt) => {
    if (!goal.current) return;
    const dist = camera.position.length();
    const dir = camera.position.clone().normalize();
    if (dir.angleTo(goal.current) < 0.01) { goal.current = null; return; }
    dir.lerp(goal.current, Math.min(1, dt * 3.2)).normalize();
    camera.position.copy(dir.multiplyScalar(dist));
    camera.lookAt(0, 0, 0);
    controls.current?.update();
  });
  return null;
}

/** A lesion arrives by growing from its own centre, so the eye catches what changed. */
function Arrive({ at, children }: { at: Vec3; children: React.ReactNode }) {
  const ref = useRef<THREE.Group>(null);
  const s = useRef(0.2);
  useFrame((_, dt) => {
    if (!ref.current || s.current >= 0.999) return;
    s.current = Math.min(1, s.current + (1 - s.current) * Math.min(1, dt * 9) + 0.002);
    ref.current.scale.setScalar(s.current);
  });
  return <group position={at}><group ref={ref} scale={0.2}><group position={[-at[0], -at[1], -at[2]]}>{children}</group></group></group>;
}

function Scene({ buf, meshes, centre, lesions, selected, onSelect, slab, spin, follow = true }: Omit<Props, "meshUrl"> & { buf: ArrayBuffer }) {
  const brain = useMemo(() => (meshes.brain ? geometry(buf, meshes.brain) : null), [buf, meshes]);
  const shell = useMemo(() => glass(), []);
  const geos = useMemo(() => Object.fromEntries(lesions.filter((l) => meshes[l.mesh]).map((l) => [l.mesh, geometry(buf, meshes[l.mesh])])), [buf, meshes, lesions]);
  const [moved, setMoved] = useState(false);
  const controls = useRef<{ update: () => void } | null>(null);
  const sel = lesions.find((l) => l.id === selected);
  // Scanner space (x, y, z) sits on screen as (x, z, -y) after the turn below.
  const facing = useMemo(() => (sel ? new THREE.Vector3(sel.centre[0] - centre[0], sel.centre[2] - centre[2], -(sel.centre[1] - centre[1])) : null), [sel, centre]);
  const still = typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  return (
    <>
      <ambientLight intensity={0.55} />
      <directionalLight position={[120, 220, 260]} intensity={1.5} />
      <directionalLight position={[-200, -40, -160]} intensity={0.35} color="#7fa6ff" />
      {/* Scanner space (x right, y front, z up) turned so that up is up on screen. */}
      <group rotation={[-Math.PI / 2, 0, 0]}>
        <group position={[-centre[0], -centre[1], -centre[2]]}>
          {brain ? <mesh geometry={brain} material={shell} renderOrder={1} /> : null}
          {slab != null ? (
            <mesh position={[centre[0], centre[1], slab]} renderOrder={2}>
              <planeGeometry args={[138, 172]} />
              <meshBasicMaterial color="#a9c8ff" transparent opacity={0.055} side={THREE.DoubleSide} depthWrite={false} />
            </mesh>
          ) : null}
          {lesions.map((l) => {
            const g = geos[l.mesh];
            if (!g) return null;
            const on = selected === l.id;
            return (
              <group key={`${l.mesh}`}>
                <Arrive at={l.centre}>
                <mesh geometry={g} renderOrder={3}>
                  {l.ghost ? (
                    <meshBasicMaterial color={on ? "#c5cee0" : l.color} transparent opacity={on ? 0.5 : 0.2} depthWrite={false} side={THREE.DoubleSide} />
                  ) : (
                    <meshStandardMaterial color={l.color} emissive={l.color} emissiveIntensity={on ? 1.1 : 0.55} roughness={0.35} side={THREE.DoubleSide} />
                  )}
                </mesh>
                </Arrive>
                <group position={l.centre}>
                  {(!l.ghost && l.radius < 6) || on ? <Ring radius={l.radius} color={l.color} active={on} /> : null}
                  <mesh
                    onClick={(e) => { e.stopPropagation(); onSelect?.(l.id); }}
                    onPointerOver={() => { document.body.style.cursor = "pointer"; }}
                    onPointerOut={() => { document.body.style.cursor = ""; }}
                  >
                    <sphereGeometry args={[Math.max(l.radius, 5), 12, 12]} />
                    <meshBasicMaterial transparent opacity={0} depthWrite={false} />
                  </mesh>
                </group>
              </group>
            );
          })}
        </group>
      </group>
      <FaceLesion target={follow ? facing : null} controls={controls} />
      <OrbitControls ref={controls as never} enablePan={false} enableDamping dampingFactor={0.08} minDistance={170} maxDistance={700} autoRotate={Boolean(spin) && !moved && !still && (selected == null || !follow)} autoRotateSpeed={0.7} onStart={() => setMoved(true)} />
    </>
  );
}

export default function Brain3D({ meshUrl, distance = 320, frames, placeholder, ...rest }: Props) {
  // Time-lapse: null is the live view; a number is the scan being shown.
  const [frame, setFrame] = useState<number | null>(null);
  const playing = frame != null;
  const count = frames?.length ?? 0;
  useEffect(() => {
    if (!playing || count < 2) return;
    const id = setInterval(() => setFrame((f) => (f == null ? null : (f + 1) % count)), 1500);
    return () => clearInterval(id);
  }, [playing, count]);
  const shown = playing && frames ? frames[Math.min(frame, count - 1)] : null;
  // Keyed by address, so a mesh from the previous case is never drawn for this one.
  const [got, setGot] = useState<{ url: string; buf: ArrayBuffer | null; failed: boolean } | null>(null);
  useEffect(() => {
    let dead = false;
    scanFile(meshUrl).then((local) => fetch(local)).then((r) => (r.ok ? r.arrayBuffer() : Promise.reject())).then((b) => { if (!dead) setGot({ url: meshUrl, buf: b, failed: false }); }).catch(() => { if (!dead) setGot({ url: meshUrl, buf: null, failed: true }); });
    return () => { dead = true; };
  }, [meshUrl]);
  const mine = got?.url === meshUrl ? got : null;
  // The brain turns only while it is on screen: scrolled away, it stops drawing, so a phone is
  // not kept busy by a picture nobody is looking at.
  const box = useRef<HTMLDivElement>(null);
  const [onScreen, setOnScreen] = useState(true);
  const [drawn, setDrawn] = useState(false);
  const here = Boolean(mine?.buf);
  useEffect(() => {
    const el = box.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(([e]) => setOnScreen(e.isIntersecting), { rootMargin: "120px" });
    io.observe(el);
    return () => io.disconnect();
  }, [here]);
  const buf = mine?.buf ?? null, failed = Boolean(mine?.failed);
  if (failed) return <div className="grid h-full place-items-center text-[12.5px] text-ink-3">The 3D model could not be loaded.</div>;
  if (!buf) return placeholder ? <div className="relative h-full w-full">{placeholder}</div> : <div className="grid h-full place-items-center text-[12.5px] text-ink-3">Building the 3D view</div>;
  return (
    <div ref={box} className="relative h-full w-full">
      {/* The stand-in picture stays until the live view has drawn its first frames. */}
      {placeholder && !drawn ? placeholder : null}
      <Canvas onCreated={() => window.setTimeout(() => setDrawn(true), 250)} frameloop={onScreen ? "always" : "never"} camera={{ position: [-0.38 * distance, 0.29 * distance, 0.88 * distance], fov: 30, near: 10, far: 2000 }} dpr={[1, 2]} gl={{ antialias: true, alpha: true }}>
        <Scene buf={buf} {...rest} lesions={shown ? shown.lesions : rest.lesions} selected={shown ? null : rest.selected} slab={shown ? null : rest.slab} />
      </Canvas>
      {count > 1 ? (
        <div className="absolute bottom-2.5 right-2.5 flex items-center gap-2 text-[12px]">
          {shown ? (
            <span className="flex items-center gap-2 rounded-lg bg-black/55 px-2 py-1 backdrop-blur" role="status">
              <span className="tnum font-semibold">{shown.label}</span>
              <span className="flex gap-1" aria-hidden>{frames!.map((_, i) => <span key={i} className={`size-1.5 rounded-full ${i === frame ? "bg-ice" : "bg-white/25"}`} />)}</span>
            </span>
          ) : null}
          <button className="btn h-8 px-2.5 text-[12.5px]" onClick={() => setFrame(playing ? null : 0)} aria-pressed={playing}>{playing ? "Stop" : "Play the scans"}</button>
        </div>
      ) : null}
    </div>
  );
}
