// room.js — puts the room together from its three parts and hands the result
// to main.js:
//   outside.js    the 3D city seen through the window
//   furniture.js  walls, window, curtains, desk, chair, lamps, plants, lights
//   props.js      the clickable project objects
//   details.js    small non-clickable touches (fairy lights, candle, pen cup …)

import * as THREE from 'three';
import { LAYOUT, setGlowLimit } from './kit.js';
import { buildOutside } from './outside.js';
import { buildFurniture } from './furniture.js';
import { buildProps } from './props.js';
import { buildDetails } from './details.js';
import { batchStatic } from './batch.js';
import { lightRoom } from './light.js';

// q: quality settings from quality.js. light: the prepared lighting from light.js (left out only by tools/bake).
export function buildRoom(scene, { demoCanvas, photoUrl, q, light }) {
  setGlowLimit(q.bloom ? Infinity : 1.3);
  const outside = buildOutside(scene, q);
  const furniture = buildFurniture(scene, q);
  const room = buildProps(scene, { demoCanvas, photoUrl });
  const details = buildDetails(scene);
  room.LAYOUT = LAYOUT;
  room.refreshers.push(...furniture.refreshers);

  // A light violet haze so far-away buildings fade into the evening sky. It is far
  // too thin to be noticeable inside the room.
  const { haze } = outside.setEvening();
  scene.fog = new THREE.FogExp2(haze, 0.011);
  scene.background = scene.fog.color;

  // Small background animations: curtains, leaves, dust, the clock, the train.
  room.tick = (t, dt) => { if (light) light.time.value = t; outside.tick(t, dt); for (const f of furniture.ticks) f(t, dt); for (const f of details.ticks) f(t, dt); };

  // Glue every piece that never moves into a few big pieces, so it draws much faster (see batch.js).
  if (!light) return room;
  room.batchReport = batchStatic(scene, room);
  lightRoom(scene, light);

  // Draw near things first and far things last. Whatever ends up hidden behind something is then
  // skipped by the graphics chip instead of being painted and covered up again.
  const order = { desk: 1, panel: 2, right: 3, left: 3, back: 4, floor: 5 };
  scene.traverse((o) => {
    if (!o.isMesh || o.material.transparent) return;
    const m = o.material, far = m.isMeshLambertMaterial || (m.isMeshBasicMaterial && m.fog === false);
    o.renderOrder = far ? 9 : m.userData.surface ? order[m.userData.surface] + (m.roughness === 1 ? -0.5 : 0) : 0;
  });
  return room;
}
