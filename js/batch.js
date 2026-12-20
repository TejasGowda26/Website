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

// Joins several meshes' shapes into one shape. local = false: in room coordinates;
// local = true: in the coordinates of their shared parent (for pieces that move together).
function mergeShapes(meshes, names, local = false) {
  let vertexCount = 0, indexCount = 0;
  for (const m of meshes) {
    const g = m.geometry;
    vertexCount += g.attributes.position.count;
    indexCount += g.index ? g.index.count : g.attributes.position.count;
  }
  const arrays = {};
  for (const n of names) arrays[n] = new Float32Array(vertexCount * meshes[0].geometry.attributes[n].itemSize);
  const index = new (vertexCount > 65535 ? Uint32Array : Uint16Array)(indexCount);
  const v = new THREE.Vector3(), nm = new THREE.Matrix3();
  let vo = 0, io = 0;
  for (const m of meshes) {
    const g = m.geometry, pos = g.attributes.position, count = pos.count;
    const mw = local ? m.matrix : m.matrixWorld; nm.getNormalMatrix(mw);
    const flip = mw.determinant() < 0;                 // a mirrored piece: turn its triangles round
    for (const n of names) {
      const src = g.attributes[n], dst = arrays[n], size = src.itemSize;
      for (let i = 0; i < count; i++) {
        const o = (vo + i) * size;
        if (n === 'position') { v.fromBufferAttribute(src, i).applyMatrix4(mw); dst[o] = v.x; dst[o + 1] = v.y; dst[o + 2] = v.z; }
        else if (n === 'normal') { v.fromBufferAttribute(src, i).applyMatrix3(nm).normalize(); dst[o] = v.x; dst[o + 1] = v.y; dst[o + 2] = v.z; }
        else for (let c = 0; c < size; c++) dst[o + c] = src.getComponent(i, c);
      }
    }
    const tri = g.index ? g.index.count : count;
    for (let i = 0; i < tri; i += 3) {
      const a = g.index ? g.index.getX(i) : i, b = g.index ? g.index.getX(i + 1) : i + 1, c = g.index ? g.index.getX(i + 2) : i + 2;
      index[io++] = vo + a; index[io++] = vo + (flip ? c : b); index[io++] = vo + (flip ? b : c);
    }
    vo += count;
  }
  const out = new THREE.BufferGeometry();
  for (const n of names) out.setAttribute(n, new THREE.BufferAttribute(arrays[n], meshes[0].geometry.attributes[n].itemSize));
  out.setIndex(new THREE.BufferAttribute(index, 1));
  out.computeBoundingSphere(); out.computeBoundingBox();
  return out;
}

// scene: the whole scene. room: what props.js returned (its objects, hit boxes and the steering wheel).
export function batchStatic(scene, room) {
  scene.updateMatrixWorld(true);
  const keep = new Set(room.hits);                   // invisible click targets stay as they are
  room.wheel?.traverse((o) => keep.add(o));          // the steering wheel is turned by main.js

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
    room.tick(t, 0.05); check();
    for (const h of [0, 1, 0.5, 0.3, 0.97]) { for (const it of items) it.tick?.(t, 0.05, h); check(); }
  }
  for (const it of items) it.tick?.(9.5, 3, 0);      // put every object back at rest (a long step lets timers run out)
  room.tick(9.5, 0.05);
  scene.updateMatrixWorld(true);

  const still = candidates.filter((o) => !movedInRoom.has(o));

  // ---- share identical materials, then group the still pieces by material -----------------------
  const shared = new Map();
  const groups = new Map();
  for (const o of still) {
    let m = o.material;
    if (!changedLook.has(m)) {
      const k = materialKey(m);
      if (!shared.has(k)) shared.set(k, m);
      m = shared.get(k);
    }
    const g = o.geometry;
    const names = ['position', 'normal', 'uv'].filter((n) => g.attributes[n]);
    if (!names.includes('normal')) continue;          // odd shapes without lighting info stay separate
    const key = m.uuid + '|' + o.castShadow + '|' + o.receiveShadow + '|' + o.renderOrder + '|' + names.join(',');
    if (!groups.has(key)) groups.set(key, { material: m, names, cast: o.castShadow, receive: o.receiveShadow, order: o.renderOrder, meshes: [] });
    groups.get(key).meshes.push(o);
  }

  let removed = 0, added = 0;
  for (const grp of groups.values()) {
    if (grp.meshes.length < 2) continue;
    const merged = new THREE.Mesh(mergeShapes(grp.meshes, grp.names), grp.material);
    merged.castShadow = grp.cast; merged.receiveShadow = grp.receive; merged.renderOrder = grp.order;
    merged.matrixAutoUpdate = false; merged.name = 'batched';
    for (const o of grp.meshes) { o.parent.remove(o); removed++; }
    scene.add(merged); added++;
  }

  // ---- second pass: pieces that move, but only together with their parent (the spokes of a
  //      spinning wheel, the leaves of a swaying plant), are glued together inside that parent --------
  const stillSet = new Set(still);
  const local = new Map();
  for (const o of candidates) {
    if (stillSet.has(o) || !o.parent || o.parent === scene || movedInParent.has(o)) continue;
    const names = ['position', 'normal', 'uv'].filter((n) => o.geometry.attributes[n]);
    if (!names.includes('normal')) continue;
    let m = o.material;
    if (!changedLook.has(m)) { const k = materialKey(m); if (!shared.has(k)) shared.set(k, m); m = shared.get(k); }
    const key = o.parent.uuid + '|' + m.uuid + '|' + o.castShadow + '|' + o.receiveShadow + '|' + o.renderOrder + '|' + names.join(',');
    if (!local.has(key)) local.set(key, { parent: o.parent, material: m, names, cast: o.castShadow, receive: o.receiveShadow, order: o.renderOrder, meshes: [] });
    local.get(key).meshes.push(o);
  }
  for (const grp of local.values()) {
    if (grp.meshes.length < 2) continue;
    for (const o of grp.meshes) o.updateMatrix();
    const merged = new THREE.Mesh(mergeShapes(grp.meshes, grp.names, true), grp.material);
    merged.castShadow = grp.cast; merged.receiveShadow = grp.receive; merged.renderOrder = grp.order; merged.name = 'batched';
    for (const o of grp.meshes) { grp.parent.remove(o); removed++; }
    grp.parent.add(merged); added++;
  }

  scene.updateMatrixWorld(true);
  return { before: candidates.length, removed, added };
}
