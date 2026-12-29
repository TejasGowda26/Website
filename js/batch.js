// batch.js — makes the room cheaper to draw without changing how it looks.
//
// The room is built from about a thousand small pieces (boxes, cylinders …).
// Drawing each piece is a separate instruction to the graphics chip, and on
// phones those instructions, not the pixels, are what make the room slow.
// This file glues every piece that never moves into a few big pieces, one per
// material, so a frame needs a few hundred instructions instead of over a thousand.
//
// How it knows what never moves: it runs every animation in the room for a few
// pretend moments (with each object hovered and not hovered) and watches which
// pieces change. Anything that moved, changed shape or changed colour is left alone.

import * as THREE from 'three';

// A text key describing everything about a material that affects how it looks,
// so two separately-made but identical materials can be shared.
function materialKey(m) {
  const parts = [m.type];
  for (const k of Object.keys(m).sort()) {
    if (k === 'uuid' || k === 'id' || k === 'name' || k === 'version' || k === 'userData' || k.startsWith('_')) continue;
    const v = m[k];
    if (v == null || typeof v === 'function') continue;
    if (typeof v === 'number' || typeof v === 'boolean' || typeof v === 'string') parts.push(k + '=' + v);
    else if (v.isColor) parts.push(k + '=' + v.getHexString());
    else if (v.isTexture) parts.push(k + '=' + v.uuid);
    else if (v.isVector2) parts.push(k + '=' + v.x + ',' + v.y);
  }
  return parts.join('|');
}

// Everything about a material that an animation might change.
function materialLook(m) {
  return [m.color?.getHex(), m.emissive?.getHex(), m.emissiveIntensity, m.opacity, m.visible, m.map?.uuid].join(',');
}

function isVisible(o) { for (let p = o; p; p = p.parent) if (!p.visible) return false; return true; }

// Plain (picture-less) materials differ only in colour, roughness, metalness and shine. Those can be
// written into the shape itself, corner by corner, so pieces with different materials can still be one piece.
const plainKinds = new Map();
function plainKind(m) {
  if (m.map || m.transparent || m.emissiveMap || m.alphaTest || m.userData.surface) return null;
  let kind = null, make;
  if (m.isMeshStandardMaterial && !m.isMeshPhysicalMaterial && m.emissive.getHex() === 0) {
    kind = 'painted|' + m.side;
    make = () => { const x = new THREE.MeshStandardMaterial({ vertexColors: true, side: m.side }); x.userData.perVertex = true; return x; };
  } else if (m.isMeshBasicMaterial && !m.toneMapped) {
    kind = `glowing|${m.side}|${m.fog}`;
    make = () => new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false, side: m.side, fog: m.fog });
  } else if (m.isMeshLambertMaterial && m.emissive.getHex() === 0) {
    kind = 'faraway|' + m.side;
    make = () => new THREE.MeshLambertMaterial({ vertexColors: true, side: m.side });
  }
  if (!kind) return null;
  if (!plainKinds.has(kind)) plainKinds.set(kind, make());
  return plainKinds.get(kind);
}

// Joins several meshes' shapes into one shape. local = false: in room coordinates;
// local = true: in the coordinates of their shared parent (for pieces that move together).
// plain = true: also write each piece's colour and finish into its corners.
function mergeShapes(meshes, names, plain, local = false) {
  let vertexCount = 0, indexCount = 0;
  for (const m of meshes) {
    const g = m.geometry;
    vertexCount += g.attributes.position.count;
    indexCount += g.index ? g.index.count : g.attributes.position.count;
  }
  const arrays = {};
  for (const n of names) arrays[n] = new Float32Array(vertexCount * (n === 'uv' ? 2 : 3));
  const finish = plain && plain.isMeshStandardMaterial;
  const color = plain ? new Float32Array(vertexCount * 3) : null;
  const look = finish ? new Float32Array(vertexCount * 3) : null, sway = finish ? new Float32Array(vertexCount * 2) : null;
  const index = new (vertexCount > 65535 ? Uint32Array : Uint16Array)(indexCount);
  const v = new THREE.Vector3(), nm = new THREE.Matrix3();
  let vo = 0, io = 0;
  for (const m of meshes) {
    const g = m.geometry, count = g.attributes.position.count, mt = m.material;
    const mw = local ? m.matrix : m.matrixWorld; nm.getNormalMatrix(mw);
    const flip = mw.determinant() < 0;                 // a mirrored piece: turn its triangles round
    for (const n of names) {
      const src = g.attributes[n], dst = arrays[n], size = n === 'uv' ? 2 : 3;
      for (let i = 0; i < count; i++) {
        const o = (vo + i) * size;
        if (n === 'uv') { dst[o] = src.getX(i); dst[o + 1] = src.getY(i); continue; }
        v.fromBufferAttribute(src, i);
        if (n === 'position') v.applyMatrix4(mw); else v.applyMatrix3(nm).normalize();
        dst[o] = v.x; dst[o + 1] = v.y; dst[o + 2] = v.z;
      }
    }
    if (plain) for (let i = vo; i < vo + count; i++) {
      color[i * 3] = mt.color.r; color[i * 3 + 1] = mt.color.g; color[i * 3 + 2] = mt.color.b;
      if (finish) { look[i * 3] = mt.roughness; look[i * 3 + 1] = mt.metalness; look[i * 3 + 2] = mt.envMapIntensity; }
    }
    if (finish && g.attributes.sway) {
      const k = m.userData.sway || { k: 1, ph: 0 };
      for (let i = 0; i < count; i++) { sway[(vo + i) * 2] = g.attributes.sway.getX(i) * k.k; sway[(vo + i) * 2 + 1] = g.attributes.sway.getY(i) + k.ph; }
    }
    const tri = g.index ? g.index.count : count;
    for (let i = 0; i < tri; i += 3) {
      const a = g.index ? g.index.getX(i) : i, b = g.index ? g.index.getX(i + 1) : i + 1, c = g.index ? g.index.getX(i + 2) : i + 2;
      index[io++] = vo + a; index[io++] = vo + (flip ? c : b); index[io++] = vo + (flip ? b : c);
    }
    vo += count;
  }
  const out = new THREE.BufferGeometry();
  for (const n of names) out.setAttribute(n, new THREE.BufferAttribute(arrays[n], n === 'uv' ? 2 : 3));
  if (color) out.setAttribute('color', new THREE.BufferAttribute(color, 3));
  if (finish) { out.setAttribute('look', new THREE.BufferAttribute(look, 3)); out.setAttribute('sway', new THREE.BufferAttribute(sway, 2)); }
  out.setIndex(new THREE.BufferAttribute(index, 1));
  out.computeBoundingSphere(); out.computeBoundingBox();
  return out;
}

// scene: the whole scene. room: what props.js returned (its objects, hit boxes and the steering wheel).
export function batchStatic(scene, room) {
  scene.updateMatrixWorld(true);
  const keep = new Set(room.hits);                   // invisible click targets stay as they are

  const candidates = [];
  scene.traverse((o) => {
    if (!o.isMesh || o.isInstancedMesh || o.isSkinnedMesh || keep.has(o) || Array.isArray(o.material)) return;
    if (o.material.transparent || !isVisible(o) || o.morphTargetInfluences || o.customDepthMaterial) return;
    candidates.push(o);
  });

  // ---- watch the animations for a few pretend moments --------------------------------------------
  const before = new Map(), localBefore = new Map(), shapeBefore = new Map(), lookBefore = new Map();
  for (const o of candidates) {
    before.set(o, o.matrixWorld.clone()); localBefore.set(o, o.matrix.clone());
    shapeBefore.set(o, o.geometry.attributes.position.version);
    lookBefore.set(o.material, materialLook(o.material));
  }
  // After every pretend moment, note anything that has moved, changed shape, blinked
  // on or off, or changed colour compared with how it started.
  const movedInRoom = new Set(), movedInParent = new Set(), changedLook = new Set();
  const check = () => {
    scene.updateMatrixWorld(true);
    for (const o of candidates) {
      const reshaped = o.geometry.attributes.position.version !== shapeBefore.get(o);
      if (reshaped || !o.visible || !o.matrix.equals(localBefore.get(o))) movedInParent.add(o);
      if (reshaped || !isVisible(o) || !o.matrixWorld.equals(before.get(o))) movedInRoom.add(o);
    }
    for (const [m, look] of lookBefore) if (materialLook(m) !== look) changedLook.add(m);
  };
  const items = Object.values(room.items);
  for (const t of [0.37, 1.91, 3.33, 4.6, 7.07]) {
    if (room.wheel) room.wheel.rotation.z = t;       // main.js turns the steering wheel, so pretend that too
    room.tick(t, 0.05); check();
    for (const h of [0, 1, 0.5, 0.3, 0.97]) { for (const it of items) it.tick?.(t, 0.05, h); check(); }
  }
  for (const it of items) it.tick?.(9.5, 3, 0);      // put every object back at rest (a long step lets timers run out)
  room.tick(9.5, 0.05);
  if (room.wheel) room.wheel.rotation.z = 0;
  scene.updateMatrixWorld(true);

  const still = candidates.filter((o) => !movedInRoom.has(o));

  // ---- sort the pieces into groups that can be drawn as one -------------------------------------
  // Pieces that never move are grouped across the whole room. Pieces that move together with their
  // parent (the spokes of a spinning wheel) are grouped inside that parent.
  const shared = new Map(), groups = new Map();
  const stillSet = new Set(still);
  for (const o of candidates) {
    const inRoom = stillSet.has(o);
    if (!inRoom && (!o.parent || o.parent === scene || movedInParent.has(o))) continue;
    if (!o.geometry.attributes.normal) continue;
    let m = o.material, plain = null;
    if (!changedLook.has(m)) {
      plain = plainKind(m);
      if (!plain) { const k = materialKey(m) + (m.userData.surface || ''); if (!shared.has(k)) shared.set(k, m); m = shared.get(k); }
    }
    const names = plain ? ['position', 'normal'] : ['position', 'normal', 'uv'].filter((n) => o.geometry.attributes[n]);
    const parent = inRoom ? scene : o.parent;
    const key = `${parent.uuid}|${(plain || m).uuid}|${o.renderOrder}|${names.join(',')}`;
    if (!groups.has(key)) groups.set(key, { parent, material: plain || m, plain, names, order: o.renderOrder, meshes: [] });
    groups.get(key).meshes.push(o);
  }

  let removed = 0, added = 0;
  for (const grp of groups.values()) {
    if (grp.meshes.length < 2 && !grp.plain) continue;
    const local = grp.parent !== scene;
    if (!local) grp.meshes.sort((a, b) => b.matrixWorld.elements[14] - a.matrixWorld.elements[14]);      // nearest to the camera first
    if (local) for (const o of grp.meshes) o.updateMatrix();
    const merged = new THREE.Mesh(mergeShapes(grp.meshes, grp.names, grp.plain, local), grp.material);
    merged.renderOrder = grp.order; merged.name = 'batched';
    for (const o of grp.meshes) { o.parent.remove(o); o.geometry.dispose(); removed++; }
    if (!local) merged.matrixAutoUpdate = false;
    grp.parent.add(merged); added++;
  }
  scene.updateMatrixWorld(true);
  return { before: candidates.length, removed, added };
}
