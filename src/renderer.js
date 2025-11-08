const setupModal = document.getElementById('setupModal');
const form = document.getElementById('canvasForm');
const info = document.getElementById('info');
const canvasWrap = document.getElementById('canvasWrap');

function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }

form.addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const widthInp = document.getElementById('width');
  const heightInp = document.getElementById('height');
  const units = form.elements['units'].value; // metric or imperial

  const width = Number(widthInp.value);
  const height = Number(heightInp.value);

  if (!Number.isFinite(width) || width <= 0) {
    alert('Please enter a valid Width (> 0)');
    return;
  }
  if (!Number.isFinite(height) || height <= 0) {
    alert('Please enter a valid Height (> 0)');
    return;
  }

  const settings = { width, height, units };

  try {
    const ack = await window.canvasAPI.setCanvas(settings);
    // hide setup and initialize the main canvas UI
    setupModal.style.display = 'none';
    initInteractiveCanvas(settings);
    console.log('Main ack:', ack);
  } catch (err) {
    alert('Failed to set canvas: ' + (err && err.message ? err.message : err));
  }
});

function initInteractiveCanvas({ width, height, units }) {
  info.textContent = `NestSVG — ${width} ${units === 'metric' ? 'mm' : 'in'} × ${height} ${units === 'metric' ? 'mm' : 'in'}`;

  // Elements from the layout
  const toolbar = document.getElementById('toolbar');
  // About/Help wiring
  const aboutModal = document.getElementById('aboutModal');
  const aboutClose = document.getElementById('aboutClose');
  const helpModal = document.getElementById('helpModal');
  const helpClose = document.getElementById('helpClose');
  function openAbout(payload) { const v = document.getElementById('aboutVersion'); if (v) v.textContent = (payload && payload.version) ? payload.version : (window.appVersion || '0.1.0'); aboutModal.style.display = 'flex'; }
  function closeAbout() { aboutModal.style.display = 'none'; }
  function openHelp() { helpModal.style.display = 'flex'; }
  function closeHelp() { helpModal.style.display = 'none'; }
  aboutClose && aboutClose.addEventListener('click', closeAbout);
  helpClose && helpClose.addEventListener('click', closeHelp);
  if (window.electronAPI) {
  window.electronAPI.onOpenAbout((payload) => openAbout(payload));
    window.electronAPI.onOpenHelp(() => openHelp());
  }
  const toolCreate = document.getElementById('toolCreate');
  const toolSelect = document.getElementById('toolSelect');
  const toolPan = document.getElementById('toolPan');
  const zoomSlider = document.getElementById('zoomSlider');
  const zoomLabel = document.getElementById('zoomLabel');
  const canvasArea = document.getElementById('canvasArea');
  const wrap = document.getElementById('canvasWrap');

  // Clear any previous canvas
  wrap.innerHTML = '';

  // Base pixels per unit (visual density). Keep reasonable defaults.
  const BASE_PPU = 8; // px per unit at 1x
  let scaleValue = 1; // zoom multiplier (controlled by slider)
  let panX = 0; // translation in px
  let panY = 0;
  let activeTool = 'select'; // 'select' | 'pan'

  // Create canvas sized by world units * base ppu. Cap absolute size to avoid huge canvases.
  const MAX_CANVAS_PIXELS = 8000;
  const rawW = Math.min(Math.round(width * BASE_PPU), MAX_CANVAS_PIXELS);
  const rawH = Math.min(Math.round(height * BASE_PPU), MAX_CANVAS_PIXELS);

  const canvas = document.createElement('canvas');
  canvas.width = rawW;
  canvas.height = rawH;
  canvas.style.width = rawW + 'px';
  canvas.style.height = rawH + 'px';
  canvas.style.background = '#fff';
  canvas.style.display = 'block';
  canvas.style.position = 'absolute';
  canvas.style.left = '50%';
  canvas.style.top = '50%';
  canvas.style.transformOrigin = '0 0';
  canvas.style.zIndex = 1;

  // Overlay for selection visuals
  const overlay = document.createElement('div');
  overlay.style.position = 'absolute';
  overlay.style.left = '50%';
  overlay.style.top = '50%';
  overlay.style.width = rawW + 'px';
  overlay.style.height = rawH + 'px';
  overlay.style.pointerEvents = 'none';
  overlay.style.zIndex = 2;
  // Ensure overlay uses the same transform origin as canvas so highlights align
  overlay.style.transformOrigin = '0 0';

  // Handles layer (for interactive drag handles)
  const handlesLayer = document.createElement('div');
  handlesLayer.style.position = 'absolute';
  handlesLayer.style.left = '50%';
  handlesLayer.style.top = '50%';
  handlesLayer.style.width = rawW + 'px';
  handlesLayer.style.height = rawH + 'px';
  handlesLayer.style.pointerEvents = 'auto'; // captures only on handle children
  handlesLayer.style.zIndex = 3;
  handlesLayer.style.transformOrigin = '0 0';

  wrap.appendChild(canvas);
  wrap.appendChild(overlay);
  wrap.appendChild(handlesLayer);

  const ctx = canvas.getContext('2d');

  // Draw a plain white canvas (no grid)
  function drawCanvasBase() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }

  // ---------- Shapes state ----------
  let nextId = 1;
  // Shapes can be:
  // rect: {id,type:'rect',x,y,w,h}
  // circle: {id,type:'circle',x,y,r}
  // ellipse: {id,type:'ellipse',cx,cy,rx,ry}
  // line: {id,type:'line',x1,y1,x2,y2}
  // poly: {id,type:'poly',points:[[x,y],...],closed:true|false}
  // path: {id,type:'path',d,bx,by,bw,bh} (store bbox for hit-test/highlight)
  // svg: {id,type:'svg',img,url,svgText,x,y,w,h,nw,nh}
  // svg: {id,type:'svg',img,url,svgText,x,y,w,h,nw,nh, angle?}
  // group: {id,type:'group',cx,cy,w,h,children:[shape,...], angle?}
  const shapes = [];
  let selectedIds = new Set();
  let clipboard = [];
  let pasteBump = 0; // increments to offset repeated pastes
  let nextGroupId = 1;

  function drawShapes() {
    drawCanvasBase();
    // draw shapes
    for (const s of shapes) {
      ctx.save();
      const fill = s.fill ?? '#4a90e2';
      const stroke = s.stroke ?? '#00000000';
      const strokeW = s.strokeWidth ?? 2;
      ctx.fillStyle = fill;
      ctx.strokeStyle = stroke;
      ctx.lineWidth = strokeW;
      if (s.type === 'rect') {
        const ang = (s.angle || 0) * Math.PI/180;
        if (ang) { const b = baseBounds(s); const cx = b.x + b.w/2, cy = b.y + b.h/2; ctx.save(); ctx.translate(cx,cy); ctx.rotate(ang); ctx.translate(-cx,-cy); }
        if (fill && fill !== 'none') ctx.fillRect(s.x, s.y, s.w, s.h);
        if (stroke && stroke !== 'none') ctx.strokeRect(s.x, s.y, s.w, s.h);
        if (ang) ctx.restore();
      } else if (s.type === 'circle') {
        const ang = (s.angle || 0) * Math.PI/180;
        if (ang) { const b = baseBounds(s); const cx = b.x + b.w/2, cy = b.y + b.h/2; ctx.save(); ctx.translate(cx,cy); ctx.rotate(ang); ctx.translate(-cx,-cy); }
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
        ctx.closePath();
        if (fill && fill !== 'none') ctx.fill();
        if (stroke && stroke !== 'none') ctx.stroke();
        if (ang) ctx.restore();
      } else if (s.type === 'ellipse') {
        const ang = (s.angle || 0) * Math.PI/180;
        if (ang) { const b = baseBounds(s); const cx = b.x + b.w/2, cy = b.y + b.h/2; ctx.save(); ctx.translate(cx,cy); ctx.rotate(ang); ctx.translate(-cx,-cy); }
        ctx.beginPath();
        ctx.ellipse(s.cx, s.cy, s.rx, s.ry, 0, 0, Math.PI * 2);
        ctx.closePath();
        if (fill && fill !== 'none') ctx.fill();
        if (stroke && stroke !== 'none') ctx.stroke();
        if (ang) ctx.restore();
      } else if (s.type === 'line') {
        const ang = (s.angle || 0) * Math.PI/180;
        if (ang) { const b = baseBounds(s); const cx = b.x + b.w/2, cy = b.y + b.h/2; ctx.save(); ctx.translate(cx,cy); ctx.rotate(ang); ctx.translate(-cx,-cy); }
        ctx.beginPath();
        ctx.moveTo(s.x1, s.y1);
        ctx.lineTo(s.x2, s.y2);
        if (stroke && stroke !== 'none') ctx.stroke();
        if (ang) ctx.restore();
      } else if (s.type === 'poly') {
        if (s.points.length) {
          const ang = (s.angle || 0) * Math.PI/180;
          if (ang) { const b = baseBounds(s); const cx = b.x + b.w/2, cy = b.y + b.h/2; ctx.save(); ctx.translate(cx,cy); ctx.rotate(ang); ctx.translate(-cx,-cy); }
          ctx.beginPath();
          ctx.moveTo(s.points[0][0], s.points[0][1]);
          for (let i = 1; i < s.points.length; i++) ctx.lineTo(s.points[i][0], s.points[i][1]);
          if (s.closed) {
            ctx.closePath();
            if (fill && fill !== 'none') ctx.fill();
          }
          if (stroke && stroke !== 'none') ctx.stroke();
          if (ang) ctx.restore();
        }
      } else if (s.type === 'path') {
        try {
          const ang = (s.angle || 0) * Math.PI/180;
          if (ang) { const b = baseBounds(s); const cx = b.x + b.w/2, cy = b.y + b.h/2; ctx.save(); ctx.translate(cx,cy); ctx.rotate(ang); ctx.translate(-cx,-cy); }
          const p = new Path2D(s.d);
          if (fill && fill !== 'none') ctx.fill(p);
          if (stroke && stroke !== 'none') ctx.stroke(p);
          if (ang) ctx.restore();
        } catch (_) {
          // fallback: draw bbox rect
          ctx.globalAlpha = 0.6;
          if (fill && fill !== 'none') ctx.fillRect(s.bx, s.by, s.bw, s.bh);
          if (stroke && stroke !== 'none') ctx.strokeRect(s.bx, s.by, s.bw, s.bh);
        }
      } else if (s.type === 'svg') {
        if (s.img && s.w > 0 && s.h > 0) {
          const ang = (s.angle || 0) * Math.PI/180;
          if (ang) { const b = baseBounds(s); const cx = b.x + b.w/2, cy = b.y + b.h/2; ctx.save(); ctx.translate(cx,cy); ctx.rotate(ang); ctx.translate(-cx,-cy); }
          ctx.drawImage(s.img, s.x, s.y, s.w, s.h);
          if (ang) ctx.restore();
        }
      } else if (s.type === 'group') {
        // Draw children with optional group rotation around center
        const ang = (s.angle || 0) * Math.PI/180;
        if (ang) { const cx = (s.cx !== undefined) ? s.cx : (s.gx + s.w/2); const cy = (s.cy !== undefined) ? s.cy : (s.gy + s.h/2); ctx.save(); ctx.translate(cx,cy); ctx.rotate(ang); ctx.translate(-cx,-cy); }
        for (const c of s.children) {
          // Temporarily draw each child (reuse same draw logic by inline duplication for speed)
          // Recursive groups are not handled for simplicity
          const cs = c;
          ctx.save();
          const fill = cs.fill ?? '#4a90e2';
          const stroke = cs.stroke ?? '#00000000';
          const strokeW = cs.strokeWidth ?? 2;
          ctx.fillStyle = fill;
          ctx.strokeStyle = stroke;
          ctx.lineWidth = strokeW;
          if (cs.type === 'rect') { const ang2=(cs.angle||0)*Math.PI/180; if (ang2){ const b=baseBounds(cs); const cx=b.x+b.w/2, cy=b.y+b.h/2; ctx.translate(cx,cy); ctx.rotate(ang2); ctx.translate(-cx,-cy); } if (fill && fill!=='none') ctx.fillRect(cs.x, cs.y, cs.w, cs.h); if (stroke && stroke!=='none') ctx.strokeRect(cs.x, cs.y, cs.w, cs.h); }
          else if (cs.type === 'circle') { const ang2=(cs.angle||0)*Math.PI/180; if (ang2){ const b=baseBounds(cs); const cx=b.x+b.w/2, cy=b.y+b.h/2; ctx.translate(cx,cy); ctx.rotate(ang2); ctx.translate(-cx,-cy); } ctx.beginPath(); ctx.arc(cs.x, cs.y, cs.r, 0, Math.PI*2); ctx.closePath(); if (fill && fill!=='none') ctx.fill(); if (stroke && stroke!=='none') ctx.stroke(); }
          else if (cs.type === 'ellipse') { const ang2=(cs.angle||0)*Math.PI/180; if (ang2){ const b=baseBounds(cs); const cx=b.x+b.w/2, cy=b.y+b.h/2; ctx.translate(cx,cy); ctx.rotate(ang2); ctx.translate(-cx,-cy); } ctx.beginPath(); ctx.ellipse(cs.cx, cs.cy, cs.rx, cs.ry, 0,0,Math.PI*2); ctx.closePath(); if (fill && fill!=='none') ctx.fill(); if (stroke && stroke!=='none') ctx.stroke(); }
          else if (cs.type === 'line') { const ang2=(cs.angle||0)*Math.PI/180; if (ang2){ const b=baseBounds(cs); const cx=b.x+b.w/2, cy=b.y+b.h/2; ctx.translate(cx,cy); ctx.rotate(ang2); ctx.translate(-cx,-cy); } ctx.beginPath(); ctx.moveTo(cs.x1, cs.y1); ctx.lineTo(cs.x2, cs.y2); if (stroke && stroke!=='none') ctx.stroke(); }
          else if (cs.type === 'poly') { if (cs.points.length){ const ang2=(cs.angle||0)*Math.PI/180; if (ang2){ const b=baseBounds(cs); const cx=b.x+b.w/2, cy=b.y+b.h/2; ctx.translate(cx,cy); ctx.rotate(ang2); ctx.translate(-cx,-cy); } ctx.beginPath(); ctx.moveTo(cs.points[0][0], cs.points[0][1]); for(let i=1;i<cs.points.length;i++) ctx.lineTo(cs.points[i][0], cs.points[i][1]); if (cs.closed){ ctx.closePath(); if (fill && fill!=='none') ctx.fill(); } if (stroke && stroke!=='none') ctx.stroke(); } }
          else if (cs.type === 'path') { try { const ang2=(cs.angle||0)*Math.PI/180; if (ang2){ const b=baseBounds(cs); const cx=b.x+b.w/2, cy=b.y+b.h/2; ctx.translate(cx,cy); ctx.rotate(ang2); ctx.translate(-cx,-cy); } const p = new Path2D(cs.d); if (fill && fill!=='none') ctx.fill(p); if (stroke && stroke!=='none') ctx.stroke(p); } catch(_) { ctx.globalAlpha = 0.6; if (fill && fill!=='none') ctx.fillRect(cs.bx, cs.by, cs.bw, cs.bh); if (stroke && stroke!=='none') ctx.strokeRect(cs.bx, cs.by, cs.bw, cs.bh); } }
          else if (cs.type === 'svg') { const ang2=(cs.angle||0)*Math.PI/180; if (ang2){ const b=baseBounds(cs); const cx=b.x+b.w/2, cy=b.y+b.h/2; ctx.translate(cx,cy); ctx.rotate(ang2); ctx.translate(-cx,-cy); } if (cs.img && cs.w>0 && cs.h>0) ctx.drawImage(cs.img, cs.x, cs.y, cs.w, cs.h); }
          ctx.restore();
        }
        if (ang) ctx.restore();
      }
      ctx.restore();
    }

    // selection outlines via overlay (DOM rectangles)
    overlay.innerHTML = '';
    handlesLayer.innerHTML = '';
    for (const s of shapes) {
      if (!selectedIds.has(s.id)) continue;
      // Prefer oriented outline: use base (unrotated) bounds and rotate the div by the shape's angle
      const base = baseBounds(s);
      const ang = (s.angle || 0);
      const border = document.createElement('div');
      border.style.position = 'absolute';
      border.style.left = base.x + 'px';
      border.style.top = base.y + 'px';
      border.style.width = base.w + 'px';
      border.style.height = base.h + 'px';
      border.style.outline = '2px solid rgba(255,200,0,0.9)';
      border.style.outlineOffset = '-2px';
      border.style.border = 'none';
      border.style.boxSizing = 'border-box';
      if (ang) { border.style.transformOrigin = '50% 50%'; border.style.transform = `rotate(${ang}deg)`; }
      overlay.appendChild(border);

      // Add interactive handles if single selection
      if (selectedIds.size === 1) {
        const hbox = document.createElement('div');
        hbox.style.position = 'absolute';
        hbox.style.left = base.x + 'px';
        hbox.style.top = base.y + 'px';
        hbox.style.width = base.w + 'px';
        hbox.style.height = base.h + 'px';
        if (ang) { hbox.style.transformOrigin = '50% 50%'; hbox.style.transform = `rotate(${ang}deg)`; }
        hbox.style.pointerEvents = 'none';
        const makeHandle = (lx, ty, cursor, type, corner) => {
          const hd = document.createElement('div');
          hd.dataset.handle = type;
          if (corner) hd.dataset.corner = corner;
          hd.style.position = 'absolute';
          hd.style.left = lx + 'px';
          hd.style.top = ty + 'px';
          hd.style.width = '12px';
          hd.style.height = '12px';
          hd.style.marginLeft = '-6px';
          hd.style.marginTop = '-6px';
          hd.style.background = type==='rotate' ? '#fff' : '#ffc800';
          hd.style.border = '2px solid #ffc800';
          hd.style.borderRadius = type==='rotate' ? '50%' : '2px';
          hd.style.boxSizing = 'border-box';
          hd.style.pointerEvents = 'auto';
          hd.style.cursor = cursor;
          hbox.appendChild(hd);
        };
        // Corner handles (proportional scale)
        makeHandle(0, 0, 'nwse-resize', 'scale', 'tl');
        makeHandle(base.w, 0, 'nesw-resize', 'scale', 'tr');
        makeHandle(base.w, base.h, 'nwse-resize', 'scale', 'br');
        makeHandle(0, base.h, 'nesw-resize', 'scale', 'bl');
        // Rotate handle centered above top side
        const rotY = -28; // above
        makeHandle(base.w/2, rotY, 'grab', 'rotate');
        handlesLayer.appendChild(hbox);
      }
    }
    // selection marquee (if any)
    if (selectionMarquee) {
      const { x, y, w, h } = selectionMarquee;
      const rect = document.createElement('div');
      rect.style.position = 'absolute';
      rect.style.left = Math.min(x, x + w) + 'px';
      rect.style.top = Math.min(y, y + h) + 'px';
      rect.style.width = Math.abs(w) + 'px';
      rect.style.height = Math.abs(h) + 'px';
      rect.style.border = '1px dashed rgba(0,150,255,0.9)';
      rect.style.background = 'rgba(0,150,255,0.1)';
      rect.style.boxSizing = 'border-box';
      overlay.appendChild(rect);
    }
  }

  // Transform application
  function applyTransform() {
    // Use translate then scale. Because translation is affected by scale, we compensate when updating pan.
    canvas.style.transform = `translate(${panX}px, ${panY}px) scale(${scaleValue}) translate(-50%, -50%)`;
    overlay.style.transform = `translate(${panX}px, ${panY}px) scale(${scaleValue}) translate(-50%, -50%)`;
    handlesLayer.style.transform = `translate(${panX}px, ${panY}px) scale(${scaleValue}) translate(-50%, -50%)`;
  }

  // Tool toggles
  function setActiveTool(t) {
    activeTool = t;
    toolSelect.style.background = t === 'select' ? '#666' : '';
    toolPan.style.background = t === 'pan' ? '#666' : '';
    if (t === 'pan') {
      wrap.style.cursor = 'grab';
    } else {
      wrap.style.cursor = 'default';
    }
  }

  toolSelect.addEventListener('click', () => setActiveTool('select'));
  toolPan.addEventListener('click', () => setActiveTool('pan'));
  toolCreate.addEventListener('click', () => openShapeModal());

  // Zoom slider
  zoomSlider.addEventListener('input', () => {
    const v = Number(zoomSlider.value);
    scaleValue = v;
    zoomLabel.textContent = `${Math.round(v * 100)}%`;
    applyTransform();
  });

  // Pan handling
  let dragging = false;
  let lastX = 0, lastY = 0;
  let movingShapes = false;
  let moveStartWorld = null;
  let moveInitialPositions = null; // array of {id, x, y}
  let selectionMarquee = null; // {x,y,w,h} in world px relative to canvas origin (top-left)

  let activeHandle = null; // track drag state for handles
  wrap.addEventListener('mousedown', (ev) => {
    if (activeHandle) return; // ignore while transforming via handle
    if (activeTool === 'pan') {
      dragging = true;
      wrap.style.cursor = 'grabbing';
      lastX = ev.clientX;
      lastY = ev.clientY;
      return;
    }

    if (activeTool === 'select') {
      const worldPt = clientToWorld(ev.clientX, ev.clientY);
      const hit = hitTest(worldPt.x, worldPt.y);
      const additive = ev.shiftKey || ev.ctrlKey || ev.metaKey;

      if (hit) {
        // manage selection set
        if (additive) {
          if (selectedIds.has(hit.id)) selectedIds.delete(hit.id); else selectedIds.add(hit.id);
        } else {
          if (!selectedIds.has(hit.id) || selectedIds.size > 1) {
            selectedIds = new Set([hit.id]);
          }
        }
        // start moving selected shapes
        movingShapes = true;
        moveStartWorld = worldPt;
        moveInitialPositions = Array.from(selectedIds).map(id => {
          const s = shapes.find(x => x.id === id);
          if (!s) return { id };
          if (s.type === 'rect') return { id, x: s.x, y: s.y };
          if (s.type === 'circle') return { id, x: s.x, y: s.y };
          if (s.type === 'ellipse') return { id, cx: s.cx, cy: s.cy };
          if (s.type === 'line') return { id, x1: s.x1, y1: s.y1, x2: s.x2, y2: s.y2 };
          if (s.type === 'poly') return { id, points: s.points.map(p => [...p]) };
          if (s.type === 'path') return { id, bx: s.bx, by: s.by, d: s.d };
          if (s.type === 'svg') return { id, x: s.x, y: s.y };
          if (s.type === 'group') {
            if (s.cx !== undefined) return { id, cx: s.cx, cy: s.cy, w: s.w, h: s.h, children: s.children.map(c => cloneShape(c)) };
            return { id, gx: s.gx, gy: s.gy, w: s.w, h: s.h, children: s.children.map(c => cloneShape(c)) };
          }
          return { id };
        });
        drawShapes();
      } else {
        // start selection marquee
        const local = worldPt;
        selectionMarquee = { x: local.x, y: local.y, w: 0, h: 0 };
        // If not additive, clear selection until mouseup applies selection
        if (!additive) selectedIds.clear();
        drawShapes();
      }
    }
  });
  window.addEventListener('mousemove', (ev) => {
    if (activeHandle) { handleDragMove(ev); return; }
    if (dragging && activeTool === 'pan') {
      const dx = ev.clientX - lastX;
      const dy = ev.clientY - lastY;
      panX += dx / scaleValue;
      panY += dy / scaleValue;
      lastX = ev.clientX;
      lastY = ev.clientY;
      applyTransform();
      return;
    }
    if (activeTool === 'select') {
      if (movingShapes && moveStartWorld) {
        const cur = clientToWorld(ev.clientX, ev.clientY);
        const dx = cur.x - moveStartWorld.x;
        const dy = cur.y - moveStartWorld.y;
        for (const p of moveInitialPositions || []) {
          const s = shapes.find(x => x.id === p.id);
          if (!s) continue;
          if (s.type === 'rect') { s.x = p.x + dx; s.y = p.y + dy; }
          else if (s.type === 'circle') { s.x = p.x + dx; s.y = p.y + dy; }
          else if (s.type === 'ellipse') { s.cx = p.cx + dx; s.cy = p.cy + dy; }
          else if (s.type === 'line') { s.x1 = p.x1 + dx; s.y1 = p.y1 + dy; s.x2 = p.x2 + dx; s.y2 = p.y2 + dy; }
          else if (s.type === 'poly') { s.points = p.points.map(([px,py]) => [px+dx, py+dy]); }
          else if (s.type === 'path') { s.bx = p.bx + dx; s.by = p.by + dy; s.d = translatePathD(p.d, dx, dy); }
          else if (s.type === 'svg') { s.x = p.x + dx; s.y = p.y + dy; }
          else if (s.type === 'group') {
            if (p.cx !== undefined) {
              s.cx = p.cx + dx; s.cy = p.cy + dy;
              for (let i = 0; i < p.children.length; i++) {
                const init = p.children[i];
                const child = s.children[i];
                overwriteShapePosition(child, init);
                translateShape(child, dx, dy);
              }
            } else {
              s.gx = p.gx + dx; s.gy = p.gy + dy;
              for (let i = 0; i < p.children.length; i++) {
                const init = p.children[i];
                const child = s.children[i];
                overwriteShapePosition(child, init);
                translateShape(child, dx, dy);
              }
            }
          }
        }
        drawShapes();
        return;
      }
      if (selectionMarquee) {
        const cur = clientToWorld(ev.clientX, ev.clientY);
        selectionMarquee.w = cur.x - selectionMarquee.x;
        selectionMarquee.h = cur.y - selectionMarquee.y;
        drawShapes();
        return;
      }
    }
  });
  window.addEventListener('mouseup', () => {
    if (activeHandle) { activeHandle = null; drawShapes(); return; }
    if (dragging && activeTool === 'pan') {
      dragging = false;
      wrap.style.cursor = activeTool === 'pan' ? 'grab' : 'default';
    }
    if (activeTool === 'select') {
      if (movingShapes) {
        movingShapes = false;
        moveStartWorld = null;
        moveInitialPositions = null;
      }
      if (selectionMarquee) {
        // apply selection
        const rect = normalizeRect(selectionMarquee);
        // If additive selection, add; else replace (already cleared earlier if not additive)
        const additive = false; // since modifiers aren't available here, keep additive false; handled during mousedown
        for (const s of shapes) {
          const sb = shapeBounds(s);
          if (rectsIntersect(rect, sb)) {
            selectedIds.add(s.id);
          }
        }
        selectionMarquee = null;
        drawShapes();
      }
    }
  });

  // Selection (placeholder). We'll map click to world coords and show a small marker.
  // (Removed old click marker logic; selection handled in mousedown/mousemove/mouseup)

  // initial transform and UI state
  zoomSlider.value = '1';
  zoomLabel.textContent = '100%';
  setActiveTool('select');
  applyTransform();
  drawShapes();

  // If in test-export mode (URL hash), auto-generate shapes and export then notify main
  if (location.hash === '#test-export') {
    // Create a rectangle and circle, then scale and rotate, then export SVG automatically
    const rect = { id: nextId++, type: 'rect', x: canvas.width/2 - 60, y: canvas.height/2 - 40, w: 120, h: 80 };
    const circ = { id: nextId++, type: 'circle', x: canvas.width/2 + 100, y: canvas.height/2 + 10, r: 40 };
    shapes.push(rect, circ);
    selectedIds = new Set([rect.id, circ.id]);
    // Apply transformations
    rect.angle = 30;
    // Scale circle to 150%
    circ.r = Math.round(circ.r * 1.5);
    drawShapes();
    const svg = buildSvgFromShapes();
    if (window.testAPI && window.testAPI.sendExportResult) {
      window.testAPI.sendExportResult(svg);
    }
  }

  // ---------- Keyboard shortcuts (Copy/Paste/Delete, cross-platform) ----------
  function isEditableTarget(t) {
    if (!t) return false;
    const tag = (t.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || t.isContentEditable) return true;
    return false;
  }
  function cloneShape(s) {
    if (s.type === 'rect') return { ...s, id: undefined };
    if (s.type === 'circle') return { ...s, id: undefined };
    if (s.type === 'ellipse') return { ...s, id: undefined };
    if (s.type === 'line') return { ...s, id: undefined };
    if (s.type === 'poly') return { ...s, id: undefined, points: s.points.map(p => [...p]) };
    if (s.type === 'path') return { ...s, id: undefined };
    if (s.type === 'svg') return { ...s, id: undefined };
    if (s.type === 'group') return { ...s, id: undefined, children: s.children.map(c => cloneShape(c)) };
    return { ...s, id: undefined };
  }
  function deleteSelected() {
    if (!selectedIds.size) return false;
    let idx = shapes.length;
    let changed = false;
    while (idx--) {
      if (selectedIds.has(shapes[idx].id)) { shapes.splice(idx, 1); changed = true; }
    }
    if (changed) { selectedIds.clear(); drawShapes(); }
    return changed;
  }
  function copySelected() {
    const sel = shapes.filter(s => selectedIds.has(s.id));
    if (!sel.length) return false;
    clipboard = sel.map(cloneShape);
    pasteBump = 0;
    return true;
  }
  function pasteClipboard() {
    if (!clipboard.length) return false;
    pasteBump += 1;
    const dx = 10 * pasteBump, dy = 10 * pasteBump; // cascade offset
    const newIds = [];
    for (const c of clipboard) {
      const s = cloneShape(c);
      s.id = nextId++;
      translateShape(s, dx, dy);
      shapes.push(s);
      newIds.push(s.id);
    }
    selectedIds = new Set(newIds);
    drawShapes();
    return true;
  }
  function cutSelected() {
    if (!copySelected()) return false;
    return deleteSelected();
  }
  window.addEventListener('keydown', (ev) => {
    if (isEditableTarget(ev.target)) return; // let inputs handle own shortcuts
    const accel = ev.metaKey || ev.ctrlKey;
    // Delete / Backspace
    if (!accel && (ev.key === 'Delete' || ev.key === 'Backspace')) {
      if (deleteSelected()) ev.preventDefault();
      return;
    }
    if (!accel) return;
    const k = ev.key.toLowerCase();
    if (k === 'c') { if (copySelected()) ev.preventDefault(); }
    else if (k === 'x') { if (cutSelected()) ev.preventDefault(); }
    else if (k === 'v') { if (pasteClipboard()) ev.preventDefault(); }
    else if (k === 'g' && !ev.shiftKey) { if (groupSelected()) ev.preventDefault(); }
    else if (k === 'g' && ev.shiftKey) { if (ungroupSelected()) ev.preventDefault(); }
    else if (k === 'r') { openRotateModal(); ev.preventDefault(); }
    else if (k === 's' && ev.shiftKey) { openScaleModal(); ev.preventDefault(); }
  });

  // ---------- Rotate Modal Logic ----------
  const rotateModal = document.getElementById('rotateModal');
  const rotateForm = document.getElementById('rotateForm');
  const rotateDegrees = document.getElementById('rotateDegrees');
  const rotateCancel = document.getElementById('rotateCancel');
  const rotateSummary = document.getElementById('rotateSummary');
  const toolRotate = document.getElementById('toolRotate');
  let rotateSnapshot = null;

  function openRotateModal() {
    if (!selectedIds.size) { alert('Select one or more shapes first.'); return; }
    rotateSnapshot = shapes.filter(s => selectedIds.has(s.id)).map(s => ({ id: s.id, angle: s.angle || 0 }));
    const sel = rotateSnapshot.length;
    rotateSummary.textContent = `Selected: ${sel} shape${sel>1?'s':''}`;
    let show = 0;
    if (sel === 1) show = rotateSnapshot[0].angle; else {
      const all = rotateSnapshot.map(r => r.angle);
      show = all.every(a => a === all[0]) ? all[0] : 0;
    }
    rotateDegrees.value = show;
    rotateModal.style.display = 'flex';
  }
  function closeRotateModal() { rotateModal.style.display = 'none'; }
  toolRotate && toolRotate.addEventListener('click', openRotateModal);
  rotateCancel && rotateCancel.addEventListener('click', () => {
    if (rotateSnapshot) {
      for (const snap of rotateSnapshot) { const s = shapes.find(x => x.id === snap.id); if (s) s.angle = snap.angle; }
      drawShapes();
    }
    closeRotateModal();
  });
  rotateDegrees && rotateDegrees.addEventListener('input', (ev) => {
    let deg = parseFloat(rotateDegrees.value || '0');
    if (ev.shiftKey) { deg = Math.round(deg / 15) * 15; rotateDegrees.value = deg; }
    for (const s of shapes) if (selectedIds.has(s.id)) s.angle = deg;
    drawShapes();
  });
  rotateForm && rotateForm.addEventListener('submit', (ev) => {
    ev.preventDefault();
    closeRotateModal();
  });
  // ---------- End Rotate Modal Logic ----------

  // ---------- Scale Modal Logic ----------
  const scaleModal = document.getElementById('scaleModal');
  const scaleForm = document.getElementById('scaleForm');
  const scalePercent = document.getElementById('scalePercent');
  const scaleCancel = document.getElementById('scaleCancel');
  const scaleSummary = document.getElementById('scaleSummary');
  const toolScale = document.getElementById('toolScale');
  let scaleSnapshot = null; // [{id, type, geom...}]

  function openScaleModal() {
    if (!selectedIds.size) { alert('Select one or more shapes first.'); return; }
    const selShapes = shapes.filter(s => selectedIds.has(s.id));
    scaleSnapshot = selShapes.map(s => snapshotShapeGeom(s));
    scaleSummary.textContent = `Selected: ${selShapes.length} shape${selShapes.length>1?'s':''}`;
    // Determine uniform scale percent if all same; else 100
    const percents = selShapes.map(s => currentScalePercent(s));
    const show = percents.every(p => p === percents[0]) ? percents[0] : 100;
    scalePercent.value = Math.round(show);
    scaleModal.style.display = 'flex';
  }
  function closeScaleModal() { scaleModal.style.display = 'none'; }
  toolScale && toolScale.addEventListener('click', openScaleModal);
  scaleCancel && scaleCancel.addEventListener('click', () => {
    // revert geometry
    if (scaleSnapshot) {
      for (const snap of scaleSnapshot) restoreShapeGeom(snap);
      drawShapes();
    }
    closeScaleModal();
  });
  scalePercent && scalePercent.addEventListener('input', (ev) => {
    let pct = parseFloat(scalePercent.value || '100');
    if (!(pct > 0)) pct = 1;
    if (ev.shiftKey) { pct = Math.round(pct / 5) * 5; scalePercent.value = pct; }
    const factor = pct / 100;
    if (scaleSnapshot) {
      for (const snap of scaleSnapshot) applyScaleFromSnapshot(snap, factor);
      drawShapes();
    }
  });
  scaleForm && scaleForm.addEventListener('submit', (ev) => {
    ev.preventDefault();
    // Geometry already scaled; just finalize
    closeScaleModal();
  });

  function snapshotShapeGeom(s) {
    if (s.type === 'rect') return { id: s.id, type: s.type, cx: s.x + s.w/2, cy: s.y + s.h/2, w: s.w, h: s.h };
    if (s.type === 'circle') return { id: s.id, type: s.type, x: s.x, y: s.y, r: s.r };
    if (s.type === 'ellipse') return { id: s.id, type: s.type, cx: s.cx, cy: s.cy, rx: s.rx, ry: s.ry };
    if (s.type === 'line') { const cx = (s.x1 + s.x2)/2, cy = (s.y1 + s.y2)/2; return { id: s.id, type: s.type, cx, cy, x1: s.x1, y1: s.y1, x2: s.x2, y2: s.y2 }; }
    if (s.type === 'poly') { const b = baseBounds(s); const cx = b.x + b.w/2, cy = b.y + b.h/2; return { id: s.id, type: s.type, cx, cy, points: s.points.map(p => [...p]) }; }
    if (s.type === 'path') { const b = baseBounds(s); const cx = b.x + b.w/2, cy = b.y + b.h/2; return { id: s.id, type: s.type, cx, cy, d: s.d, bx: s.bx, by: s.by, bw: s.bw, bh: s.bh }; }
    if (s.type === 'svg') return { id: s.id, type: s.type, cx: s.x + s.w/2, cy: s.y + s.h/2, w: s.w, h: s.h };
    if (s.type === 'group') { const cx = (s.cx!==undefined)?s.cx:(s.gx + s.w/2); const cy = (s.cy!==undefined)?s.cy:(s.gy + s.h/2); return { id: s.id, type: s.type, cx, cy, children: s.children.map(c => snapshotShapeGeom(c)) }; }
    return { id: s.id, type: s.type };
  }
  function currentScalePercent(s) {
    // Without stored original, treat current as 100%
    return 100;
  }
  function restoreShapeGeom(snap) {
    const s = shapes.find(x => x.id === snap.id);
    if (!s) return;
    if (snap.type === 'rect') { s.w = snap.w; s.h = snap.h; s.x = snap.cx - s.w/2; s.y = snap.cy - s.h/2; }
    else if (snap.type === 'circle') { s.r = snap.r; s.x = snap.x; s.y = snap.y; }
    else if (snap.type === 'ellipse') { s.rx = snap.rx; s.ry = snap.ry; s.cx = snap.cx; s.cy = snap.cy; }
    else if (snap.type === 'line') { s.x1 = snap.x1; s.y1 = snap.y1; s.x2 = snap.x2; s.y2 = snap.y2; }
    else if (snap.type === 'poly') { s.points = snap.points.map(p=>[...p]); }
    else if (snap.type === 'path') { s.d = snap.d; s.bx = snap.bx; s.by = snap.by; s.bw = snap.bw; s.bh = snap.bh; }
    else if (snap.type === 'svg') { s.w = snap.w; s.h = snap.h; s.x = snap.cx - s.w/2; s.y = snap.cy - s.h/2; }
    else if (snap.type === 'group') {
      const sGroup = s;
      for (let i=0;i<snap.children.length;i++) restoreShapeGeom(snap.children[i]);
      // recompute group bounds from children
      const b = recomputeGroupBounds(sGroup);
      sGroup.w = b.w; sGroup.h = b.h; if (sGroup.cx!==undefined){ sGroup.cx = snap.cx; sGroup.cy = snap.cy; }
    }
  }
  function applyScaleFromSnapshot(snap, factor) {
    const s = shapes.find(x => x.id === snap.id);
    if (!s) return;
    const f = Math.max(0.01, factor);
    if (snap.type === 'rect') { s.w = snap.w * f; s.h = snap.h * f; s.x = snap.cx - s.w/2; s.y = snap.cy - s.h/2; }
    else if (snap.type === 'circle') { s.r = Math.max(1, snap.r * f); }
    else if (snap.type === 'ellipse') { s.rx = snap.rx * f; s.ry = snap.ry * f; }
    else if (snap.type === 'line') { const cx = snap.cx, cy = snap.cy; s.x1 = cx + (snap.x1 - cx)*f; s.y1 = cy + (snap.y1 - cy)*f; s.x2 = cx + (snap.x2 - cx)*f; s.y2 = cy + (snap.y2 - cy)*f; }
    else if (snap.type === 'poly') { const cx = snap.cx, cy = snap.cy; s.points = snap.points.map(([px,py]) => [cx + (px - cx)*f, cy + (py - cy)*f]); }
    else if (snap.type === 'path') { // approximate: scale bbox & skip path commands
      const cx = snap.cx, cy = snap.cy; s.bw = snap.bw * f; s.bh = snap.bh * f; s.bx = cx - s.bw/2; s.by = cy - s.bh/2; }
    else if (snap.type === 'svg') { s.w = snap.w * f; s.h = snap.h * f; s.x = snap.cx - s.w/2; s.y = snap.cy - s.h/2; }
    else if (snap.type === 'group') {
      const cx = snap.cx, cy = snap.cy;
      // scale children
      for (let i=0;i<snap.children.length;i++) {
        const childSnap = snap.children[i];
        applyScaleFromSnapshot(childSnap, f);
      }
      // after scaling, recompute group bounds
      const b = recomputeGroupBounds(s);
      s.w = b.w; s.h = b.h;
      if (s.cx!==undefined){ s.cx = cx; s.cy = cy; }
    }
  }
  function recomputeGroupBounds(g) {
    let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity;
    for (const c of g.children) { const b = baseBounds(c); if (b.x<minX) minX=b.x; if (b.y<minY) minY=b.y; if (b.x+b.w>maxX) maxX=b.x+b.w; if (b.y+b.h>maxY) maxY=b.y+b.h; }
    if (!Number.isFinite(minX)) return { x:0,y:0,w:0,h:0 };
    return { x:minX,y:minY,w:maxX-minX,h:maxY-minY };
  }
  // ---------- End Scale Modal Logic ----------

  // ---------- Interactive Drag Handles Logic ----------
  function getSingleSelection() {
    if (selectedIds.size !== 1) return null;
    return shapes.find(s => selectedIds.has(s.id));
  }
  handlesLayer.addEventListener('mousedown', (ev) => {
    const target = ev.target;
    if (!(target && target.dataset && target.dataset.handle)) return;
    const s = getSingleSelection();
    if (!s) return;
    ev.preventDefault(); ev.stopPropagation();
    const base = baseBounds(s);
    const cx = base.x + base.w/2;
    const cy = base.y + base.h/2;
    const ang = s.angle || 0;
    if (target.dataset.handle === 'scale') {
      const corner = target.dataset.corner;
      const vi = { x: (corner==='tr'||corner==='br')? base.w/2 : -base.w/2, y: (corner==='bl'||corner==='br')? base.h/2 : -base.h/2 };
      const viLen = Math.hypot(vi.x, vi.y) || 1;
      activeHandle = { mode:'scale', cx, cy, ang, vi, viLen, snapshot: [snapshotShapeGeom(s)] };
      handleDragMove(ev); // apply initial zero movement to set baseline
    } else if (target.dataset.handle === 'rotate') {
      const wp = clientToWorld(ev.clientX, ev.clientY);
      const startAng = Math.atan2(wp.y - cy, wp.x - cx);
      activeHandle = { mode:'rotate', cx, cy, angStartDeg: ang, startAngleRad: startAng, snapshotAngle: (s.angle||0) };
    }
  });
  function worldToLocal(x, y, cx, cy, angDeg) {
    const a = (-angDeg) * Math.PI/180;
    const dx = x - cx, dy = y - cy;
    return { x: cx + dx*Math.cos(a) - dy*Math.sin(a), y: cy + dx*Math.sin(a) + dy*Math.cos(a) };
  }
  function handleDragMove(ev) {
    if (!activeHandle) return;
    const s = getSingleSelection(); if (!s) return;
    const wp = clientToWorld(ev.clientX, ev.clientY);
    if (activeHandle.mode === 'scale') {
      const { cx, cy, ang, vi, viLen, snapshot } = activeHandle;
      const lp = worldToLocal(wp.x, wp.y, cx, cy, ang);
      const v = { x: lp.x - cx, y: lp.y - cy };
      let f = (v.x*vi.x + v.y*vi.y) / (viLen*viLen);
      if (!(f > 0)) f = 0.01;
      if (ev.shiftKey) f = Math.max(0.01, Math.round(f / 0.05) * 0.05);
      // Apply proportional scale about center using snapshot
      for (const snap of snapshot) applyScaleFromSnapshot(snap, f);
      drawShapes();
    } else if (activeHandle.mode === 'rotate') {
      const { cx, cy, startAngleRad, snapshotAngle } = activeHandle;
      const nowRad = Math.atan2(wp.y - cy, wp.x - cx);
      let deltaDeg = (nowRad - startAngleRad) * 180/Math.PI;
      if (ev.shiftKey) deltaDeg = Math.round(deltaDeg / 15) * 15;
      s.angle = snapshotAngle + deltaDeg;
      drawShapes();
    }
  }
  // ---------- End Interactive Drag Handles Logic ----------

  // Hook menu events for group/ungroup
  if (window.electronAPI) {
    window.electronAPI.onGroupShapes(() => groupSelected());
    window.electronAPI.onUngroupShapes(() => ungroupSelected());
  }

  // ---------- Group / Ungroup ----------
  function groupSelected() {
    const sel = shapes.filter(s => selectedIds.has(s.id));
    if (sel.length <= 1) { alert('Select two or more shapes to group.'); return false; }
    // Create a group shape containing the selected items; remove originals from root
    const members = sel.map(s => s);
    // Compute group bbox
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const m of members) {
      const b = shapeBounds(m);
      minX = Math.min(minX, b.x); minY = Math.min(minY, b.y);
      maxX = Math.max(maxX, b.x + b.w); maxY = Math.max(maxY, b.y + b.h);
    }
  const gw = maxX - minX;
  const gh = maxY - minY;
  const cx = minX + gw / 2;
  const cy = minY + gh / 2;
  const group = { id: nextId++, type: 'group', cx, cy, w: gw, h: gh, children: members };
    // Remove members from shapes
    for (let i = shapes.length - 1; i >= 0; i--) {
      if (selectedIds.has(shapes[i].id)) shapes.splice(i, 1);
    }
    // Add group
    shapes.push(group);
    selectedIds = new Set([group.id]);
    drawShapes();
    return true;
  }

  function ungroupSelected() {
    const sel = shapes.filter(s => selectedIds.has(s.id) && s.type === 'group');
    if (!sel.length) { alert('Select a group to ungroup.'); return false; }
    let newIds = [];
    for (const g of sel) {
      // Move children back to root; maintain their absolute positions (already absolute)
      for (const child of g.children || []) { shapes.push(child); newIds.push(child.id); }
      // Remove group
      const idx = shapes.findIndex(x => x.id === g.id);
      if (idx >= 0) shapes.splice(idx, 1);
    }
    selectedIds = new Set(newIds);
    drawShapes();
    return true;
  }

  // ---------- Helpers ----------
  function clientToWorld(clientX, clientY) {
    const rect = wrap.getBoundingClientRect();
    const cx = clientX - rect.left - rect.width / 2;
    const cy = clientY - rect.top - rect.height / 2;
    const worldX = (cx / scaleValue) - panX + (canvas.width / 2);
    const worldY = (cy / scaleValue) - panY + (canvas.height / 2);
    return { x: worldX, y: worldY };
  }

  function hitTest(x, y) {
    for (let i = shapes.length - 1; i >= 0; i--) {
      const s = shapes[i];
      // account for rotation by inverse-transforming the test point into the shape's local (unrotated) space
      let tx = x, ty = y;
      const angDeg = s.angle || 0;
      if (angDeg) {
        const b = baseBounds(s);
        const cx = b.x + b.w/2, cy = b.y + b.h/2;
        const a = -angDeg * Math.PI/180;
        const dx = x - cx, dy = y - cy;
        tx = cx + dx * Math.cos(a) - dy * Math.sin(a);
        ty = cy + dx * Math.sin(a) + dy * Math.cos(a);
      }
      if (s.type === 'rect') {
        if (tx >= s.x && tx <= s.x + s.w && ty >= s.y && ty <= s.y + s.h) return s;
      } else if (s.type === 'circle') {
        const dx = tx - s.x, dy = ty - s.y;
        if (dx*dx + dy*dy <= s.r*s.r) return s;
      } else if (s.type === 'ellipse') {
        const dx = (tx - s.cx) / s.rx, dy = (ty - s.cy) / s.ry;
        if (dx*dx + dy*dy <= 1) return s;
      } else if (s.type === 'line') {
        // distance from point to segment
        const dist = pointToSegmentDistance(tx, ty, s.x1, s.y1, s.x2, s.y2);
        if (dist <= 4) return s; // tolerance
      } else if (s.type === 'poly') {
        if (pointInPolygon(tx, ty, s.points)) return s;
      } else if (s.type === 'path') {
        // crude bbox test first
        if (tx >= s.bx && tx <= s.bx + s.bw && ty >= s.by && ty <= s.by + s.bh) return s;
      } else if (s.type === 'svg') {
        if (tx >= s.x && tx <= s.x + s.w && ty >= s.y && ty <= s.y + s.h) return s;
      } else if (s.type === 'group') {
        // test against unrotated group bbox
        const gb = baseBounds(s);
        if (tx >= gb.x && tx <= gb.x + gb.w && ty >= gb.y && ty <= gb.y + gb.h) return s;
      }
    }
    return null;
  }

  function baseBounds(s) {
    if (s.type === 'rect') return { x: s.x, y: s.y, w: s.w, h: s.h };
    if (s.type === 'circle') return { x: s.x - s.r, y: s.y - s.r, w: s.r*2, h: s.r*2 };
    if (s.type === 'ellipse') return { x: s.cx - s.rx, y: s.cy - s.ry, w: s.rx*2, h: s.ry*2 };
    if (s.type === 'line') return { x: Math.min(s.x1,s.x2), y: Math.min(s.y1,s.y2), w: Math.max(2,Math.abs(s.x2-s.x1)), h: Math.max(2,Math.abs(s.y2-s.y1)) };
    if (s.type === 'poly') {
      let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity; for (const [px,py] of s.points){ if(px<minX)minX=px; if(py<minY)minY=py; if(px>maxX)maxX=px; if(py>maxY)maxY=py; }
      return { x:minX,y:minY,w:maxX-minX,h:maxY-minY };
    }
    if (s.type === 'path') return { x:s.bx,y:s.by,w:s.bw,h:s.bh };
    if (s.type === 'group') { const x = (s.cx !== undefined) ? (s.cx - s.w/2) : s.gx; const y = (s.cy !== undefined) ? (s.cy - s.h/2) : s.gy; return { x, y, w: s.w, h: s.h }; }
    if (s.type === 'svg') return { x:s.x, y:s.y, w:s.w, h:s.h };
    return { x:0,y:0,w:0,h:0 };
  }

  function shapeBounds(s) {
    const b = baseBounds(s);
    const ang = (s.angle || 0) * Math.PI/180;
    if (!ang) return b;
    const cx = b.x + b.w/2, cy = b.y + b.h/2;
    const corners = [
      {x:b.x, y:b.y},
      {x:b.x + b.w, y:b.y},
      {x:b.x + b.w, y:b.y + b.h},
      {x:b.x, y:b.y + b.h}
    ].map(p => rotatePoint(p.x, p.y, cx, cy, ang));
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const p of corners) { if (p.x < minX) minX = p.x; if (p.y < minY) minY = p.y; if (p.x > maxX) maxX = p.x; if (p.y > maxY) maxY = p.y; }
    return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
  }

  function rectsIntersect(a, b) {
    return !(a.x + a.w < b.x || b.x + b.w < a.x || a.y + a.h < b.y || b.y + b.h < a.y);
  }

  function normalizeRect(r) {
    const x = Math.min(r.x, r.x + r.w);
    const y = Math.min(r.y, r.y + r.h);
    const w = Math.abs(r.w);
    const h = Math.abs(r.h);
    return { x, y, w, h };
  }

  // ---------- Create Shape Modal ----------
  const shapeModal = document.getElementById('shapeModal');
  const shapeForm = document.getElementById('shapeForm');
  const shapeType = document.getElementById('shapeType');
  const rectInputs = document.getElementById('rectInputs');
  const circleInputs = document.getElementById('circleInputs');
  const rectW = document.getElementById('rectW');
  const rectH = document.getElementById('rectH');
  const circleR = document.getElementById('circleR');
  const shapeCancel = document.getElementById('shapeCancel');

  function openShapeModal() {
    shapeModal.style.display = 'flex';
    shapeType.value = 'rect';
    rectInputs.style.display = 'block';
    circleInputs.style.display = 'none';
  }
  function closeShapeModal() {
    shapeModal.style.display = 'none';
  }
  shapeCancel.addEventListener('click', closeShapeModal);
  shapeType.addEventListener('change', () => {
    const t = shapeType.value;
    rectInputs.style.display = t === 'rect' ? 'block' : 'none';
    circleInputs.style.display = t === 'circle' ? 'block' : 'none';
  });

  shapeForm.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const t = shapeType.value;
    if (t === 'rect') {
      const wUnits = Number(rectW.value);
      const hUnits = Number(rectH.value);
      if (!(wUnits > 0 && hUnits > 0)) return;
      const wPx = wUnits * BASE_PPU;
      const hPx = hUnits * BASE_PPU;
      const s = {
        id: nextId++,
        type: 'rect',
        x: canvas.width / 2 - wPx / 2,
        y: canvas.height / 2 - hPx / 2,
        w: wPx,
        h: hPx
      };
      shapes.push(s);
      selectedIds = new Set([s.id]);
    } else if (t === 'circle') {
      const rUnits = Number(circleR.value);
      if (!(rUnits > 0)) return;
      const rPx = rUnits * BASE_PPU;
      const s = {
        id: nextId++,
        type: 'circle',
        x: canvas.width / 2,
        y: canvas.height / 2,
        r: rPx
      };
      shapes.push(s);
      selectedIds = new Set([s.id]);
    }
    closeShapeModal();
    drawShapes();
  });

  // ---------- SVG Import Handling (simplified) ----------
  // Draw the entire SVG as a single image, scale to fit, keep selection highlight
  window.electronAPI.onImportSvg(({ svg }) => {
    try {
      // Create a blob URL so Image can load it safely
      const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const img = new Image();
      img.onload = () => {
        try {
          const natW = img.naturalWidth || img.width;
          const natH = img.naturalHeight || img.height;
          if (!(natW > 0 && natH > 0)) throw new Error('Invalid SVG dimensions');

          // Scale to fit within canvas with 90% margin (only scale down)
          const margin = 0.9;
          const scale = Math.min((canvas.width * margin) / natW, (canvas.height * margin) / natH, 1);
          const drawW = Math.max(1, natW * scale);
          const drawH = Math.max(1, natH * scale);
          const x = (canvas.width - drawW) / 2;
          const y = (canvas.height - drawH) / 2;

          const s = { id: nextId++, type: 'svg', img, url, svgText: svg, x, y, w: drawW, h: drawH, nw: natW, nh: natH };
          shapes.push(s);
          selectedIds = new Set([s.id]);
          drawShapes();
        } catch (err) {
          URL.revokeObjectURL(url);
          alert('Failed to place SVG: ' + (err && err.message ? err.message : err));
        }
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        alert('Failed to load SVG image');
      };
      img.src = url;
    } catch (e) {
      alert('Failed to import SVG: ' + e.message);
    }
  });

  // Geometry helpers
  function pointToSegmentDistance(px, py, x1, y1, x2, y2) {
    const dx = x2 - x1, dy = y2 - y1;
    const len2 = dx*dx + dy*dy;
    if (len2 === 0) return Math.hypot(px - x1, py - y1);
    let t = ((px - x1)*dx + (py - y1)*dy) / len2;
    t = Math.max(0, Math.min(1, t));
    const sx = x1 + t*dx, sy = y1 + t*dy;
    return Math.hypot(px - sx, py - sy);
  }
  function pointInPolygon(px, py, pts) {
    let inside = false;
    for (let i=0,j=pts.length-1; i<pts.length; j=i++) {
      const xi = pts[i][0], yi = pts[i][1];
      const xj = pts[j][0], yj = pts[j][1];
      const intersect = ((yi>py)!==(yj>py)) && (px < (xj - xi)*(py - yi)/(yj - yi + 1e-12) + xi);
      if (intersect) inside = !inside;
    }
    return inside;
  }
  function translatePathD(d, offX, offY) {
    // naive translation: add offset to coordinate pairs; only works for absolute commands
    return d.replace(/([MLCQAZ])([^MLCQAZ]*)/gi, (full, cmd, coords) => {
      if (/^[Zz]$/.test(cmd)) return cmd; // close path
      const numbers = coords.trim().split(/[,\s]+/).filter(Boolean).map(v => parseFloat(v));
      if (!numbers.length) return cmd + coords;
      // Pairwise translate x,y
      for (let i=0; i<numbers.length; i+=2) {
        numbers[i] += offX; if (numbers[i+1] !== undefined) numbers[i+1] += offY;
      }
      return cmd + ' ' + numbers.join(' ');
    });
  }
  function rotatePoint(x, y, cx, cy, ang) {
    const dx = x - cx, dy = y - cy;
    return { x: cx + dx * Math.cos(ang) - dy * Math.sin(ang), y: cy + dx * Math.sin(ang) + dy * Math.cos(ang) };
  }

  // ---------- SVG Export Handling ----------
  // When main asks for SVG, serialize current shapes to a simple SVG and ask main to write it
  window.electronAPI.onRequestSvgExport(async ({ path, isSaveAs }) => {
    try {
      const svg = buildSvgFromShapes();
      await window.fileAPI.writeSvgFile(svg, path);
    } catch (e) {
      alert('Failed to save SVG: ' + (e && e.message ? e.message : e));
    }
  });

  // Bridge window message from test-export to main via ipcRenderer (exposed indirectly?)
  // No-op message listener removed (test uses testAPI IPC)

  function buildSvgFromShapes() {
    // Build an SVG covering the canvas size; units in px
    const header = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${canvas.width}" height="${canvas.height}" viewBox="0 0 ${canvas.width} ${canvas.height}">`;
    const items = [];
    for (const s of shapes) {
      const fill = s.fill ?? '#4a90e2';
      const stroke = s.stroke ?? 'none';
      const sw = s.strokeWidth ?? 2;
      if (s.type === 'rect') {
        const cx = s.x + s.w/2, cy = s.y + s.h/2; const rot = s.angle?` transform="rotate(${s.angle} ${cx} ${cy})"`:'';
        items.push(`<rect x="${s.x}" y="${s.y}" width="${s.w}" height="${s.h}" fill="${fill}"${stroke!=='none'?` stroke="${stroke}" stroke-width="${sw}"`:''}${rot} />`);
      } else if (s.type === 'circle') {
        items.push(`<circle cx="${s.x}" cy="${s.y}" r="${s.r}" fill="${fill}"${stroke!=='none'?` stroke="${stroke}" stroke-width="${sw}"`:''} />`);
      } else if (s.type === 'ellipse') {
        const rot = s.angle?` transform="rotate(${s.angle} ${s.cx} ${s.cy})"`:'';
        items.push(`<ellipse cx="${s.cx}" cy="${s.cy}" rx="${s.rx}" ry="${s.ry}" fill="${fill}"${stroke!=='none'?` stroke="${s.stroke||stroke}" stroke-width="${sw}"`:''}${rot} />`);
      } else if (s.type === 'line') {
        items.push(`<line x1="${s.x1}" y1="${s.y1}" x2="${s.x2}" y2="${s.y2}" stroke="${stroke!=='none'?stroke:'#4a90e2'}" stroke-width="${sw}" />`);
      } else if (s.type === 'poly') {
        const pts = s.points.map(p => p.join(',')).join(' ');
        if (s.closed) items.push(`<polygon points="${pts}" fill="${fill}"${stroke!=='none'?` stroke="${stroke}" stroke-width="${sw}"`:''} />`);
        else items.push(`<polyline points="${pts}" fill="none" stroke="${stroke!=='none'?stroke:'#4a90e2'}" stroke-width="${sw}" />`);
      } else if (s.type === 'path') {
        items.push(`<path d="${s.d}" fill="${fill}"${stroke!=='none'?` stroke="${stroke}" stroke-width="${sw}"`:''} />`);
      } else if (s.type === 'svg') {
        // Embed original SVG as an <image> so export preserves what you see
        const data = 'data:image/svg+xml;utf8,' + encodeURIComponent(s.svgText);
        const cx = s.x + s.w/2, cy = s.y + s.h/2; const rot = s.angle?` transform="rotate(${s.angle} ${cx} ${cy})"`:'';
        items.push(`<image x="${s.x}" y="${s.y}" width="${s.w}" height="${s.h}" href="${data}"${rot} />`);
      } else if (s.type === 'group') {
        const cxg = (s.cx !== undefined) ? s.cx : (s.gx + s.w/2);
        const cyg = (s.cy !== undefined) ? s.cy : (s.gy + s.h/2);
        const wrapStart = s.angle?`<g transform="rotate(${s.angle} ${cxg} ${cyg})">`:'';
        if (wrapStart) items.push(wrapStart);
        for (const c of s.children) {
          const cf = c.fill ?? '#4a90e2';
          const cs = c.stroke ?? 'none';
          const csw = c.strokeWidth ?? 2;
          if (c.type === 'rect') { const cxc = c.x + c.w/2, cyc = c.y + c.h/2; const rotc = c.angle?` transform="rotate(${c.angle} ${cxc} ${cyc})"`:''; items.push(`<rect x="${c.x}" y="${c.y}" width="${c.w}" height="${c.h}" fill="${cf}"${cs!=='none'?` stroke="${cs}" stroke-width="${csw}"`:''}${rotc} />`); }
          else if (c.type === 'circle') items.push(`<circle cx="${c.x}" cy="${c.y}" r="${c.r}" fill="${cf}"${cs!=='none'?` stroke="${cs}" stroke-width="${csw}"`:''} />`);
          else if (c.type === 'ellipse') { const rotc = c.angle?` transform="rotate(${c.angle} ${c.cx} ${c.cy})"`:''; items.push(`<ellipse cx="${c.cx}" cy="${c.cy}" rx="${c.rx}" ry="${c.ry}" fill="${cf}"${cs!=='none'?` stroke="${cs}" stroke-width="${csw}"`:''}${rotc} />`); }
          else if (c.type === 'line') items.push(`<line x1="${c.x1}" y1="${c.y1}" x2="${c.x2}" y2="${c.y2}" stroke="${cs!=='none'?cs:'#4a90e2'}" stroke-width="${csw}" />`);
          else if (c.type === 'poly') { const pts = c.points.map(p => p.join(',')).join(' '); if (c.closed) items.push(`<polygon points="${pts}" fill="${cf}"${cs!=='none'?` stroke="${cs}" stroke-width="${csw}"`:''} />`); else items.push(`<polyline points="${pts}" fill="none" stroke="${cs!=='none'?cs:'#4a90e2'}" stroke-width="${csw}" />`); }
          else if (c.type === 'path') items.push(`<path d="${c.d}" fill="${cf}"${cs!=='none'?` stroke="${cs}" stroke-width="${csw}"`:''} />`);
          else if (c.type === 'svg') { const dataC = 'data:image/svg+xml;utf8,' + encodeURIComponent(c.svgText); const cxc = c.x + c.w/2, cyc = c.y + c.h/2; const rotc = c.angle?` transform=\"rotate(${c.angle} ${cxc} ${cyc})\"`:''; items.push(`<image x="${c.x}" y="${c.y}" width="${c.w}" height="${c.h}" href="${dataC}"${rotc} />`); }
        }
        if (wrapStart) items.push('</g>');
      }
    }
    const footer = '</svg>';
    return header + items.join('') + footer;
  }

  // ---------- Arrange Shapes Modal Logic ----------
  const arrangeModal = document.getElementById('arrangeModal');
  const arrangeForm = document.getElementById('arrangeForm');
  const arrangeCancel = document.getElementById('arrangeCancel');
  function openArrange() { arrangeModal.style.display = 'flex'; }
  function closeArrange() { arrangeModal.style.display = 'none'; }
  if (window.electronAPI && window.electronAPI.onOpenArrangeDialog) {
    window.electronAPI.onOpenArrangeDialog(() => {
      // Only open if something is selected (otherwise nothing to arrange)
      if (!selectedIds.size) { alert('Select one or more shapes to arrange first.'); return; }
      openArrange();
    });
  }
  arrangeCancel && arrangeCancel.addEventListener('click', closeArrange);
  arrangeForm && arrangeForm.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const hSpacingVal = parseFloat(document.getElementById('hSpacing').value || '0');
    const vSpacingVal = parseFloat(document.getElementById('vSpacing').value || '0');
    const units = arrangeForm.elements['spacingUnits'].value; // 'imperial' or 'metric'
    const allowRotate = document.getElementById('allowRotate').checked;
    const allowNesting = document.getElementById('allowNesting').checked;
    if (hSpacingVal < 0 || vSpacingVal < 0) { alert('Spacing must be >= 0'); return; }

    // Convert entered spacing to canvas base units (inches). Canvas is in inches (conceptually) * BASE_PPU px.
    // mm -> inches: divide by 25.4
    const hInches = units === 'metric' ? (hSpacingVal / 25.4) : hSpacingVal;
    const vInches = units === 'metric' ? (vSpacingVal / 25.4) : vSpacingVal;
    const hPx = hInches * BASE_PPU;
    const vPx = vInches * BASE_PPU;

    // Gather selected shapes (clone references)
    const sel = shapes.filter(s => selectedIds.has(s.id));
    if (!sel.length) { closeArrange(); return; }
    // Sort by existing top-left so arrangement is predictable
    sel.sort((a,b) => {
      const A = shapeBounds(a); const B = shapeBounds(b);
      if (A.y === B.y) return A.x - B.x; return A.y - B.y;
    });
    // Compute each shape's bounding box (width/height) for layout footprint
    const boxes = sel.map(s => ({ s, b: shapeBounds(s) }));

    // Optional rotation pass: If allowed, rotate shapes whose rotated footprint reduces area (for rect / svg / ellipse approximated) to better fit.
    if (allowRotate) {
      for (const entry of boxes) {
        const { s, b } = entry;
        // Only rotate shapes with distinct width/height and without existing rotation state
        const w = b.w, h = b.h;
        if (w > h * 1.15) {
          // rotate 90 degrees around center for better packing if much wider than tall
          rotateShape90(s, b);
          entry.b = shapeBounds(s); // update bbox after rotation
        }
      }
    }
    const count = boxes.length;
    // Choose number of columns ~ sqrt(count)
    const cols = Math.max(1, Math.round(Math.sqrt(count)));
    const rows = Math.ceil(count / cols);
    // Starting point: top-left of current selection region
    let minX = Infinity, minY = Infinity;
    for (const { b } of boxes) { if (b.x < minX) minX = b.x; if (b.y < minY) minY = b.y; }

    // If nesting allowed we attempt a simple shelf packing: place shapes in a line until width exceeded, then new row; within a row, if a gap large enough appears (> next shape width + hPx) we shift the shape backward into gap.
    // (Simplified heuristic; real nesting/polygon packing is more complex.)

    // Sort again after potential rotation by height then width for better packing
    boxes.sort((a,b) => (a.b.h - b.b.h) || (a.b.w - b.b.w));

    // Determine shelf width as selection bounding width pre-arrangement (or canvas width if larger)
    const selectionWidth = (() => {
      let min = Infinity, max = -Infinity; for (const {b} of boxes){ if (b.x < min) min = b.x; if (b.x + b.w > max) max = b.x + b.w; }
      return Math.min(canvas.width, (max - min) || canvas.width);
    })();

    // We'll build positions list
    const placements = [];
    let shelfY = minY;
    let shelfHeight = 0;
    let shelfX = minX;
    for (const entry of boxes) {
      const { b } = entry;
      if (allowNesting) {
        // If it doesn't fit in current shelf, wrap
        if (shelfX !== minX && shelfX + b.w > minX + selectionWidth) {
          shelfY += shelfHeight + vPx;
          shelfX = minX;
          shelfHeight = 0;
        }
        // Place
        placements.push({ entry, x: shelfX, y: shelfY });
        shelfX += b.w + hPx;
        shelfHeight = Math.max(shelfHeight, b.h);
      }
    }

    if (!allowNesting) {
      // fallback to simple grid (previous logic)
      const count = boxes.length;
      const cols = Math.max(1, Math.round(Math.sqrt(count)));
      const rows = Math.ceil(count / cols);
      let col = 0; let row = 0; let currentRowMaxH = 0; let cursorX = minX; let cursorY = minY;
      for (const entry of boxes) {
        placements.push({ entry, x: cursorX, y: cursorY });
        currentRowMaxH = Math.max(currentRowMaxH, entry.b.h);
        col++;
        if (col >= cols) { col = 0; row++; cursorX = minX; cursorY += currentRowMaxH + vPx; currentRowMaxH = 0; }
        else { cursorX += entry.b.w + hPx; }
      }
    }

    // Apply placements
    for (const { entry, x: placeX, y: placeY } of placements) {
      const { s, b } = entry;
      const dx = placeX - b.x;
      const dy = placeY - b.y;
      translateShape(s, dx, dy);
    }

    // Done
    drawShapes();
    closeArrange();
  });

  function translateShape(s, dx, dy) {
    if (dx === 0 && dy === 0) return;
    if (s.type === 'rect') { s.x += dx; s.y += dy; }
    else if (s.type === 'circle') { s.x += dx; s.y += dy; }
    else if (s.type === 'ellipse') { s.cx += dx; s.cy += dy; }
    else if (s.type === 'line') { s.x1 += dx; s.y1 += dy; s.x2 += dx; s.y2 += dy; }
    else if (s.type === 'poly') { s.points = s.points.map(([px,py]) => [px+dx, py+dy]); }
    else if (s.type === 'path') { s.bx += dx; s.by += dy; s.d = translatePathD(s.d, dx, dy); }
    else if (s.type === 'svg') { s.x += dx; s.y += dy; }
    else if (s.type === 'group') {
      for (const c of s.children) translateShape(c, dx, dy);
      if (s.cx !== undefined) { s.cx += dx; s.cy += dy; }
      else { s.gx += dx; s.gy += dy; }
    }
  }

  // Overwrite a shape's absolute position fields from a snapshot (used for group drag reset before delta)
  function overwriteShapePosition(target, snap) {
    if (!target || !snap) return;
    if (target.type === 'rect' && snap.x !== undefined) { target.x = snap.x; target.y = snap.y; }
    else if (target.type === 'circle' && snap.x !== undefined) { target.x = snap.x; target.y = snap.y; }
    else if (target.type === 'ellipse' && snap.cx !== undefined) { target.cx = snap.cx; target.cy = snap.cy; }
    else if (target.type === 'line' && snap.x1 !== undefined) { target.x1 = snap.x1; target.y1 = snap.y1; target.x2 = snap.x2; target.y2 = snap.y2; }
    else if (target.type === 'poly' && snap.points) { target.points = snap.points.map(p => [...p]); }
    else if (target.type === 'path' && snap.bx !== undefined) { target.bx = snap.bx; target.by = snap.by; target.d = snap.d; }
    else if (target.type === 'svg' && snap.x !== undefined) { target.x = snap.x; target.y = snap.y; }
  }

  function rotateShape90(s, bboxBefore) {
    // Rotate 90° clockwise around center of its bounding box.
    const cx = bboxBefore.x + bboxBefore.w / 2;
    const cy = bboxBefore.y + bboxBefore.h / 2;
    if (s.type === 'rect') {
      // swap w/h and reposition x,y so new bbox centered
      const newW = bboxBefore.h;
      const newH = bboxBefore.w;
      s.x = cx - newW / 2;
      s.y = cy - newH / 2;
      const temp = s.w; s.w = newW; s.h = newH;
    } else if (s.type === 'ellipse') {
      // swap rx/ry
      const rx = s.rx; s.rx = s.ry; s.ry = rx;
    } else if (s.type === 'line') {
      // rotate endpoints
      const p1 = rotatePoint90(s.x1, s.y1, cx, cy);
      const p2 = rotatePoint90(s.x2, s.y2, cx, cy);
      s.x1 = p1.x; s.y1 = p1.y; s.x2 = p2.x; s.y2 = p2.y;
    } else if (s.type === 'poly') {
      s.points = s.points.map(([px,py]) => { const p = rotatePoint90(px, py, cx, cy); return [p.x, p.y]; });
    } else if (s.type === 'path') {
      // We only rotate its stored bbox and skip path rotation (complex). BBox swap to approximate.
      const nbw = bboxBefore.h, nbh = bboxBefore.w;
      s.bx = cx - nbw/2; s.by = cy - nbh/2; s.bw = nbw; s.bh = nbh;
    } else if (s.type === 'svg') {
      // treat like rect image
      const newW = bboxBefore.h;
      const newH = bboxBefore.w;
      s.x = cx - newW / 2;
      s.y = cy - newH / 2;
      const tmp = s.w; s.w = newW; s.h = newH;
      // NOTE: visual rotation not applied (would require canvas save/rotate/draw). For packing only.
    }
  }

  function rotatePoint90(x, y, cx, cy) {
    // 90° clockwise: (x-cx, y-cy) -> (y-cy, -(x-cx))
    const dx = x - cx; const dy = y - cy;
    return { x: cx + dy, y: cy - dx };
  }
}
