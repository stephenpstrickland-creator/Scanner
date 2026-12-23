// -----------------------------------------------------------------------------------------------
// 3D truck. The owner's model file (made from his USDZ, see docs) is imported on the phone and kept in
// IndexedDB, never in this public repo. three.js (web/vendor/three-lite.js, window.SC3D) draws it in the
// Home stage: drag sideways to turn it (then up/down tilts), double-tap or the reset button to put it back.
// It only draws while something moves, so it costs nothing while you read. Pure of app state: app.js
// calls T3.has(id) / T3.attach(el, id) / T3.theme(dark).
// -----------------------------------------------------------------------------------------------
const T3 = (() => {
  const DBN = 'scanner-3d', OS = 'models';
  const st = { id: null, model: null, loading: null, r: null, scene: null, cam: null, truck: null, shadow: null, canvas: null,
    yaw: 0, pitch: 0.13, defYaw: 0, defPitch: 0.13, vel: 0, anim: null, drag: null, raf: 0, el: null, ro: null, dark: true,
    reset: null, lastTap: 0, fail: false, front: 1 };

  // ---- storage ----
  const idb = () => new Promise((res, rej) => {
    if (!window.indexedDB) return rej(new Error('No storage for 3D models here'));
    const q = indexedDB.open(DBN, 1);
    q.onupgradeneeded = () => q.result.createObjectStore(OS);
    q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error);
  });
  const tx = (mode, fn) => idb().then((db) => new Promise((res, rej) => {
    const t = db.transaction(OS, mode), q = fn(t.objectStore(OS));
    t.oncomplete = () => res(q && q.result); t.onerror = () => rej(t.error);
  }));
  const flag = (id) => 'scanner.3d.' + id;
  function has(id) { try { return !!id && localStorage.getItem(flag(id)) === '1'; } catch (e) { return false; } }
  async function save(id, buf) {
    parse(buf);   // refuses anything that isn't a Scanner model file
    await tx('readwrite', (s) => s.put(buf, id));
    try { localStorage.setItem(flag(id), '1'); localStorage.removeItem(snapKey(id)); } catch (e) {}
    if (st.snaps) delete st.snaps[id];
    if (st.id === id) { st.model = null; st.id = null; }
  }
  async function remove(id) {
    await tx('readwrite', (s) => s.delete(id));
    try { localStorage.removeItem(flag(id)); localStorage.removeItem(snapKey(id)); } catch (e) {}
    if (st.snaps) delete st.snaps[id];
    if (st.id === id) { st.model = null; st.id = null; if (st.truck) { st.scene.remove(st.truck); st.truck = null; } }
  }

  // ---- file format: 'SCNM', u32 header length, JSON header, then textures and geometry blocks (4-byte aligned) ----
  function parse(buf) {
    const dv = new DataView(buf);
    if (buf.byteLength < 12 || dv.getUint32(0) !== 0x53434e4d) throw new Error('That isn’t a Scanner 3D model file');
    const hl = dv.getUint32(4, true), u8 = new Uint8Array(buf, 8, hl);
    let head;
    try { head = JSON.parse(typeof TextDecoder !== 'undefined' ? new TextDecoder().decode(u8) : decodeURIComponent(escape(String.fromCharCode.apply(null, u8)))); }
    catch (e) { throw new Error('That isn’t a Scanner 3D model file'); }
    let o = 8 + hl;
    const take = (n) => { const a = o; o += n + ((4 - n % 4) % 4); if (o > buf.byteLength + 3) throw new Error('The model file is cut short'); return a; };
    const tex = head.textures.map((n) => new Uint8Array(buf, take(n), n));
    const parts = head.parts.map((p) => {
      const pos = new Int16Array(buf, take(p.v * 6), p.v * 3), nrm = new Int8Array(buf, take(p.v * 4), p.v * 4);
      const uv = p.uv ? new Uint16Array(buf, take(p.v * 4), p.v * 2) : null, idx = new Uint32Array(buf, take(p.i * 4), p.i);
      return Object.assign({}, p, { pos, nrm, uv, idx });
    });
    return { head, tex, parts };
  }

  // ---- scene ----
  // A small photo studio for reflections: dark walls, a long softbox overhead, strips either side and a
  // low warm fill, the way cars are lit for brochures. Only used to light the paint, never shown.
  function studio() {
    const T = window.SC3D, sc = new T.Scene(), box = new T.BoxGeometry(1, 1, 1);
    const room = new T.Mesh(box, new T.MeshBasicMaterial({ side: 1 })); room.material.color.setRGB(0.035, 0.038, 0.045);
    room.scale.set(30, 14, 30); room.position.y = 5; sc.add(room);
    const panel = (x, y, z, sx, sy, sz, k, tint) => {
      const m = new T.Mesh(box, new T.MeshBasicMaterial()); const c = tint || [1, 1, 1];
      m.material.color.setRGB(c[0] * k, c[1] * k, c[2] * k); m.position.set(x, y, z); m.scale.set(sx, sy, sz); sc.add(m);
    };
    panel(0, 11.5, 0, 6, 0.1, 16, 5.5);                         // overhead softbox along the truck
    panel(-14.5, 4.5, 0, 0.1, 3, 14, 2.2);                      // left strip
    panel(14.5, 4.5, 0, 0.1, 3, 14, 1.6, [0.85, 0.92, 1]);      // right strip, cooler
    panel(0, 3.5, 14.5, 16, 2.2, 0.1, 1.1, [1, 0.96, 0.9]);     // front fill
    panel(0, 3.5, -14.5, 16, 2.2, 0.1, 0.7);                    // back fill
    panel(0, -1.2, 0, 30, 0.1, 30, 0.12);                       // floor bounce
    return sc;
  }
  function build() {
    const T = window.SC3D;
    const canvas = document.createElement('canvas');
    canvas.className = 't3canvas';
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', 'Your truck in 3D. Drag sideways to turn it, double-tap to reset.');
    const r = new T.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
    r.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    r.outputColorSpace = T.SRGBColorSpace;
    r.toneMapping = T.ACESFilmicToneMapping;
    r.toneMappingExposure = 0.95;
    r.setClearColor(0x000000, 0);
    const scene = new T.Scene();
    const pm = new T.PMREMGenerator(r);
    scene.environment = pm.fromScene(studio(), 0.02).texture;
    scene.environmentIntensity = 1;
    pm.dispose();
    const key = new T.DirectionalLight(0xffffff, 0.9); key.position.set(-3, 7, 5); scene.add(key);
    const cam = new T.PerspectiveCamera(24, 1, 0.1, 100);
    Object.assign(st, { r, scene, cam, canvas, key });
    canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); st.fail = true; });
    bindDrag(canvas);
  }

  function makeTruck(m) {
    const T = window.SC3D, s = m.head.scale, g = new T.Group();
    const texs = m.tex.map((bytes) => {
      const t = new T.Texture(); t.flipY = true;   // USD texture coordinates start at the bottom
      const url = URL.createObjectURL(new Blob([bytes], { type: 'image/jpeg' })), im = new Image();
      im.onload = () => { t.image = im; t.needsUpdate = true; URL.revokeObjectURL(url); draw(); };
      im.src = url; t.anisotropy = 4;
      return t;
    });
    let hz = 0, hn = 0;
    m.parts.forEach((p) => {
      const geo = new T.BufferGeometry();
      geo.setAttribute('position', new T.BufferAttribute(p.pos, 3, true));
      geo.setAttribute('normal', new T.InterleavedBufferAttribute(new T.InterleavedBuffer(p.nrm, 4), 3, 0, true));
      if (p.uv) geo.setAttribute('uv', new T.BufferAttribute(p.uv, 2, true));
      geo.setIndex(new T.BufferAttribute(p.idx, 1));
      const c = p.mat.color, mat = new T.MeshPhysicalMaterial({ metalness: p.mat.metal, roughness: p.mat.rough,
        clearcoat: p.mat.cc || 0, clearcoatRoughness: p.mat.ccRough || 0.1, envMapIntensity: 1 });
      mat.color.setRGB(c[0], c[1], c[2]);
      if (p.tex.color !== undefined) { const t = texs[p.tex.color]; t.colorSpace = T.SRGBColorSpace; mat.map = t; mat.color.setRGB(1, 1, 1); }
      if (p.tex.mr !== undefined) { const t = texs[p.tex.mr]; t.colorSpace = T.NoColorSpace; mat.roughnessMap = t; mat.metalnessMap = t; }
      if (/Body_Paint/.test(p.name)) { mat.clearcoat = Math.max(mat.clearcoat, 0.6); mat.clearcoatRoughness = 0.08; }
      const mesh = new T.Mesh(geo, mat);
      mesh.scale.setScalar(s);
      mesh.matrixAutoUpdate = false; mesh.updateMatrix();
      g.add(mesh);
      if (/Headlamp/.test(p.name)) for (let i = 2; i < p.pos.length; i += 3) { hz += p.pos[i]; hn++; }
    });
    st.front = hn && hz < 0 ? -1 : 1;   // which way the nose points (+z or -z)
    return g;
  }

  // Soft grounding shadow: look up at the truck from under the floor, darker where it is closer to the
  // ground, then blur twice (a tight contact shadow under the tyres and a wide soft one).
  function makeShadow(truck) {
    const T = window.SC3D, W = 200, H = 320, X = 2.0, Z = 3.4;
    const rt = new T.WebGLRenderTarget(W, H);
    const cam = new T.OrthographicCamera(-X, X, Z, -Z, 0, 3);
    cam.position.set(0, -0.001, 0); cam.up.set(0, 0, -1); cam.lookAt(0, 1, 0);
    const mat = new T.ShaderMaterial({ side: 2,
      vertexShader: 'varying float h; void main(){ vec4 w = modelMatrix * vec4(position,1.0); h = w.y; gl_Position = projectionMatrix * viewMatrix * w; }',
      fragmentShader: 'varying float h; void main(){ float a = clamp(1.0 - h / 0.75, 0.0, 1.0); gl_FragColor = vec4(a, a, a, 1.0); }' });
    const sc = new T.Scene(); sc.add(truck); sc.overrideMaterial = mat;
    const r = st.r; r.setRenderTarget(rt); r.setClearColor(0x000000, 1); r.clear(); r.render(sc, cam); r.setRenderTarget(null); r.setClearColor(0x000000, 0);
    const px = new Uint8Array(W * H * 4); r.readRenderTargetPixels(rt, 0, 0, W, H, px);
    rt.dispose(); mat.dispose(); sc.remove(truck);
    let a = new Float32Array(W * H); for (let i = 0; i < W * H; i++) a[i] = px[i * 4] / 255;
    const blur = (src, rad) => {
      let s = src.slice(), t = new Float32Array(W * H);
      for (let pass = 0; pass < 3; pass++) {
        for (let y = 0; y < H; y++) { let acc = 0; for (let x = -rad; x <= rad; x++) acc += s[y * W + Math.min(W - 1, Math.max(0, x))];
          for (let x = 0; x < W; x++) { t[y * W + x] = acc / (2 * rad + 1); acc += s[y * W + Math.min(W - 1, x + rad + 1)] - s[y * W + Math.max(0, x - rad)]; } }
        for (let x = 0; x < W; x++) { let acc = 0; for (let y = -rad; y <= rad; y++) acc += t[Math.min(H - 1, Math.max(0, y)) * W + x];
          for (let y = 0; y < H; y++) { s[y * W + x] = acc / (2 * rad + 1); acc += t[Math.min(H - 1, y + rad + 1) * W + x] - t[Math.max(0, y - rad) * W + x]; } }
      }
      return s;
    };
    const near = blur(a.map((v) => (v > 0.82 ? v : 0)), 2), wide = blur(a, 9), out = new Uint8Array(W * H * 4);
    for (let i = 0; i < W * H; i++) { const x = (i % W) / (W - 1), y = Math.floor(i / W) / (H - 1), e = Math.min(1, Math.min(x, 1 - x, y, 1 - y) * 8); out[i * 4 + 3] = e * Math.min(255, (near[i] * 1.15 + wide[i] * 1.05) * 255); }
    const tex = new T.DataTexture(out, W, H, T.RGBAFormat); tex.needsUpdate = true; tex.magFilter = T.LinearFilter; tex.minFilter = T.LinearFilter;
    const m = new T.Mesh(new T.PlaneGeometry(2 * X, 2 * Z), new T.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, color: 0x000000 }));
    m.rotation.x = -Math.PI / 2; m.position.y = 0.004; m.renderOrder = -1;
    return m;
  }

  async function ensure(id) {
    if (st.model && st.id === id) return true;
    if (st.loading && st.loadingId === id) return st.loading;
    st.loadingId = id;
    st.loading = (async () => {
      const buf = await tx('readonly', (s) => s.get(id));
      if (!buf) return false;
      const m = parse(buf);
      if (!st.r) build();
      if (st.truck) { st.scene.remove(st.truck); }
      const truck = makeTruck(m), pivot = new window.SC3D.Group();
      truck.rotation.y = st.front > 0 ? 0 : Math.PI;   // nose to +z
      truck.updateMatrixWorld(true);
      st.shadow = makeShadow(truck); pivot.add(truck); pivot.add(st.shadow);
      st.scene.add(pivot);
      st.truck = pivot; st.model = m; st.id = id;
      st.defYaw = -0.66; st.yaw = st.defYaw; st.pitch = st.defPitch;
      return true;
    })().catch((e) => { st.fail = true; console.warn('3D model', e); return false; }).finally(() => { st.loading = null; });
    return st.loading;
  }

  // ---- camera, drawing ----
  function frame() {
    const el = st.el; if (!el || !st.r) return;
    const w = el.clientWidth, h = el.clientHeight; if (!w || !h) return;
    if (st.canvas.width !== Math.round(w * st.r.getPixelRatio()) || st.canvas.height !== Math.round(h * st.r.getPixelRatio())) st.r.setSize(w, h, false);
    const cam = st.cam, aspect = w / h;
    cam.aspect = aspect;
    // fit: the truck (about 5.3 m long seen at three-quarters) fills ~88% of the width or ~80% of the height
    const vfov = cam.fov * Math.PI / 180, d = Math.max(3.0 / Math.tan(vfov / 2) / aspect, 1.6 / Math.tan(vfov / 2)), p = st.pitch;
    cam.position.set(0, 0.85 + d * Math.sin(p), d * Math.cos(p));
    cam.lookAt(0, 0.82, 0);
    cam.updateProjectionMatrix();
  }
  function draw() {
    if (!st.r || !st.truck || !st.el) return;
    if (!snap(st.id) && st.el.clientWidth) takeSnap();
    st.truck.rotation.y = st.yaw;
    frame();
    st.r.render(st.scene, st.cam);
    if (st.reset) st.reset.classList.toggle('on', Math.abs(angDiff(st.yaw, st.defYaw)) > 0.06 || Math.abs(st.pitch - st.defPitch) > 0.03);
  }
  // A still picture of the truck at its front three-quarter view, cropped to the truck, for the other
  // pages' headers (one live 3D view is plenty). Kept per car so it's there before Home is opened.
  const snapKey = (id) => 'scanner.snap.' + id;
  function snap(id) { if (!id) return ''; if (st.snaps && st.snaps[id]) return st.snaps[id]; try { return localStorage.getItem(snapKey(id)) || ''; } catch (e) { return ''; } }
  function takeSnap() {
    const y = st.yaw, p = st.pitch;
    st.yaw = st.defYaw; st.pitch = st.defPitch; st.truck.rotation.y = st.yaw; frame();
    st.r.render(st.scene, st.cam);
    try {
      const c = st.canvas, W = c.width, H = c.height, t = document.createElement('canvas'); t.width = W; t.height = H;
      const g = t.getContext('2d'); g.drawImage(c, 0, 0);
      const px = g.getImageData(0, 0, W, H).data; let x0 = W, y0 = H, x1 = 0, y1 = 0;
      for (let yy = 0; yy < H; yy += 2) for (let xx = 0; xx < W; xx += 2) if (px[(yy * W + xx) * 4 + 3] > 24) { if (xx < x0) x0 = xx; if (xx > x1) x1 = xx; if (yy < y0) y0 = yy; if (yy > y1) y1 = yy; }
      if (x1 > x0 && y1 > y0) {
        const m = 6, cw = Math.min(W, x1 - x0 + 2 * m), ch = Math.min(H, y1 - y0 + 2 * m), k = Math.min(1, 560 / cw), o = document.createElement('canvas');
        o.width = Math.round(cw * k); o.height = Math.round(ch * k);
        o.getContext('2d').drawImage(t, Math.max(0, x0 - m), Math.max(0, y0 - m), cw, ch, 0, 0, o.width, o.height);
        const url = o.toDataURL('image/png');
        (st.snaps = st.snaps || {})[st.id] = url;
        try { localStorage.setItem(snapKey(st.id), url); } catch (e) { /* storage full: keep it for this session */ }
        if (T3.onSnap) setTimeout(() => T3.onSnap(st.id), 0);
      }
    } catch (e) { /* no picture: pages show the photo or nothing */ }
    st.yaw = y; st.pitch = p;
  }
  const angDiff = (a, b) => { let d = (a - b) % (2 * Math.PI); if (d > Math.PI) d -= 2 * Math.PI; if (d < -Math.PI) d += 2 * Math.PI; return d; };
  const reduce = () => { try { return matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { return false; } };
  function loop(t) {
    st.raf = 0;
    let more = false;
    if (st.anim) {
      const a = st.anim, k = Math.min(1, (t - a.t0) / a.ms), e = 1 - Math.pow(1 - k, 3);
      st.yaw = a.y0 + (a.y1 - a.y0) * e; st.pitch = a.p0 + (a.p1 - a.p0) * e;
      if (k < 1) more = true; else st.anim = null;
    } else if (!st.drag && Math.abs(st.vel) > 0.0002) {
      const dt = Math.min(48, t - (st.lt || t)); st.yaw += st.vel * dt; st.vel *= Math.pow(0.9935, dt); more = true;
    }
    st.lt = t;
    draw();
    if (more || st.drag) kick();
  }
  function kick() { if (!st.raf) st.raf = requestAnimationFrame(loop); }

  function resetView() {
    st.vel = 0;
    const y1 = st.yaw - angDiff(st.yaw, st.defYaw);
    if (reduce()) { st.yaw = st.defYaw; st.pitch = st.defPitch; draw(); return; }
    st.anim = { t0: performance.now(), ms: 650, y0: st.yaw, y1, p0: st.pitch, p1: st.defPitch };
    kick();
  }

  // Drag: a gesture that starts sideways turns the truck (and then up/down tilts the view); one that
  // starts up/down is left to the page so it still scrolls.
  function bindDrag(c) {
    c.style.touchAction = 'pan-y';
    c.addEventListener('pointerdown', (e) => {
      if (e.button) return;
      st.drag = { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, id: e.pointerId, on: false, t: performance.now() };
      st.anim = null; st.vel = 0;
    });
    c.addEventListener('pointermove', (e) => {
      const d = st.drag; if (!d || d.id !== e.pointerId) return;
      const dx = e.clientX - d.x, dy = e.clientY - d.y;
      if (!d.on) {
        if (Math.abs(e.clientX - d.sx) > 6 && Math.abs(e.clientX - d.sx) > Math.abs(e.clientY - d.sy)) { d.on = true; try { c.setPointerCapture(e.pointerId); } catch (x) {} }
        else return;
      }
      const now = performance.now(), dt = Math.max(1, now - d.t);
      st.yaw += dx * 0.0095;
      st.pitch = Math.min(0.62, Math.max(0.02, st.pitch + dy * 0.004));
      st.vel = 0.75 * st.vel + 0.25 * (dx * 0.0095 / dt);
      d.x = e.clientX; d.y = e.clientY; d.t = now;
      e.preventDefault();
      kick();
    });
    const end = (e) => {
      const d = st.drag; if (!d || d.id !== e.pointerId) return;
      st.drag = null;
      if (!d.on && e.type === 'pointerup') {
        const now = performance.now();
        if (now - st.lastTap < 320) { st.lastTap = 0; resetView(); } else st.lastTap = now;
        return;
      }
      if (reduce() || performance.now() - d.t > 80) st.vel = 0;
      st.lt = performance.now(); kick();
    };
    c.addEventListener('pointerup', end); c.addEventListener('pointercancel', end);
  }

  // Put the viewer into a stage element (Home redraws its markup; the canvas, the model and the angle stay).
  async function attach(el, id, resetBtn) {
    st.el = el; st.reset = resetBtn || null;
    if (resetBtn) resetBtn.onclick = (e) => { e.stopPropagation(); if (window.haptic) window.haptic('soft'); resetView(); };
    if (!window.SC3D || st.fail) { el.classList.add('t3fail'); return false; }
    el.classList.add('t3loading');
    let ok = false;
    try { ok = await ensure(id); } catch (e) { ok = false; }
    if (st.el !== el) return ok;
    el.classList.remove('t3loading');
    if (!ok) { el.classList.add('t3fail'); return false; }
    if (st.shown) el.classList.add('t3on');   // already on screen once: no fade when Home redraws
    el.appendChild(st.canvas);
    if (st.ro) st.ro.disconnect();
    if (window.ResizeObserver) { st.ro = new ResizeObserver(() => draw()); st.ro.observe(el); }
    draw();
    requestAnimationFrame(() => { el.classList.add('t3on'); st.shown = true; });
    return true;
  }
  function theme(dark) {
    st.dark = dark;
    if (!st.r) return;
    st.r.toneMappingExposure = dark ? 0.95 : 1.05;
    if (st.shadow) st.shadow.material.color.setHex(dark ? 0x000000 : 0x1a2230), st.shadow.material.opacity = dark ? 1 : 0.7;
    draw();
  }
  return { has, save, remove, attach, theme, resetView, parse, snap, state: st };
})();
window.T3 = T3;
