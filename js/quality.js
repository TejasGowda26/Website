// quality.js — decides how much visual effort this device can handle, before
// the room is built. There are three levels:
//
//   high    dedicated graphics cards: everything on (ambient occlusion, glow,
//           live shadows, live reflections, all five soft "area" lights)
//   medium  most laptops: glow on, no ambient occlusion, shadows only redrawn
//           while something moves, painted reflections, two area lights
//   low     phones, tablets and older/integrated graphics: no post effects,
//           shadows from the main light only, no area lights, lower resolution
//
// main.js also watches the frame rate while the site runs, and lowers the
// resolution (and then the level) by itself if the device can't keep up.
// Add ?quality=low, ?quality=medium or ?quality=high to the address to force a level.

export const LEVELS = ['low', 'medium', 'high'];

// Settings for each level. Every number here is used somewhere in main.js or furniture.js.
export const SETTINGS = {
  high: {
    maxPixelRatio: 2, ao: true, bloom: true,
    shadowSize: 2048, softShadows: true, liveShadows: true, windowShadow: true,
    areaLights: 'all', shelfLights: 4, liveReflections: true, skySize: 2048, dust: 150,
  },
  medium: {
    maxPixelRatio: 1.5, ao: false, bloom: true,
    shadowSize: 1024, softShadows: true, liveShadows: false, windowShadow: true,
    areaLights: 'main', shelfLights: 4, liveReflections: false, skySize: 2048, dust: 120,
  },
  low: {
    maxPixelRatio: 1.5, ao: false, bloom: false,
    shadowSize: 1024, softShadows: false, liveShadows: false, windowShadow: false,
    areaLights: 'none', shelfLights: 2, liveReflections: false, skySize: 1024, dust: 70,
  },
};

// What the browser says about the graphics chip, e.g. "ANGLE (NVIDIA, NVIDIA GeForce RTX 4060 ...)".
function gpuName() {
  try {
    const gl = document.createElement('canvas').getContext('webgl');
    if (!gl) return '';
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const name = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    gl.getExtension('WEBGL_lose_context')?.loseContext();       // give the test context back straight away
    return String(name || '');
  } catch (err) { return ''; }
}

export function pickLevel(params) {
  const forced = params.get('quality');
  if (LEVELS.includes(forced)) return { level: forced, forced: true, gpu: '' };

  const gpu = gpuName();
  const ua = navigator.userAgent;
  const phoneOrTablet = /Android|iPhone|iPad|iPod|Mobile/i.test(ua) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(ua));
  const fewCores = (navigator.hardwareConcurrency || 4) <= 4;
  const littleMemory = (navigator.deviceMemory || 8) <= 4;
  const softwareGpu = /SwiftShader|llvmpipe|softpipe|Basic Render|Microsoft Basic/i.test(gpu);
  const weakGpu = /Mali|Adreno|PowerVR|Intel\(R\) HD|Intel HD|HD Graphics|UHD Graphics|GMA|Vivante|VideoCore/i.test(gpu);
  const strongGpu = /NVIDIA|GeForce|RTX|GTX|Quadro|Radeon RX|Radeon Pro|Apple M\d/i.test(gpu);

  let level = 'medium';
  if (phoneOrTablet || softwareGpu || weakGpu || (fewCores && littleMemory)) level = 'low';
  else if (strongGpu && !fewCores) level = 'high';
  return { level, forced: false, gpu };
}
