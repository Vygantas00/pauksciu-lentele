'use strict';
// Statistika map: every find of every team as a coloured dot. Map drawing as in the phone app.
const StatsMap = (() => {
  const COLOURS = ['#d3302f', '#1769e0', '#f08c00', '#7b2fbf', '#00897b', '#d81b8c', '#6d4c2f', '#111111', '#8a9a00', '#0aa5c2'];
  const box = document.createElement('section');
  box.className = 'stat-map';
  box.innerHTML = `<canvas></canvas><div class="map-legend"></div>
    <button type="button" class="map-center">Centruoti</button>
    <div class="map-zoom"><button type="button" class="icon-btn" aria-label="Priartinti">+</button><button type="button" class="icon-btn" aria-label="Nutolinti">−</button></div>
    <div class="map-pop" hidden></div><div class="map-credit">© OpenStreetMap bendraautoriai</div>`;
  const cv = box.querySelector('canvas'), ctx = cv.getContext('2d'), legend = box.querySelector('.map-legend'), pop = box.querySelector('.map-pop');
  let D, kx, ky = 111320, W = 0, H = 0, cells, view = null, frame = 0, loading, points = [], picked = null;
  const off = new Set();   // teams switched off in the legend

  // world units are metres from the south-west corner, y pointing down
  const wx = u => u * 1e-5 * kx, wy = v => (D.size[1] - v) * 1e-5 * ky;
  const toWorld = (lat, lon) => [(lon - D.origin[0]) * kx, (D.size[1] * 1e-5 - (lat - D.origin[1])) * ky];
  const toGeo = (x, y) => [D.origin[1] + D.size[1] * 1e-5 - y / ky, D.origin[0] + x / kx];
  function decode(a) { const o = []; let x = 0, y = 0; for (let i = 0; i < a.length; i += 2) { x += a[i]; y += a[i+1]; o.push([wx(x), wy(y)]); } return o; }
  const area2 = p => p.reduce((s, q, i) => { const n = p[(i+1) % p.length]; return s + q[0]*n[1] - n[0]*q[1]; }, 0);

  const CELL = 4000, AREAS = ['meadow','residential','forest','wetland','water'];
  function build() {
    cells = new Map();
    const cell = (pts) => {
      let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
      for (const [x, y] of pts) { a = Math.min(a,x); b = Math.min(b,y); c = Math.max(c,x); d = Math.max(d,y); }
      const k = Math.floor((a+c)/2/CELL) + ',' + Math.floor((b+d)/2/CELL);
      let g = cells.get(k); if (!g) cells.set(k, g = { box: [a,b,c,d], paths: {} });
      else g.box = [Math.min(g.box[0],a), Math.min(g.box[1],b), Math.max(g.box[2],c), Math.max(g.box[3],d)];
      return g;
    };
    const add = (path, pts) => pts.forEach(([x,y], i) => i ? path.lineTo(x,y) : path.moveTo(x,y));
    for (const [name, list] of Object.entries(D.layers)) for (const item of list) {
      if (item.r) {                                   // multipolygon with holes
        const rs = item.r.map(decode), g = cell(rs.flat()), p = new Path2D();
        rs.forEach(r => add(p, r)); (g.paths[name + '*'] ||= []).push(p);
      } else {
        let pts = decode(item);
        if (AREAS.includes(name) && area2(pts) < 0) pts.reverse();
        add(cell(pts).paths[name] ||= new Path2D(), pts);
      }
    }
  }

  const FILL = { meadow:'#e6eccd', residential:'#e6dfd2', forest:'#bfd5a6', wetland:'#d0e1d4', water:'#9cc7de' };
  // [layer, colour, width px, show from scale (px per metre), casing colour, dash] - roads kept quiet on purpose
  const LINES = [['ditch','#9dc3d6',.8,.1], ['stream','#8bbbd6',1.2,.03], ['river','#8bbbd6',2.5,0], ['rail','#8c887e',1.3,0,null,[8,5]],
    ['path','#b5a48e',.8,.09,null,[4,3]], ['track','#c0ae91',.8,.05], ['service','#c4bfb2',.9,.15], ['minor','#b7b1a2',1.2,.035],
    ['mid','#aaa393',1.8,0], ['major','#a39a86',2.6,0]];

  function draw() {
    if (!view) return;
    frame = 0;
    const dpr = devicePixelRatio || 1, { s, x, y } = view;
    ctx.setTransform(1,0,0,1,0,0); ctx.clearRect(0,0,cv.width,cv.height);
    ctx.setTransform(dpr*s, 0, 0, dpr*s, dpr*(W/2 - x*s), dpr*(H/2 - y*s));
    const vis = [...cells.values()].filter(({box:b}) => b[2] > x - W/2/s && b[0] < x + W/2/s && b[3] > y - H/2/s && b[1] < y + H/2/s);
    for (const n of AREAS) { ctx.fillStyle = FILL[n]; for (const g of vis) {
      if (g.paths[n]) ctx.fill(g.paths[n]);
      for (const p of g.paths[n + '*'] || []) ctx.fill(p, 'evenodd');
    } }
    ctx.lineCap = ctx.lineJoin = 'round';
    const thin = Math.min(1, Math.max(.25, Math.sqrt(s/.08)));   // thinner roads when zoomed out
    const stroke = (n, color, width, dash) => { ctx.strokeStyle = color; ctx.lineWidth = width*thin/s; ctx.setLineDash((dash || []).map(v => v/s));
      for (const g of vis) if (g.paths[n]) ctx.stroke(g.paths[n]); };
    for (const [n, color, w, min, casing, dash] of LINES) if (s >= min) { if (casing) stroke(n, casing, w + 1.6/thin); stroke(n, color, w, dash); }
    ctx.setLineDash([]);
    const border = new Path2D();
    for (const l of D.outline) decode(l).forEach(([px,py], i) => i ? border.lineTo(px,py) : border.moveTo(px,py));
    ctx.strokeStyle = 'rgba(190,30,90,.25)'; ctx.lineWidth = 9/s; ctx.stroke(border);
    ctx.strokeStyle = '#be1e5a'; ctx.lineWidth = 2.5/s; ctx.stroke(border);
    const state = new Path2D();
    for (const l of D.state) decode(l).forEach(([px,py], i) => i ? state.lineTo(px,py) : state.moveTo(px,py));
    ctx.strokeStyle = '#fffdf6'; ctx.lineWidth = 6/s; ctx.stroke(state);
    ctx.strokeStyle = '#33261f'; ctx.lineWidth = 3/s; ctx.setLineDash([12/s,4/s,3/s,4/s]); ctx.stroke(state); ctx.setLineDash([]);

    ctx.setTransform(dpr,0,0,dpr,0,0);
    const scr = (px, py) => [(px - x)*s + W/2, (py - y)*s + H/2];
    ctx.textAlign = 'center'; ctx.lineWidth = 3.5; ctx.strokeStyle = '#fffdf6'; ctx.fillStyle = '#1f261c';
    const used = [];
    for (const [name, u, v, rank] of D.places) {
      if (s < [0, .018, .06][rank]) continue;
      const [px, py] = scr(wx(u), wy(v)); if (px < 0 || px > W || py < 0 || py > H) continue;
      ctx.font = `${rank ? 500 : 700} ${[17,13,12][rank]}px system-ui`;
      const w = ctx.measureText(name).width / 2 + 3, box = [px-w, py-12, px+w, py+4];
      if (used.some(o => box[0] < o[2] && box[2] > o[0] && box[1] < o[3] && box[3] > o[1])) continue;
      used.push(box); ctx.strokeText(name, px, py); ctx.fillText(name, px, py);
    }
    drawPoints();
  }
  const redraw = () => { frame ||= requestAnimationFrame(draw); };

  const clampS = s => Math.min(3, Math.max(.006, s));
  function zoom(f, px = W/2, py = H/2) {
    const s = clampS(view.s * f), dx = px - W/2, dy = py - H/2;
    view.x += dx/view.s - dx/s; view.y += dy/view.s - dy/s; view.s = s; redraw(); save();
  }

  const ptr = new Map(); let moved = 0, multi = false;
  cv.addEventListener('pointerdown', e => { cv.setPointerCapture(e.pointerId); if (!ptr.size) { moved = 0; multi = false; } ptr.set(e.pointerId, [e.clientX, e.clientY]); if (ptr.size > 1) multi = true; });
  cv.addEventListener('pointermove', e => {
    const old = ptr.get(e.pointerId); if (!old) return;
    const before = [...ptr.values()].map(p => [...p]);
    ptr.set(e.pointerId, [e.clientX, e.clientY]);
    const after = [...ptr.values()];
    moved += Math.hypot(e.clientX - old[0], e.clientY - old[1]);
    const mid = a => [(a[0][0] + (a[1] || a[0])[0])/2, (a[0][1] + (a[1] || a[0])[1])/2];
    const m0 = mid(before), m1 = mid(after);
    view.x -= (m1[0]-m0[0])/view.s; view.y -= (m1[1]-m0[1])/view.s;
    if (after.length > 1) {
      const d = a => Math.hypot(a[0][0]-a[1][0], a[0][1]-a[1][1]);
      if (d(before) > 0) zoom(d(after)/d(before), ...m1);
    }
    redraw();
  });
  function up(e) {
    if (!ptr.delete(e.pointerId) || ptr.size) return;
    if (e.type === 'pointerup' && !multi && moved < 10) {
      const [lat, lon] = toGeo(view.x + (e.clientX - W/2)/view.s, view.y + (e.clientY - H/2)/view.s);
      draft = { lat, lon }; panel(); redraw();
    }
    save();
  }
  cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
  cv.addEventListener('wheel', e => { e.preventDefault(); zoom(Math.exp(-e.deltaY * .0015), e.clientX, e.clientY); }, { passive: false });

  const save = () => {};
  const shown = () => points.filter((p) => !off.has(p.team));
  const screen = (p) => { const [x, y] = toWorld(p.lat, p.lon); return [(x - view.x)*view.s + W/2, (y - view.y)*view.s + H/2]; };

  function drawPoints() {
    ctx.setLineDash([]);
    for (const p of shown()) {
      const [x, y] = screen(p);
      ctx.beginPath(); ctx.arc(x, y, p === picked ? 11 : 6.5, 0, 7);
      ctx.fillStyle = p.colour; ctx.fill(); ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.stroke();
    }
    pop.hidden = !picked || off.has(picked.team);
    if (pop.hidden) return;
    const [x, y] = screen(picked);
    pop.style.left = `${x}px`; pop.style.top = `${y - 16}px`;
  }

  const centre = () => { if (!D || !W) return; fit(); picked = null; redraw(); };
  box.querySelector('.map-center').onclick = centre;
  // Coming back from the list or another page (the map was not visible) starts centred again.
  new IntersectionObserver(([e]) => { if (!e.isIntersecting) { view = null; picked = null; } else resize(); }).observe(box);

  // A click without dragging selects the nearest dot.
  cv.addEventListener('click', (e) => {
    if (moved >= 10 || !view) return;
    const r = cv.getBoundingClientRect(), mx = e.clientX - r.left, my = e.clientY - r.top;
    let best = 14; picked = null;
    for (const p of shown()) { const [x, y] = screen(p), d = Math.hypot(x - mx, y - my); if (d < best) { best = d; picked = p; } }
    if (picked) {
      const same = shown().filter((p) => p.name === picked.name).length;
      pop.replaceChildren(el('strong', '', picked.name), el('span', '', picked.teamName),
        el('span', '', `LKS-94: X ${picked.x}, Y ${picked.y}`), el('span', '', `Šio paukščio žymių žemėlapyje: ${same}`));
    }
    redraw();
  });

  const fit = () => {
    const xs = [], ys = [];
    for (const [, rings] of D.areas) for (const r of rings) for (const [x, y] of decode(r)) { xs.push(x); ys.push(y); }
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    view = { x: (x0 + x1)/2, y: (y0 + y1)/2, s: Math.min(W / (x1 - x0), H / (y1 - y0)) * .95 };
  };
  function resize() {
    if (!D || !cv.clientWidth) return;
    const dpr = devicePixelRatio || 1; W = cv.clientWidth; H = cv.clientHeight; cv.width = W*dpr; cv.height = H*dpr;
    if (!view) fit();
    redraw();
  }
  new ResizeObserver(resize).observe(cv);
  box.querySelectorAll('.map-zoom button').forEach((b, i) => { b.onclick = () => zoom(i ? 1/1.6 : 1.6); });

  const data = () => loading ||= fetch('data/map.json').then((r) => r.json()).then((d) => {
    D = d; kx = 111320 * Math.cos((D.origin[1] + D.size[1]*5e-6) * Math.PI/180); build();
  });

  // teams: [{ key, name, finds: [{ name, lat, lon, x, y }] }]
  function show(parent, teams) {
    points = [];
    legend.replaceChildren(...teams.map((t, i) => {
      const colour = COLOURS[i % COLOURS.length];
      for (const f of t.finds) points.push({ ...f, team: t.key, teamName: t.name, colour });
      const b = el('button', off.has(t.key) ? 'off' : '');
      b.type = 'button';
      const dot = el('i'); dot.style.background = colour;
      b.append(dot, el('span', '', `${t.name} · ${t.finds.length}`));
      b.onclick = () => { if (off.has(t.key)) off.delete(t.key); else off.add(t.key); b.classList.toggle('off'); redraw(); };
      return b;
    }));
    picked = null; pop.hidden = true; view = null;       // opening the map always starts centred
    parent.replaceChildren(box);
    data().then(() => { resize(); redraw(); }).catch(() => { loading = null; legend.replaceChildren(el('span', '', 'Nepavyko įkelti žemėlapio')); });
  }
  return { show };
})();
