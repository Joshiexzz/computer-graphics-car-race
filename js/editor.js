// Draw your own track: click to add points, drag to move them. The curve updates as you go.
class Editor {
  constructor(onSave) {
    this.onSave = onSave; this.points = []; this.drag = -1;
    const c = this.canvas = $('page'); c.width = PAGE.width; c.height = PAGE.height;
    c.addEventListener('pointerdown', e => {
      const p = this.at(e), i = this.find(p);
      if (e.button === 2) { if (i >= 0) this.points.splice(i, 1); this.draw(); return; }
      if (i >= 0) this.drag = i; else if (this.points.length < 60) this.drag = this.insert(p);
      c.setPointerCapture(e.pointerId); this.draw();
    });
    c.addEventListener('pointermove', e => { if (this.drag >= 0) { this.points[this.drag] = this.at(e); this.draw(); } });
    for (const t of ['pointerup', 'pointercancel']) c.addEventListener(t, () => { this.drag = -1; });
    c.addEventListener('contextmenu', e => e.preventDefault());
    $('undo').onclick = () => { this.points.pop(); this.draw(); };
    $('clear').onclick = () => { this.points = []; this.draw(); };
    $('example').onclick = () => { this.points = BUILT_IN_TRACKS[2].points.map(p => [...p]); this.draw(); };
    $('close-editor').onclick = () => game.showMenu();
    $('save-track').onclick = () => {
      if (trackProblem(this.points)) return;
      const saved = this.onSave({ name: $('track-name').value.trim().slice(0, 24) || 'My track', points: this.points.map(p => p.map(Math.round)) });
      game.notice = saved ? '' : 'Your browser could not store the track. Copy its link to keep it.';
      game.showMenu();
    };
  }
  open() { game.show('editor'); this.draw(); }
  at(e) {
    const r = this.canvas.getBoundingClientRect();
    return [clamp((e.clientX - r.left) / r.width * PAGE.width, 0, PAGE.width), clamp((e.clientY - r.top) / r.height * PAGE.height, 0, PAGE.height)];
  }
  find(p) { return this.points.findIndex(q => Math.hypot(q[0] - p[0], q[1] - p[1]) < 18); }

  // A click on the road adds a point between its two neighbours. A click elsewhere adds it at the end.
  insert(p) {
    if (this.points.length >= 3) {
      const curve = catmullRom(this.points, 12);
      let best = -1, d = 16;
      curve.forEach((q, i) => { const l = Math.hypot(q[0] - p[0], q[1] - p[1]); if (l < d) { d = l; best = i; } });
      if (best >= 0) { const i = Math.floor(best / 12) + 1; this.points.splice(i, 0, p); return i; }
    }
    this.points.push(p); return this.points.length - 1;
  }
  draw() {
    const g = this.canvas.getContext('2d'), pts = this.points, problem = trackProblem(pts);
    g.fillStyle = '#4f7a35'; g.fillRect(0, 0, PAGE.width, PAGE.height);
    g.fillStyle = '#567f3a'; for (let x = 0; x < PAGE.width; x += 100) g.fillRect(x, 0, 50, PAGE.height);
    g.lineJoin = g.lineCap = 'round';
    if (pts.length > 1) {
      const line = pts.length > 2 ? catmullRom(pts, 16) : pts;
      g.beginPath(); line.forEach(p => g.lineTo(...p)); if (pts.length > 2) g.closePath();
      for (const [w, c] of [[WALL * 2 / PIXEL, '#c9a26b'], [ROAD * 2 / PIXEL + 6, '#f2f2f2'], [ROAD * 2 / PIXEL, '#565b63']]) { g.lineWidth = w; g.strokeStyle = c; g.stroke(); }
      g.setLineDash([12, 14]); g.lineWidth = 2; g.strokeStyle = '#ffffff88'; g.stroke(); g.setLineDash([]);
      const n = line[1], a = Math.atan2(n[1] - line[0][1], n[0] - line[0][0]);
      g.save(); g.translate(...line[0]); g.rotate(a);
      for (let i = 0; i < 6; i++) for (let j = 0; j < 2; j++) { g.fillStyle = (i + j) % 2 ? '#111' : '#fff'; g.fillRect(j * 7 - 7, i * 7 - 21, 7, 7); }
      g.fillStyle = '#ffd640'; g.beginPath(); g.moveTo(42, 0); g.lineTo(24, -10); g.lineTo(24, 10); g.fill(); g.restore();
    }
    pts.forEach((p, i) => { g.beginPath(); g.arc(...p, 8, 0, 7); g.fillStyle = i ? '#fff' : '#ffd640'; g.fill(); g.lineWidth = 3; g.strokeStyle = '#1b2230'; g.stroke(); });
    $('editor-status').textContent = problem || `Ready. ${Math.round(new Track({ name: '', points: pts }).length)} metres long.`;
    $('editor-status').className = problem ? 'warn' : 'ok';
    $('save-track').disabled = Boolean(problem);
  }
}
