# pack.py — cleans up the raw light pictures from bake.c and packs them into three small .webp files in assets/.
# Needs: pip install numpy opencv-python pillow
import numpy as np, cv2
from PIL import Image
MAX, ENV_MAX = 12.0, 24.0
def load(name, w, h): return np.fromfile(name + '.f32', np.float32).reshape(h, w, -1)
def smooth(a, k):                                   # remove speckle but keep shadow edges
    r = np.sqrt(np.maximum(a, 0)).astype(np.float32)
    r = cv2.medianBlur(r, 3)
    for _ in range(k): r = cv2.bilateralFilter(r, 7, 0.10, 2.0)
    return r
enc = lambda r, m: np.clip(r / np.sqrt(m) * 255 + 0.5, 0, 255).astype(np.uint8)
atlas = np.zeros((896, 1024, 3), np.float32)
for name, x, y, w, h in [('floor', 0, 0, 512, 480), ('back', 512, 0, 512, 336), ('left', 512, 336, 256, 180), ('right', 768, 336, 256, 180), ('panel', 0, 520, 384, 376), ('desk', 384, 520, 384, 130)]:
    a = load(name, w, h); print(name, 'mean', a.mean((0, 1)).round(2), '99%', np.percentile(a, 99).round(1)); atlas[y:y+h, x:x+w] = smooth(a, 2)
Image.fromarray(enc(atlas, MAX)).save('../../assets/light-surfaces.webp', quality=90, method=6)
X, Y, Z = 60, 23, 28
vol = np.fromfile('volume.f32', np.float32).reshape(Z, Y, X, 19); bad = vol[..., 18] > 0.2; lit = vol[..., :18].copy()
print('grid mean', lit[~bad].mean().round(2), 'inside solid things', bad.mean().round(3))
ok = (~bad).astype(np.float32)                      # points buried inside solid things borrow from their neighbours
for _ in range(6):
    if ok.min() > 0: break
    s, w = np.zeros_like(lit), np.zeros_like(ok)
    for ax in range(3):
        for d in (-1, 1):
            s += np.roll(lit * ok[..., None], d, ax); w += np.roll(ok, d, ax)
    fill = (ok == 0) & (w > 0); lit[fill] = s[fill] / w[fill][:, None]; ok[fill] = 1
sheet = np.zeros((Y * 6, X * Z, 3), np.float32)
for side in range(6):
    for z in range(Z): sheet[side*Y:(side+1)*Y, z*X:(z+1)*X] = np.sqrt(np.maximum(lit[z, :, :, side*3:side*3+3], 0))
Image.fromarray(enc(sheet, MAX)).save('../../assets/light-volume.webp', quality=96, method=6)
env = load('env', 512, 256); Image.fromarray(enc(cv2.GaussianBlur(np.sqrt(np.maximum(env, 0)), (3, 3), 0), ENV_MAX)).save('../../assets/light-around.webp', quality=88, method=6)
