// light.js — puts the room's lighting onto everything in it.
//
// The lamps, the window and the city never move, so the light in the room never
// changes. Instead of every phone and laptop working it out again 60 times a
// second, it was worked out once, in advance, with ray tracing: soft shadows,
// light bouncing off the floor and walls, dark corners. (The program that did it
// is in tools/bake.) The answers are three small pictures in assets/:
//
//   light-surfaces.webp   the light on the big flat surfaces, in fine detail:
//                         floor, three walls, wood panel and desk top
//   light-volume.webp     a 3D grid of points filling the room; each knows how much
//                         light arrives from its six sides. Every other object uses this.
//   light-around.webp     a 360° picture from the middle of the room, for reflections
//
// This file loads them and teaches the materials to use them.

import * as THREE from 'three';

const MAX = 12;                          // the brightest value the pictures can hold (must match tools/bake/pack.py)
const GRID = [60, 23, 28];               // points in the 3D grid: across, up, deep
const LOW = [-5, 0, 0], SIZE = [10.7, 4.1, 5.0];      // the box the grid fills, in metres

// Where each surface sits inside light-surfaces.webp (x, y, width, height in pixels of 1024 × 896), and
// which way it lies: how to turn a point in the room into a point on the picture.
const SURFACES = {
  floor: { rect: [0, 0, 512, 480], uv: 'vec2((p.x + 5.0) / 10.7, p.z / 10.0)', facing: 'n.y' },
  back: { rect: [512, 0, 512, 336], uv: 'vec2((p.x + 5.0) / 10.7, p.y / 7.0)', facing: 'n.z' },
  left: { rect: [512, 336, 256, 180], uv: 'vec2(p.z / 10.0, p.y / 7.0)', facing: 'n.x' },
  right: { rect: [768, 336, 256, 180], uv: 'vec2(p.z / 10.0, p.y / 7.0)', facing: '-n.x' },
  panel: { rect: [0, 520, 384, 376], uv: 'vec2((p.x + 0.65) / 3.9, p.y / 3.8)', facing: 'n.z' },
  desk: { rect: [384, 520, 384, 130], uv: 'vec2((p.x + 0.1) / 2.8, (p.z - 0.245) / 0.95)', facing: 'n.y' },
};

async function pixels(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  const blob = await res.blob();
  const img = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' }).catch(() => createImageBitmap(blob));
  const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
  const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0); img.close();
  return g.getImageData(0, 0, c.width, c.height);
}

export async function loadLight() {
  const base = new URL('../assets/', import.meta.url);
  const [surfaces, volume, around] = await Promise.all(['light-surfaces.webp', 'light-volume.webp', 'light-around.webp'].map((f) => pixels(new URL(f, base))));

  const flat = new THREE.DataTexture(new Uint8Array(surfaces.data.buffer), surfaces.width, surfaces.height);
  flat.minFilter = flat.magFilter = THREE.LinearFilter; flat.needsUpdate = true;

  // The grid is stored as tiles: one column per depth step, one row per side. Stack them into a 3D texture.
  const [X, Y, Z] = GRID, data = new Uint8Array(X * Y * Z * 6 * 4), src = new Uint32Array(volume.data.buffer), dst = new Uint32Array(data.buffer);
  for (let side = 0; side < 6; side++) for (let z = 0; z < Z; z++) for (let y = 0; y < Y; y++) {
    const from = (side * Y + y) * volume.width + z * X;
    dst.set(src.subarray(from, from + X), ((side * Z + z) * Y + y) * X);
  }
  const grid = new THREE.Data3DTexture(data, X, Y, Z * 6);
  grid.minFilter = grid.magFilter = THREE.LinearFilter; grid.unpackAlignment = 1; grid.needsUpdate = true;

  // The 360° picture, unpacked to real brightness so lamps give proper highlights.
  const n = around.width * around.height, hdr = new Uint16Array(n * 4), half = new Uint16Array(256);
  for (let i = 0; i < 256; i++) half[i] = THREE.DataUtils.toHalfFloat((i / 255) ** 2 * 24);
  const one = THREE.DataUtils.toHalfFloat(1);
  for (let y = 0; y < around.height; y++) for (let x = 0; x < around.width; x++) {
    const a = (y * around.width + x) * 4, b = ((around.height - 1 - y) * around.width + x) * 4;
    hdr[b] = half[around.data[a]]; hdr[b + 1] = half[around.data[a + 1]]; hdr[b + 2] = half[around.data[a + 2]]; hdr[b + 3] = one;
  }
  const sphere = new THREE.DataTexture(hdr, around.width, around.height, THREE.RGBAFormat, THREE.HalfFloatType);
  sphere.mapping = THREE.EquirectangularReflectionMapping; sphere.minFilter = sphere.magFilter = THREE.LinearFilter; sphere.needsUpdate = true;
  return { flat, grid, sphere, time: { value: 0 } };
}

// ---- the shader pieces ---------------------------------------------------------------------------
const VERTEX_DECL = `
varying vec3 vRoomPos;
#ifdef PER_VERTEX_LOOK
  attribute vec3 look; varying vec3 vLook;        // roughness, metalness, reflection strength
  attribute vec2 sway; uniform float swayTime;    // leaves and curtains: how far this point moves, and when
#endif
`;
const VERTEX_MAIN = `
#ifdef PER_VERTEX_LOOK
  transformed += objectNormal * sway.x * sin(swayTime * 0.9 + sway.y);
#endif
{ vec4 rp = vec4(transformed, 1.0);
  #ifdef USE_INSTANCING
    rp = instanceMatrix * rp;
  #endif
  vRoomPos = (modelMatrix * rp).xyz; }
#ifdef PER_VERTEX_LOOK
  vLook = look;
#endif
#include <project_vertex>`;

const FRAGMENT_DECL = `
varying vec3 vRoomPos;
#ifdef PER_VERTEX_LOOK
  varying vec3 vLook;
#endif
uniform sampler3D lightGrid;
uniform sampler2D lightFlat;
uniform float shine;
vec3 gridSide(vec3 q, float side) {
  vec3 c = texture(lightGrid, vec3(q.xy, (clamp(q.z * ${GRID[2]}.0, 0.5, ${GRID[2]}.0 - 0.5) + side * ${GRID[2]}.0) / ${GRID[2] * 6}.0)).rgb;
  return c * c;
}
// Light arriving at room point p on a surface facing n, from the 3D grid.
vec3 lightInRoom(vec3 p, vec3 n) {
  vec3 q = clamp((p + n * 0.07 - vec3(${LOW.map((x) => x.toFixed(1))})) / vec3(${SIZE.map((x) => x.toFixed(1))}), 0.0, 1.0), w = n * n;
  return ${MAX}.0 * (w.x * gridSide(q, n.x > 0.0 ? 0.0 : 1.0) + w.y * gridSide(q, n.y > 0.0 ? 2.0 : 3.0) + w.z * gridSide(q, n.z > 0.0 ? 4.0 : 5.0));
}
#ifdef SURFACE
vec3 lightOnSurface(vec3 p, vec3 n) {
  vec4 r = SURFACE_RECT;
  vec2 px = r.xy + clamp(SURFACE_UV * r.zw, vec2(0.5), r.zw - 0.5);
  vec3 c = texture2D(lightFlat, px / vec2(1024.0, 896.0)).rgb;
  c = ${MAX}.0 * c * c;
  #ifdef PANEL
    return c * (p.z < 0.06 ? 0.3 : 1.0) * (SURFACE_FACING > 0.7 ? 1.0 : 0.45);     // the gaps between the slats are darker
  #else
    return SURFACE_FACING > 0.7 ? c : lightInRoom(p, n);
  #endif
}
#endif
`;

// Reflections: bend the reflected direction so that it lines up with where the walls really are,
// which makes the window and lamps sit in the right place in the shiny floor.
const FRAGMENT_LIGHT = `
vec3 roomN = inverseTransformDirection(normal, viewMatrix);
#ifdef SURFACE
  vec3 baked = lightOnSurface(vRoomPos, roomN);
#else
  vec3 baked = lightInRoom(vRoomPos, roomN);
  #ifdef DOUBLE_SIDED
    baked = mix(baked, lightInRoom(vRoomPos, -roomN), 0.35);      // thin leaves and curtains let light through
  #endif
#endif
irradiance = baked;
iblIrradiance = vec3(0.0);
{
  vec3 rv = reflect(-geometryViewDir, geometryNormal);
  rv = normalize(mix(rv, geometryNormal, material.roughness * material.roughness));
  rv = inverseTransformDirection(rv, viewMatrix);
  vec3 lo = (vec3(-5.0, 0.0, -0.2) - vRoomPos) / rv, hi = (vec3(5.7, 4.6, 9.0) - vRoomPos) / rv, far = max(lo, hi);
  float d = max(0.05, min(far.x, min(far.y, far.z)));
  vec3 dir = vRoomPos + rv * d - vec3(0.9, 1.45, 2.6);
  float seen = clamp(dot(baked, vec3(0.3, 0.6, 0.1)) * 0.6 + 0.3, 0.0, 1.0);     // dark corners don't reflect bright lamps
  float strength = shine;
  #ifdef PER_VERTEX_LOOK
    strength *= vLook.z;
  #endif
  radiance = textureCubeUV(envMap, normalize(dir), material.roughness).rgb * strength * seen * 2.2;
}
`;

// Teaches one material to use the light pictures.
function useLight(m, light) {
  if (m.userData.lit) return;
  m.userData.lit = true;
  const surface = m.userData.surface, info = SURFACES[surface], perVertex = !!m.userData.perVertex;
  m.onBeforeCompile = (sh) => {
    sh.uniforms.lightGrid = { value: light.grid }; sh.uniforms.lightFlat = { value: light.flat };
    sh.uniforms.swayTime = light.time; sh.uniforms.shine = { value: m.envMapIntensity };
    let defs = perVertex ? '#define PER_VERTEX_LOOK\n' : '';
    if (info) defs += `#define SURFACE\n#define SURFACE_RECT vec4(${info.rect.map((x) => x.toFixed(1))})\n#define SURFACE_UV ${info.uv}\n#define SURFACE_FACING (${info.facing})\n${surface === 'panel' ? '#define PANEL\n' : ''}`;
    sh.vertexShader = defs + sh.vertexShader.replace('#include <common>', '#include <common>' + VERTEX_DECL).replace('#include <project_vertex>', VERTEX_MAIN);
    let f = defs + sh.fragmentShader;
    f = f.replace('#include <lights_physical_pars_fragment>', '#include <lights_physical_pars_fragment>' + FRAGMENT_DECL);
    f = f.replace('#include <lights_fragment_maps>', FRAGMENT_LIGHT);
    if (perVertex) f = f.replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vLook.x;').replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vLook.y;');
    if (surface === 'floor') f = f.replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\n  roughnessFactor = clamp(roughnessFactor + 0.16 - dot(diffuseColor.rgb, vec3(1.1)), 0.14, 1.0);');   // worn boards are shinier than the gaps
    sh.fragmentShader = f;
  };
  m.customProgramCacheKey = () => `lit|${surface || ''}|${perVertex}`;
  m.dithering = true;                    // hides faint steps in smooth, dim gradients
  m.needsUpdate = true;
}

// Every ordinary material inside the room gets the prepared light. (Glass and glowing things don't need it.)
export function lightRoom(scene, light) {
  scene.traverse((o) => {
    if (!o.isMesh || Array.isArray(o.material)) return;
    if (o.material.isMeshStandardMaterial && !o.material.isMeshPhysicalMaterial) useLight(o.material, light);
  });
}
