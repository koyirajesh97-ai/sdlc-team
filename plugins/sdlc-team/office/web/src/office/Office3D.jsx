import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Html, OrbitControls, RoundedBox } from '@react-three/drei';
import * as THREE from 'three';
import { DESKS, LAB_SEATS, HR_SEATS, CEO_SEAT, PODS, ZONES, FURNITURE, ENTRANCE, PRESENTER, route, assignSeats, placements } from './layout.js';
import { makeScreens, slideTexture, boardTexture } from './screens.js';

import { STATUS_COLOR, SQUAD_COLOR } from '../theme.js';
const SKIN = ['#E9C6A6', '#C99A74', '#A8754F', '#7A5236', '#F1D3BC'];
const HAIR = ['#2B2420', '#4A3626', '#7A5A3A', '#1C1C1C', '#9C8A74', '#5A4636'];
const hash = (s) => { let h = 0; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) | 0; return Math.abs(h); };

const M = {
  floor: '#D9D7D1', plaster: '#F1F0EC', wallTop: '#C8C6C0', birch: '#D9C39F', steel: '#4A4F55', chair: '#3A4047',
  carpetMeet: '#C5CCD3', carpetOffice: '#CDD2C9', kitchen: '#E3D8C6', lab: '#D6DCE0', glass: '#BBD3DC', rack: '#2F3338'
};

// ---------- static architecture ----------
function Box({ p, s, c, r = 0, cast = true, receive = true, ...rest }) {
  return (
    <mesh position={p} rotation={[0, r, 0]} castShadow={cast} receiveShadow={receive} {...rest}>
      <boxGeometry args={s} />
      <meshStandardMaterial color={c} roughness={0.85} />
    </mesh>
  );
}
function Rug({ z, c }) {
  const w = z.x1 - z.x0, d = z.z1 - z.z0;
  return <mesh rotation={[-Math.PI / 2, 0, 0]} position={[(z.x0 + z.x1) / 2, 0.012, (z.z0 + z.z1) / 2]} receiveShadow><planeGeometry args={[w, d]} /><meshStandardMaterial color={c} roughness={1} /></mesh>;
}
function Glass({ from, to, h = 2.3 }) {
  const len = Math.hypot(to[0] - from[0], to[1] - from[1]);
  const ang = Math.atan2(to[1] - from[1], to[0] - from[0]);
  return (
    <group position={[(from[0] + to[0]) / 2, 0, (from[1] + to[1]) / 2]} rotation={[0, -ang, 0]}>
      <mesh position={[0, h / 2, 0]}><boxGeometry args={[len, h, 0.05]} /><meshStandardMaterial color={M.glass} transparent opacity={0.22} roughness={0.1} metalness={0.1} depthWrite={false} /></mesh>
      <mesh position={[0, h, 0]} castShadow><boxGeometry args={[len, 0.06, 0.08]} /><meshStandardMaterial color={M.steel} /></mesh>
      <mesh position={[0, 0.04, 0]}><boxGeometry args={[len, 0.08, 0.08]} /><meshStandardMaterial color={M.steel} /></mesh>
    </group>
  );
}
function Plant({ p, s = 1 }) {
  return (
    <group position={[p[0], 0, p[1]]} scale={s}>
      <mesh position={[0, 0.3, 0]} castShadow><cylinderGeometry args={[0.28, 0.22, 0.6, 16]} /><meshStandardMaterial color="#BFAF98" roughness={0.9} /></mesh>
      {[0, 1, 2, 3, 4].map((i) => (
        <mesh key={i} position={[Math.cos(i * 1.3) * 0.18, 0.95 + (i % 3) * 0.18, Math.sin(i * 1.3) * 0.18]} castShadow>
          <icosahedronGeometry args={[0.32 - i * 0.03, 0]} /><meshStandardMaterial color={i % 2 ? '#5E8A55' : '#6F9C62'} flatShading roughness={0.8} />
        </mesh>
      ))}
    </group>
  );
}
function Windows({ night }) {
  const panes = [];
  for (let x = -21; x <= 21; x += 3.2) panes.push(x);
  return (
    <group>
      {panes.map((x) => <mesh key={x} position={[x, 1.75, -14.43]}><planeGeometry args={[2.6, 1.6]} /><meshStandardMaterial color={night ? '#2D3E55' : '#CFE2EE'} emissive={night ? '#16233A' : '#9FC3DA'} emissiveIntensity={night ? 0.4 : 0.25} /></mesh>)}
    </group>
  );
}
function Architecture({ night }) {
  const { yourOffice: yo, meeting: mt, kitchen: kt, lab, servers: sv, ceo, hr } = ZONES;
  return (
    <group>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0, 0]} receiveShadow><planeGeometry args={[47, 30.5]} /><meshStandardMaterial color={M.floor} roughness={1} /></mesh>
      <mesh position={[0, -0.26, 0]} receiveShadow><boxGeometry args={[47.4, 0.5, 30.9]} /><meshStandardMaterial color="#AEB6BB" roughness={1} /></mesh>
      <Rug z={yo} c="#D3CDC2" /><Rug z={mt} c={M.carpetMeet} /><Rug z={kt} c={M.kitchen} /><Rug z={lab} c={M.lab} /><Rug z={sv} c="#C3C8CC" />
      <Rug z={{ x0: -11, x1: 11.2, z0: -1.3, z1: 10.6 }} c={M.carpetOffice} />
      {/* back walls (cut-away model: front walls are left open) */}
      <Box p={[0, 1.5, -14.6]} s={[47, 3, 0.3]} c={M.plaster} />
      <Box p={[-23.35, 1.5, 0.2]} s={[0.3, 3, 29.9]} c={M.plaster} />
      <Box p={[0, 3.02, -14.6]} s={[47, 0.06, 0.34]} c={M.wallTop} cast={false} />
      <Windows night={night} />
      {/* your office */}
      <Glass from={[yo.x1, yo.z0]} to={[yo.x1, -10]} /><Glass from={[yo.x1, -8]} to={[yo.x1, yo.z1]} /><Glass from={[yo.x0, yo.z1]} to={[yo.x1, yo.z1]} />
      <Box p={[-19.6, 0.38, -11.4]} s={[2.6, 0.06, 1.2]} c={M.birch} /><Box p={[-19.6, 0.18, -11.4]} s={[2.4, 0.36, 1]} c={M.steel} />
      <Box p={[-19.6, 0.82, -11.75]} s={[0.9, 0.55, 0.05]} c="#202428" />
      <mesh position={[-19.6, 0.5, -10.4]} castShadow><boxGeometry args={[0.6, 0.12, 0.6]} /><meshStandardMaterial color="#8A3B2E" /></mesh>
      <Plant p={[-22.2, -6.4]} s={1.1} />
      {/* meeting room */}
      <Glass from={[mt.x0, mt.z0]} to={[mt.x0, mt.z1]} /><Glass from={[mt.x1, mt.z0]} to={[mt.x1, mt.z1]} />
      <Glass from={[mt.x0, mt.z1]} to={[-7.7, mt.z1]} /><Glass from={[-6.3, mt.z1]} to={[mt.x1, mt.z1]} />
      <RoundedBox args={[4.6, 0.08, 1.7]} radius={0.04} position={[-7, 0.74, -10]} castShadow receiveShadow><meshStandardMaterial color={M.birch} /></RoundedBox>
      <Box p={[-7, 0.37, -10]} s={[0.4, 0.72, 0.4]} c={M.steel} />
      {/* kitchen */}
      <Box p={[15.4, 0.45, -13.75]} s={[11.5, 0.9, 1.1]} c="#E9E6DF" /><Box p={[15.4, 0.93, -13.75]} s={[11.6, 0.06, 1.2]} c="#6C7277" />
      <Box p={[11.2, 1.15, -13.95]} s={[0.5, 0.45, 0.45]} c="#2D3135" />
      <Box p={[21.7, 1.0, -13.7]} s={[1.1, 2, 1]} c="#D6D8DA" />
      {FURNITURE.tables.map(([x, z]) => (
        <group key={x} position={[x, 0, z]}>
          <mesh position={[0, 0.74, 0]} castShadow receiveShadow><cylinderGeometry args={[0.85, 0.85, 0.06, 32]} /><meshStandardMaterial color="#F4F1EA" /></mesh>
          <mesh position={[0, 0.37, 0]}><cylinderGeometry args={[0.08, 0.3, 0.72, 12]} /><meshStandardMaterial color={M.steel} /></mesh>
        </group>
      ))}
      <group position={[FURNITURE.highTable[0], 0, FURNITURE.highTable[1]]}>
        <mesh position={[0, 1.05, 0]} castShadow><cylinderGeometry args={[0.45, 0.45, 0.05, 24]} /><meshStandardMaterial color={M.birch} /></mesh>
        <mesh position={[0, 0.52, 0]}><cylinderGeometry args={[0.05, 0.22, 1.04, 10]} /><meshStandardMaterial color={M.steel} /></mesh>
      </group>
      <RoundedBox args={[3.2, 0.5, 1]} radius={0.15} position={[20.5, 0.3, -5.9]} castShadow><meshStandardMaterial color="#6B7C8C" /></RoundedBox>
      <RoundedBox args={[3.2, 0.7, 0.3]} radius={0.12} position={[20.5, 0.65, -5.5]} castShadow><meshStandardMaterial color="#5F7080" /></RoundedBox>
      <Plant p={[9.2, -6.3]} /><Plant p={[22.2, -9.8]} s={0.9} />
      {/* test lab */}
      <Glass from={[lab.x1, lab.z0]} to={[lab.x1, 3.8]} /><Glass from={[lab.x1, 5.4]} to={[lab.x1, lab.z1]} /><Glass from={[lab.x0, lab.z0]} to={[lab.x1, lab.z0]} />
      <Box p={[-20.6, 0.74, 2.4]} s={[1.1, 0.06, 7.6]} c={M.birch} /><Box p={[-20.6, 0.36, 2.4]} s={[0.9, 0.7, 7.2]} c="#DADDE0" />
      <Box p={[-22.8, 1.1, -1.2]} s={[0.6, 2.2, 1.6]} c="#3B4046" />
      {/* HR office (below the test lab) */}
      <Rug z={hr} c="#E2D6DA" />
      <Glass from={[hr.x1, hr.z0]} to={[hr.x1, 11.3]} /><Glass from={[hr.x1, 12.8]} to={[hr.x1, hr.z1]} /><Glass from={[hr.x0, hr.z0]} to={[hr.x1, hr.z0]} />
      {HR_SEATS.map((s) => <Box key={s.key} p={[-20.6, 0.74, s.pos[1]]} s={[1.1, 0.06, 1.8]} c={M.birch} />)}
      <Plant p={[-22.1, 14]} s={0.8} />
      {/* CEO office (east wall) */}
      <Rug z={ceo} c="#CBD3DC" />
      <Glass from={[ceo.x0, ceo.z0]} to={[ceo.x0, 1.5]} /><Glass from={[ceo.x0, 2.9]} to={[ceo.x0, ceo.z1]} /><Glass from={[ceo.x0, ceo.z0]} to={[ceo.x1, ceo.z0]} /><Glass from={[ceo.x0, ceo.z1]} to={[ceo.x1, ceo.z1]} />
      <RoundedBox args={[1.2, 0.08, 2.2]} radius={0.03} position={[20.55, 0.74, 0.4]} castShadow receiveShadow><meshStandardMaterial color="#6B4F3A" /></RoundedBox>
      <Box p={[20.55, 0.36, 0.4]} s={[1, 0.7, 2]} c="#5A4232" />
      <Plant p={[22.1, -2.8]} s={1} /><Plant p={[22.1, 3.8]} s={0.8} />
      {/* server room */}
      <Glass from={[sv.x0, sv.z0]} to={[sv.x0, 7.2]} /><Glass from={[sv.x0, 8.6]} to={[sv.x0, sv.z1]} /><Glass from={[sv.x0, sv.z0]} to={[sv.x1, sv.z0]} />
      {/* desk pods */}
      {PODS.map(([x, z], i) => (
        <group key={i} position={[x, 0, z]}>
          <Box p={[0, 0.74, 0]} s={[3.4, 0.06, 1.7]} c={M.birch} />
          <Box p={[0, 0.98, 0]} s={[3.3, 0.42, 0.04]} c="#A9B5AC" />
          {[[-1.6, -0.75], [1.6, -0.75], [-1.6, 0.75], [1.6, 0.75]].map(([lx, lz], k) => <Box key={k} p={[lx, 0.36, lz]} s={[0.05, 0.72, 0.05]} c={M.steel} cast={false} />)}
        </group>
      ))}
      <Plant p={[-11.6, 4.6]} s={0.9} /><Plant p={[11.8, 4.6]} s={0.9} /><Plant p={[0.1, 4.6]} s={0.7} />
      <Plant p={[-1.4, -6.2]} s={0.8} /><Plant p={[7.6, -6.2]} s={0.8} />
      {/* entrance mat */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[ENTRANCE.pos[0], 0.015, 14.3]}><planeGeometry args={[3, 1]} /><meshStandardMaterial color="#5A6168" /></mesh>
    </group>
  );
}

function ZoneLabels() {
  const labels = [
    ['Your office (Owner)', -18.4, -6.4], [ZONES.ceo.label, 19.9, -2.8], [ZONES.hr.label, -18.4, 7.6], [ZONES.meeting.label, -7, -6.4], [ZONES.standup.label, 3, -6.6],
    [ZONES.kitchen.label, 13.6, -6.4], [ZONES.lab.label, -18.4, -1.6], [ZONES.servers.label, 19.9, 6.8], ['Entrance', 0.4, 14.2]
  ];
  return labels.map(([t, x, z]) => (
    <Html key={t} position={[x, 0.05, z]} center zIndexRange={[5, 0]} style={{ pointerEvents: 'none' }}>
      <div className="zone-label">{t}</div>
    </Html>
  ));
}

// ---------- furniture that reacts to people ----------
function Chair({ seat }) {
  const [x, z] = seat.pos;
  const back = seat.face; // chair back is behind the sitter
  return (
    <group position={[x, 0, z]} rotation={[0, back, 0]}>
      <mesh position={[0, 0.46, 0]} castShadow><boxGeometry args={[0.5, 0.07, 0.48]} /><meshStandardMaterial color={M.chair} /></mesh>
      <mesh position={[0, 0.8, -0.24]} castShadow><boxGeometry args={[0.48, 0.6, 0.06]} /><meshStandardMaterial color={M.chair} /></mesh>
      <mesh position={[0, 0.23, 0]}><cylinderGeometry args={[0.03, 0.03, 0.44, 8]} /><meshStandardMaterial color={M.steel} /></mesh>
      <mesh position={[0, 0.03, 0]}><cylinderGeometry args={[0.28, 0.28, 0.04, 5]} /><meshStandardMaterial color={M.steel} /></mesh>
    </group>
  );
}
function Monitor({ seat, map }) {
  const [x, z] = seat.monitor;
  return (
    <group position={[x, 0.77, z]} rotation={[0, seat.face + Math.PI, 0]}>
      <mesh position={[0, 0.32, 0]} castShadow><boxGeometry args={[0.74, 0.46, 0.04]} /><meshStandardMaterial color="#25292D" /></mesh>
      <mesh position={[0, 0.32, 0.022]}><planeGeometry args={[0.68, 0.4]} /><meshBasicMaterial map={map} toneMapped={false} /></mesh>
      <mesh position={[0, 0.06, 0]}><boxGeometry args={[0.06, 0.12, 0.04]} /><meshStandardMaterial color="#25292D" /></mesh>
      <mesh position={[0, 0.01, 0.06]}><boxGeometry args={[0.24, 0.02, 0.18]} /><meshStandardMaterial color="#25292D" /></mesh>
      <mesh position={[0, 0.01, 0.32]}><boxGeometry args={[0.42, 0.02, 0.14]} /><meshStandardMaterial color="#E6E6E2" /></mesh>
    </group>
  );
}
function Racks({ busy }) {
  const leds = useRef([]);
  useFrame(({ clock }) => {
    const t = clock.elapsedTime * (busy ? 9 : 2.5);
    leds.current.forEach((m, i) => { if (m) m.emissiveIntensity = 0.4 + 0.6 * (Math.sin(t + i * 1.7) > 0.2 ? 1 : 0.15); });
  });
  return (
    <group>
      {[9.2, 10.8, 12.4, 14].map((z, r) => (
        <group key={z} position={[21.3, 0, z]}>
          <mesh position={[0, 1.05, 0]} castShadow><boxGeometry args={[1.1, 2.1, 1.2]} /><meshStandardMaterial color={M.rack} roughness={0.6} /></mesh>
          {[0, 1, 2, 3, 4, 5].map((k) => (
            <mesh key={k} position={[-0.56, 0.45 + k * 0.28, -0.35 + (k % 3) * 0.3]}>
              <boxGeometry args={[0.02, 0.05, 0.08]} />
              <meshStandardMaterial ref={(m) => { leds.current[r * 6 + k] = m; }} color={k % 2 ? '#43D17A' : '#5AA9FF'} emissive={k % 2 ? '#43D17A' : '#5AA9FF'} emissiveIntensity={1} />
            </mesh>
          ))}
        </group>
      ))}
    </group>
  );
}
function PresentationScreen({ texture }) {
  return (
    <group position={[-7, 1.55, -14.4]}>
      <mesh><boxGeometry args={[3.2, 1.9, 0.06]} /><meshStandardMaterial color="#1E2226" /></mesh>
      <mesh position={[0, 0, 0.035]}><planeGeometry args={[3.04, 1.72]} /><meshBasicMaterial map={texture} toneMapped={false} /></mesh>
    </group>
  );
}
function Whiteboard({ texture }) {
  return (
    <group position={[3, 1.35, -14.35]}>
      <mesh><boxGeometry args={[3.6, 1.9, 0.05]} /><meshStandardMaterial color="#C9CDD1" /></mesh>
      <mesh position={[0, 0, 0.03]}><planeGeometry args={[3.45, 1.72]} /><meshBasicMaterial map={texture} toneMapped={false} /></mesh>
    </group>
  );
}

// ---------- people ----------
const SPEED = 3.1;
function Person({ person, place, selected, onSelect, registry }) {
  const group = useRef(), body = useRef(), legL = useRef(), legR = useRef(), armL = useRef(), armR = useRef(), head = useRef(), ring = useRef();
  const mats = useRef([]);
  const motion = useRef(null);
  const squad = SQUAD_COLOR[person.squad] || SQUAD_COLOR.eng;
  const h = hash(person.id);
  const skin = SKIN[h % SKIN.length], hair = HAIR[(h >> 3) % HAIR.length];
  const status = place.status;
  const color = STATUS_COLOR[status] || STATUS_COLOR.none;

  useEffect(() => {
    const spot = place.spot || ENTRANCE;
    const m = motion.current;
    if (!m) {
      motion.current = { x: spot.pos[0], z: spot.pos[1], path: [], spot, heading: spot.face || 0, alpha: place.hidden ? 0 : 1, phase: h % 7, headY: 2 };
      registry.set(person.id, motion.current);
      return;
    }
    if (m.spot && m.spot.key === spot.key) return;
    if (m.alpha < 0.05 && !place.hidden) { m.x = ENTRANCE.pos[0]; m.z = ENTRANCE.pos[1]; m.spot = ENTRANCE; m.path = route(ENTRANCE, spot); }
    else if (m.path.length) m.path = route({ pos: [m.x, m.z], out: [] }, spot);
    else m.path = route(m.spot, spot);
    m.spot = spot;
  }, [place.spot && place.spot.key, place.hidden]);

  useFrame((state, dt) => {
    const m = motion.current; if (!m || !group.current) return;
    dt = Math.min(dt, 0.05);
    let walking = false;
    if (m.path.length) {
      const [tx, tz] = m.path[0];
      const dx = tx - m.x, dz = tz - m.z, d = Math.hypot(dx, dz);
      const step = SPEED * dt;
      if (d <= step) { m.x = tx; m.z = tz; m.path.shift(); } else { m.x += (dx / d) * step; m.z += (dz / d) * step; }
      if (d > 0.01) m.heading = lerpAngle(m.heading, Math.atan2(dx, dz), Math.min(1, dt * 10));
      walking = true;
    } else if (m.spot) {
      m.heading = lerpAngle(m.heading, m.spot.face || 0, Math.min(1, dt * 6));
    }
    const arrived = !m.path.length;
    const targetAlpha = place.hidden ? (arrived ? 0 : 1) : place.ghost ? 0.32 : 1;
    m.alpha += (targetAlpha - m.alpha) * Math.min(1, dt * 3);
    const t = state.clock.elapsedTime + m.phase;
    const pose = walking ? 'walk' : place.pose;
    const sitting = !walking && (pose === 'sit' || pose === 'type' || pose === 'lean' || pose === 'eat') && m.spot && m.spot.sit;
    group.current.position.set(m.x, 0, m.z);
    group.current.rotation.y = m.heading;
    group.current.visible = m.alpha > 0.03;
    // body
    const hip = sitting ? 0.52 : 0.88;
    const bob = walking ? Math.abs(Math.sin(t * 9)) * 0.05 : pose === 'chat' ? Math.sin(t * 2.2) * 0.012 : 0;
    body.current.position.y = hip + 0.36 + bob;
    body.current.rotation.x = pose === 'lean' && !place.ghost ? -0.22 : pose === 'type' ? 0.08 : 0;
    // legs
    const swing = walking ? Math.sin(t * 9) * 0.6 : 0;
    legL.current.position.y = legR.current.position.y = hip;
    legL.current.rotation.x = sitting ? -Math.PI / 2 : swing;
    legR.current.rotation.x = sitting ? -Math.PI / 2 : -swing;
    // arms
    let al = 0, ar = 0;
    if (walking) { al = -swing * 0.8; ar = swing * 0.8; }
    else if (pose === 'type' && !place.ghost) { al = -1.1 + Math.sin(t * 16) * 0.12; ar = -1.1 + Math.sin(t * 16 + 1.7) * 0.12; }
    else if (pose === 'present') { ar = -1.9 + Math.sin(t * 1.6) * 0.25; al = -0.2; }
    else if (pose === 'chat') { ar = -0.6 + Math.sin(t * 3) * 0.35; al = -0.15; }
    else if (pose === 'eat') { ar = -1.2 + Math.max(0, Math.sin(t * 1.8)) * 0.7; al = -0.9; }
    else if (pose === 'lean') { al = ar = -0.35; }
    armL.current.rotation.x = al; armR.current.rotation.x = ar;
    armL.current.position.y = armR.current.position.y = hip + 0.62 + bob;
    head.current.position.y = hip + 0.98 + bob;
    m.headY = hip + 1.2;
    head.current.rotation.y = pose === 'chat' ? Math.sin(t * 0.9) * 0.4 : 0;
    // status ring
    const pulse = status === 'waiting' ? 1 + Math.sin(t * 5) * 0.12 : 1;
    ring.current.scale.setScalar((selected ? 1.25 : 1) * pulse);
    for (const mat of mats.current) if (mat) { mat.opacity = m.alpha; mat.transparent = m.alpha < 0.99; mat.depthWrite = m.alpha > 0.99; }
  });

  const reg = (mat) => { if (mat && !mats.current.includes(mat)) mats.current.push(mat); };
  const click = (e) => { e.stopPropagation(); onSelect(person.id); };
  useEffect(() => () => registry.delete(person.id), []);
  return (
    <group ref={group} onClick={click} onPointerOver={(e) => { e.stopPropagation(); document.body.style.cursor = 'pointer'; }} onPointerOut={() => { document.body.style.cursor = ''; }}>
      <mesh ref={ring} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.03, 0]}>
        {status === 'none' ? <ringGeometry args={[0.42, 0.5, 40, 1, 0, Math.PI * 2]} /> : <ringGeometry args={[0.4, 0.52, 40]} />}
        <meshBasicMaterial ref={reg} color={color} transparent opacity={0.9} wireframe={status === 'none'} />
      </mesh>
      <group ref={legL} position={[-0.11, 0.88, 0]}><mesh position={[0, -0.44, 0]} castShadow><capsuleGeometry args={[0.085, 0.7, 4, 8]} /><meshStandardMaterial ref={reg} color="#3A3F46" /></mesh></group>
      <group ref={legR} position={[0.11, 0.88, 0]}><mesh position={[0, -0.44, 0]} castShadow><capsuleGeometry args={[0.085, 0.7, 4, 8]} /><meshStandardMaterial ref={reg} color="#3A3F46" /></mesh></group>
      <mesh ref={body} castShadow><capsuleGeometry args={[0.25, 0.42, 6, 14]} /><meshStandardMaterial ref={reg} color={squad} roughness={0.7} /></mesh>
      <group ref={armL} position={[-0.32, 1.5, 0]}><mesh position={[0, -0.2, 0]} castShadow><capsuleGeometry args={[0.065, 0.32, 4, 8]} /><meshStandardMaterial ref={reg} color={squad} roughness={0.7} /></mesh></group>
      <group ref={armR} position={[0.32, 1.5, 0]}><mesh position={[0, -0.2, 0]} castShadow><capsuleGeometry args={[0.065, 0.32, 4, 8]} /><meshStandardMaterial ref={reg} color={squad} roughness={0.7} /></mesh></group>
      <group ref={head} position={[0, 1.86, 0]}>
        <mesh castShadow><sphereGeometry args={[0.2, 20, 16]} /><meshStandardMaterial ref={reg} color={skin} roughness={0.6} /></mesh>
        <mesh position={[0, 0.06, -0.02]} castShadow><sphereGeometry args={[0.212, 20, 12, 0, Math.PI * 2, 0, Math.PI / 2.1]} /><meshStandardMaterial ref={reg} color={hair} roughness={0.9} /></mesh>
      </group>
    </group>
  );
}
const lerpAngle = (a, b, t) => { let d = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI; if (d < -Math.PI) d += Math.PI * 2; return a + d * t; };

// ---------- labels: one DOM layer, positioned every frame and kept from overlapping ----------
function LabelSync({ registry, labels, priority }) {
  const v = useMemo(() => new THREE.Vector3(), []);
  useFrame(({ camera, size }) => {
    const items = [];
    for (const [id, m] of registry) {
      const el = labels.current.get(id); if (!el) continue;
      v.set(m.x, m.headY || 2, m.z).project(camera);
      items.push({ id, el, ax: ((v.x + 1) / 2) * size.width, ay: ((1 - v.y) / 2) * size.height, w: el.offsetWidth, h: el.offsetHeight, a: m.alpha, rank: priority(id) });
    }
    // important labels first (selected, waiting, blocked), then the ones nearest the viewer
    items.sort((p, q) => p.rank - q.rank || q.ay - p.ay);
    const placed = [];
    const free = (x, y, w, h) => x > -w / 2 && y > -4 && x + w < size.width + w / 2 && !placed.some((o) => x < o.x + o.w + 3 && x + w + 3 > o.x && y < o.y + o.h + 2 && y + h + 2 > o.y);
    for (const it of items) {
      if (it.a < 0.05) { it.el.style.opacity = '0'; continue; }
      const { ax, ay, w, h } = it;
      const spots = [[ax - w / 2, ay - h, 0], [ax + 12, ay - h * 0.55, 0], [ax - w - 12, ay - h * 0.55, 0], [ax - w / 2, ay - h * 2 - 6, h + 6], [ax + 12, ay - h * 1.6 - 4, 0], [ax - w - 12, ay - h * 1.6 - 4, 0], [ax - w / 2, ay + 26, 0]];
      let pick = spots.find(([x, y]) => free(x, y, w, h));
      const forced = it.rank === 0;
      if (!pick && forced) pick = spots[0];
      if (!pick) { it.el.style.opacity = '0'; it.el.style.pointerEvents = 'none'; continue; }
      placed.push({ x: pick[0], y: pick[1], w, h });
      it.el.style.transform = `translate(${Math.round(pick[0])}px, ${Math.round(pick[1])}px)`;
      it.el.style.opacity = String(Math.min(1, it.a * 1.4));
      it.el.style.pointerEvents = '';
      it.el.style.setProperty('--lead', `${pick[2]}px`);
    }
  });
  return null;
}

// ---------- scene ----------
function Fit() {
  const { camera, size } = useThree();
  useEffect(() => {
    camera.zoom = Math.max(6, Math.min(size.width / 57, size.height / 36));
    camera.updateProjectionMatrix();
  }, [size.width, size.height]);
  return null;
}

function Scene({ people, places, seats, night, selected, onSelect, presenting, board, registry, labels }) {
  const screens = useMemo(() => makeScreens(), []);
  const slide = useMemo(() => slideTexture(presenting ? presenting.topic : 'No presentation right now', presenting ? presenting.name : ''), [presenting && presenting.topic, presenting && presenting.name]);
  const boardTex = useMemo(() => boardTexture(board), [board.join(',')]);
  const tick = useRef(0);
  useFrame((_, dt) => { tick.current += dt; if (tick.current > 0.09) { tick.current = 0; screens.code.forEach((c) => c.step()); } });
  const seatOwner = useMemo(() => { const o = {}; for (const [id, s] of Object.entries(seats)) o[s.key] = id; return o; }, [seats]);
  const screenFor = (seat) => {
    const id = seatOwner[seat.key]; const pl = id && places[id];
    if (!pl) return screens.off;
    const atDesk = pl.spot && pl.spot.key === seat.key;
    const kind = atDesk ? pl.screen : pl.status === 'off_duty' || pl.status === 'none' ? 'off' : 'idle';
    return kind === 'code' ? screens.code[(seat.key.length + (seat.pos[0] > 0 ? 1 : 0)) % 3].texture : screens[kind] || screens.off;
  };
  const busyRacks = Object.values(places).some((p) => p.spot && p.spot.key === 'racks');
  return (
    <>
      <color attach="background" args={[night ? '#5C6B78' : '#C3CCD2']} />
      <hemisphereLight args={[night ? '#8DA2C0' : '#FFFFFF', night ? '#2B3138' : '#B7B0A4', night ? 0.55 : 1.15]} />
      <directionalLight position={[-14, 26, 12]} intensity={night ? 0.35 : 1.55} color={night ? '#AFC4E8' : '#FFF6E8'} castShadow shadow-mapSize={[2048, 2048]}
        shadow-camera-left={-30} shadow-camera-right={30} shadow-camera-top={24} shadow-camera-bottom={-24} shadow-bias={-0.0004} />
      {night && PODS.map(([x, z], i) => <pointLight key={i} position={[x, 2.4, z]} intensity={6} distance={7} color="#FFD9A0" />)}
      <Architecture night={night} />
      <ZoneLabels />
      {[...DESKS, ...LAB_SEATS, ...HR_SEATS, CEO_SEAT].map((s) => <React.Fragment key={s.key}><Chair seat={s} /><Monitor seat={s} map={screenFor(s)} /></React.Fragment>)}
      <Racks busy={busyRacks} />
      <PresentationScreen texture={slide} />
      <Whiteboard texture={boardTex} />
      {Object.values(people).map((p) => places[p.id] ? <Person key={p.id} person={p} place={places[p.id]} selected={selected === p.id} onSelect={onSelect} registry={registry} /> : null)}
      <LabelSync registry={registry} labels={labels} priority={(id) => (id === selected ? 0 : places[id] && (places[id].status === 'waiting' || places[id].status === 'blocked' || places[id].pose === 'present') ? 1 : 2)} />
    </>
  );
}

export default function Office3D({ people, meetings, now, night, selected, onSelect, board, lines, presenting }) {
  const roster = useMemo(() => Object.values(people).filter((p) => p.employment !== 'offboarded' && p.active !== false), [people]);
  const seats = useMemo(() => assignSeats(roster), [roster.map((r) => `${r.id}:${r.squad}`).join('|')]);
  const byId = Object.fromEntries(roster.map((r) => [r.id, r]));
  const places = placements({ people: byId, seats, meetings, now });
  const registry = useMemo(() => new Map(), []);
  const labels = useRef(new Map());
  const [reduced] = useState(() => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches);
  return (
    <div className="office3d">
      <Canvas shadows orthographic dpr={[1, 2]} frameloop={reduced ? 'demand' : 'always'}
        camera={{ position: [30, 30, 30], zoom: 16, near: -200, far: 400 }} onPointerMissed={() => onSelect(null)}
        gl={{ antialias: true }}>
        <Fit />
        <Scene people={byId} places={places} seats={seats} night={night} selected={selected} onSelect={onSelect} presenting={presenting} board={board} registry={registry} labels={labels} />
        <OrbitControls makeDefault enableDamping dampingFactor={0.12} target={[0, 0, 0]} minPolarAngle={0.55} maxPolarAngle={1.15}
          minAzimuthAngle={-0.1} maxAzimuthAngle={Math.PI / 2 + 0.1} minZoom={6} maxZoom={90} />
      </Canvas>
      <div className="label-layer">
        {roster.map((p) => {
          const pl = places[p.id]; if (!pl) return null;
          const bubble = lines[p.id] ? { kind: 'speech', text: lines[p.id] } : pl.bubble;
          return (
            <div key={p.id} ref={(el) => { if (el) labels.current.set(p.id, el); else labels.current.delete(p.id); }} className={`figure-label st-${pl.status}${selected === p.id ? ' is-selected' : ''}`} style={{ opacity: 0 }}>
              {bubble && <div className={`bubble b-${bubble.kind}`}>{bubble.text}</div>}
              <button type="button" className="figure-name" onClick={() => onSelect(selected === p.id ? null : p.id)} aria-label={`${p.name}, ${p.title}: ${pl.status.replace('_', ' ')}`}>
                <span className="dot" /><span className="nm">{p.name}<span className="tag">{p.title}</span></span>
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
