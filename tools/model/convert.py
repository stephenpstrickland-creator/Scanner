# Converts the owner's Tacoma USDZ (unpacked: Tacoma_2007.usda + textures/) into the compact .scannermodel file
# the page loads (web/truck3d.js). The model itself is NOT in this repo (its source license isn't confirmed for
# redistribution); the file is made here and added on the phone (Edit Vehicle > Add 3D model).
#   pip install usd-core fast-simplification numpy pillow
#   unzip Tacoma.usdz -d x && python3 -I tools/model/convert.py x tacoma.scannermodel
# Format: 'SCNM', u32 header length, JSON header (parts, materials, texture sizes), then JPEG textures and per-part
# int16 positions, int8 normals (stride 4), uint16 UVs (textured parts), uint32 indices; every block 4-byte aligned.
import json, struct, sys, io, os
import numpy as np
from pxr import Usd, UsdGeom, UsdShade
import fast_simplification
from PIL import Image

src, out = sys.argv[1], sys.argv[2]
scale = float(sys.argv[3]) if len(sys.argv) > 3 else 1.0
st = Usd.Stage.Open(os.path.join(src, 'Tacoma_2007.usda'))
mesh = UsdGeom.Mesh(st.GetPrimAtPath('/Tacoma_2007/Original_STL_Unchanged'))
P = np.array(mesh.GetPointsAttr().Get(), dtype=np.float64)
F = np.array(mesh.GetFaceVertexIndicesAttr().Get(), dtype=np.int64).reshape(-1, 3)
stpv = UsdGeom.PrimvarsAPI(mesh).GetPrimvar('st')
UV = np.array(stpv.Get(), dtype=np.float64)
UVI = np.array(stpv.GetIndices(), dtype=np.int64).reshape(-1, 3)

# triangles to keep per material (bigger = finer); small parts stay whole
# Wheels and tyres keep every triangle: reducing them let the tyre mesh creep over the wheel faces.
BUDGET = {'Silver_Body_Paint': 373781, 'Tire_Rubber': 300374, 'Silver_Alloy': 155270, 'Grille_Black': 30000,
          'Chrome': 22000, 'Dark_Wheel_Recess': 77913, 'Black_Plastic_and_Window_Seals': 39644, 'Bed_Liner': 14000,
          'Underbody': 8000}
# In the supplied model the whole wheel face (spokes, centre cap, lug nuts) is in the subset named
# Dark_Wheel_Recess with a near-black finish, and only the rim lip is Silver_Alloy. The real 2007
# PreRunner wheel is a silver alloy, so that subset is drawn with the Silver_Alloy finish. Geometry unchanged.
FINISH_FROM = {'Dark_Wheel_Recess': 'Silver_Alloy'}

def mat_params(name):
    m = UsdShade.Material(st.GetPrimAtPath('/Tacoma_2007/Materials/' + name))
    sh = UsdShade.Shader(st.GetPrimAtPath('/Tacoma_2007/Materials/' + name + '/PreviewSurface'))
    def val(k, d):
        i = sh.GetInput(k)
        if not i: return d
        if i.HasConnectedSource(): return None
        v = i.Get()
        return d if v is None else v
    c = val('diffuseColor', (0.5, 0.5, 0.5))
    p = {'color': [round(x, 4) for x in c] if c is not None else [1, 1, 1], 'metal': val('metallic', 0), 'rough': val('roughness', 0.5),
         'cc': val('clearcoat', 0) or 0, 'ccRough': val('clearcoatRoughness', 0.1) or 0.1}
    tex = {}
    for prim in st.GetPrimAtPath('/Tacoma_2007/Materials/' + name).GetChildren():
        a = prim.GetAttribute('inputs:file')
        if a and a.Get():
            tex['mr' if '_mr' in a.Get().path else 'color'] = a.Get().path
    if tex: p['metal'] = 1 if p['metal'] is None else p['metal']; p['rough'] = 1 if p['rough'] is None else p['rough']
    return p, tex

def crease_normals(V, T, angle=38):
    """Per-corner normals, averaged across faces that meet at less than `angle` degrees."""
    a, b, c = V[T[:, 0]], V[T[:, 1]], V[T[:, 2]]
    fn = np.cross(b - a, c - a)
    area = np.linalg.norm(fn, axis=1, keepdims=True)
    fu = fn / np.maximum(area, 1e-20)
    nc = len(T) * 3
    cv = T.reshape(-1)                      # corner -> vertex
    cf = np.repeat(np.arange(len(T)), 3)    # corner -> face
    order = np.argsort(cv, kind='stable')
    sv = cv[order]
    starts = np.flatnonzero(np.r_[True, sv[1:] != sv[:-1]])
    sizes = np.diff(np.r_[starts, nc])
    out = np.zeros((nc, 3))
    cos = np.cos(np.radians(angle))
    for g in np.unique(sizes):
        gs = starts[sizes == g]
        idx = order[gs[:, None] + np.arange(g)[None, :]]          # (k, g) corners
        f = cf[idx]                                                 # (k, g) faces
        n = fu[f]                                                   # (k, g, 3)
        w = fn[f]                                                   # area weighted
        d = np.einsum('kix,kjx->kij', n, n) >= cos                  # (k, g, g)
        acc = np.einsum('kij,kjx->kix', d.astype(np.float64), w)
        out[idx.reshape(-1)] = acc.reshape(-1, 3)
    out /= np.maximum(np.linalg.norm(out, axis=1, keepdims=True), 1e-20)
    return out

def weld(pos_idx, nrm, uv):
    """Unique vertices from corners (position index, quantized normal, uv)."""
    qn = np.round(nrm * 127).astype(np.int8)
    key = [pos_idx.astype(np.int64)[:, None], qn.astype(np.int64)]
    if uv is not None: key.append(np.round(uv * 65535).astype(np.int64))
    K = np.hstack(key)
    u, first, inv = np.unique(K, axis=0, return_index=True, return_inverse=True)
    return first, inv.reshape(-1)

parts, blobs, texlist = [], [], {}
lo, hi = P.min(0), P.max(0)
center = (lo + hi) / 2; center[1] = lo[1]
half = (hi - lo).max() / 2
tot = 0
for sub in mesh.GetPrim().GetChildren():
    name = sub.GetName()
    fi = np.array(UsdGeom.Subset(sub).GetIndicesAttr().Get(), dtype=np.int64)
    T = F[fi]
    mp, tex = mat_params(FINISH_FROM.get(name, name))
    if tex:
        # textured parts keep every triangle and their UVs
        uvc = UV[UVI[fi].reshape(-1)]
        V = P
        nrm = crease_normals(V, T)
        first, inv = weld(T.reshape(-1), nrm, uvc)
        pos = V[T.reshape(-1)[first]]; nn = nrm[first]; uvv = uvc[first]
        I = inv.reshape(-1, 3)
    else:
        used, Tl = np.unique(T.reshape(-1), return_inverse=True)
        Vl, Tl = P[used], Tl.reshape(-1, 3)
        target = int(BUDGET.get(name, len(Tl)) * scale)
        if len(Tl) > target * 1.05:
            Vl, Tl = fast_simplification.simplify(Vl.astype(np.float32), Tl.astype(np.int32), target_reduction=1 - target / len(Tl), agg=5)
            Vl = Vl.astype(np.float64); Tl = Tl.astype(np.int64)
        nrm = crease_normals(Vl, Tl)
        first, inv = weld(Tl.reshape(-1), nrm, None)
        pos = Vl[Tl.reshape(-1)[first]]; nn = nrm[first]; uvv = None
        I = inv.reshape(-1, 3)
    q = np.clip(np.round((pos - center) / half * 32767), -32767, 32767).astype(np.int16)
    qn = np.round(nn * 127).astype(np.int8)
    b = [q.tobytes(), np.hstack([qn, np.zeros((len(qn), 1), np.int8)]).tobytes()]
    if uvv is not None: b.append(np.clip(np.round(uvv * 65535), 0, 65535).astype(np.uint16).tobytes())
    b.append(I.astype(np.uint32).tobytes())
    t = {}
    for k, path in tex.items():
        if path not in texlist:
            im = Image.open(os.path.join(src, path)).convert('RGB')
            im.thumbnail((1024, 1024))
            bio = io.BytesIO(); im.save(bio, 'JPEG', quality=88)
            texlist[path] = len(texlist); blobs.append(('tex', bio.getvalue()))
        t[k] = texlist[path]
    parts.append({'name': name, 'mat': mp, 'tex': t, 'v': int(len(q)), 'i': int(I.size), 'uv': uvv is not None})
    for x in b: blobs.append(('geo', x))
    tot += len(I)
    print(f'{name:45s} tris {len(fi):7d} -> {len(I):7d}  verts {len(q):7d}')

texsizes = [len(x) for k, x in blobs if k == 'tex']
head = {'format': 'scanner-model', 'version': 1, 'name': '2007 Toyota Tacoma PreRunner Double Cab',
        'scale': half, 'up': 'y', 'parts': parts, 'textures': texsizes}
hj = json.dumps(head, separators=(',', ':')).encode()
hj += b' ' * ((4 - len(hj) % 4) % 4)
with open(out, 'wb') as f:
    f.write(b'SCNM'); f.write(struct.pack('<I', len(hj))); f.write(hj)
    # textures first, then geometry in part order; every block padded to 4 bytes
    for k, x in [y for y in blobs if y[0] == 'tex'] + [y for y in blobs if y[0] == 'geo']:
        f.write(x); f.write(b'\0' * ((4 - len(x) % 4) % 4))
print('triangles', tot, 'bytes', os.path.getsize(out))
