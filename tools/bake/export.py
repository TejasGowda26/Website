# export.py — opens the site's own room code in a hidden browser and writes every triangle to room.bin.
# Needs: pip install playwright, Google Chrome, and the site running at http://localhost:8765
import base64
from playwright.sync_api import sync_playwright
JS = """async () => {
  const THREE = await import('three');
  const { buildRoom } = await import('/js/room.js');
  const { SETTINGS } = await import('/js/quality.js');
  const c = document.createElement('canvas'); c.width = 1024; c.height = 320;
  const scene = new THREE.Scene(); const room = buildRoom(scene, { demoCanvas: c, q: SETTINGS.high });
  scene.updateMatrixWorld(true);
  const avg = new Map(), out = [], v = [0, 1, 2].map(() => new THREE.Vector3()), m4 = new THREE.Matrix4(), tint = new THREE.Color();
  const mean = (t) => { if (!t) return [1, 1, 1]; if (avg.has(t)) return avg.get(t);
    const k = document.createElement('canvas'); k.width = k.height = 32; const g = k.getContext('2d'); g.drawImage(t.image, 0, 0, 32, 32);
    const d = g.getImageData(0, 0, 32, 32).data, s = [0, 0, 0]; for (let i = 0; i < d.length; i += 4) for (let j = 0; j < 3; j++) s[j] += new THREE.Color().setRGB(d[i + j] / 255, 0, 0, THREE.SRGBColorSpace).r;
    const r = s.map((x) => x / 1024); avg.set(t, r); return r; };
  scene.traverse((o) => {
    if (!o.isMesh || room.hits.includes(o)) return;
    for (let p = o; p; p = p.parent) if (!p.visible) return;
    const m = o.material; if (m.transparent || m.isMeshLambertMaterial || (m.isMeshBasicMaterial && m.fog === false)) return;
    const g = o.geometry, pos = g.attributes.position, n = g.index ? g.index.count : pos.count, k = mean(m.map), screen = m.isMeshBasicMaterial && m.map;
    for (let inst = 0; inst < (o.isInstancedMesh ? o.count : 1); inst++) {
      m4.copy(o.matrixWorld); if (o.isInstancedMesh) { const a = new THREE.Matrix4(); o.getMatrixAt(inst, a); m4.multiply(a); }
      tint.copy(m.color); if (o.isInstancedMesh && o.instanceColor) { const t = new THREE.Color(); o.getColorAt(inst, t); if (!m.isMeshBasicMaterial) tint.multiply(t); }
      const alb = m.isMeshBasicMaterial ? [0, 0, 0] : [tint.r * k[0], tint.g * k[1], tint.b * k[2]];
      const emi = m.isMeshBasicMaterial && !screen ? [tint.r * 4, tint.g * 4, tint.b * 4] : [0, 0, 0];
      for (let i = 0; i < n; i += 3) {
        for (let j = 0; j < 3; j++) { v[j].fromBufferAttribute(pos, g.index ? g.index.getX(i + j) : i + j).applyMatrix4(m4); out.push(v[j].x, v[j].y, v[j].z); }
        out.push(...alb, ...emi, m.side === THREE.DoubleSide || g.type === 'PlaneGeometry' || g.type === 'CircleGeometry' ? 1 : 0);
      }
    }
  });
  const b = new Uint8Array(new Float32Array(out).buffer); let s = ''; for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode(...b.subarray(i, i + 32768));
  return btoa(s);
}"""
with sync_playwright() as p:
    b = p.chromium.launch(channel='chrome', args=['--no-sandbox'])
    pg = b.new_page(); pg.set_default_timeout(240000)
    pg.on('pageerror', lambda e: print('page error:', e))
    pg.route('**/js/main.js', lambda r: r.fulfill(body='', content_type='text/javascript'))   # only the room is needed, not the whole site
    pg.goto('http://localhost:8765/index.html')
    data = base64.b64decode(pg.evaluate(JS)); open('room.bin', 'wb').write(data); print(len(data) // 64, 'triangles')
    b.close()
