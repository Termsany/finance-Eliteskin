/**
 * The drawing under the home's tree, as on the home of «الميدان»: the liquid heart (its level is done ÷ plan), the ring of the
 * year's months round it with today's gold mark, the cells outside the ring, and the wires to the cards with light travelling in to the heart. Everything it says is
 * also in the page as text, so the canvas is hidden from screen readers. It also rolls the cards' numbers to their new values.
 */
export type Look = { ok: boolean; /** done ÷ plan, null = nothing to measure */ p: number | null; /** amount and its words */ v: number; say: (v: number) => string; /** shown in place of the % when there is no plan */ alt: string; bar: number | null; muted: boolean;
  /** the heart's level when there is no plan to fill it by, on the same scale (1 = the goal line, 1.3 = full) */ fill?: number };
export type Scene = {
  dark: boolean; /** the cards are under the heart, not beside it */ stacked: boolean; /** the month of today, and where today is on the ring (month + the share of it gone by) */ today: number; mark: number; forecast: boolean; day: number | null;
  /** chosen path and open branch */ sel: string; open: string; /** whether each month is on plan; null = nothing to say */ ring: Array<boolean | null>; picked: number; root: Look; look: (path: string) => Look;
};
type P2 = [number, number];
/** How far the canvas reaches past the stage: the page's own side padding, so it never makes the page wider (fin-tree.css). */
const EDGE = 16;
const TAU = Math.PI * 2, clamp = (x: number) => Math.max(0, Math.min(1, x)), ease = (x: number) => 1 - Math.pow(1 - clamp(x), 3);
const bez = (b: P2[], t: number): P2 => { const u = 1 - t, k = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t]; return [b.reduce((s, p, i) => s + p[0] * k[i], 0), b.reduce((s, p, i) => s + p[1] * k[i], 0)]; };
const PAL = {
  night: { ok: "92,205,182", no: "226,160,111", mu: "150,195,226", go: "227,194,127", ln: "150,195,226", cell: "143,205,240", top: "rgba(120,214,200,.5)", liq: ["#1e7f86", "#0b3a5a"], in: "rgba(4,18,33,.72)", off: "rgba(174,214,241,.16)" },
  day: { ok: "26,146,122", no: "196,126,72", mu: "120,150,172", go: "176,134,52", ln: "95,134,163", cell: "60,128,172", top: "rgba(130,210,200,.6)", liq: ["#a6dcd6", "#cfe7f4"], in: "rgba(255,255,255,.85)", off: "rgba(9,35,61,.1)" },
};
type Card = { e: HTMLElement; id: string; v: HTMLElement; p: HTMLElement; f: HTMLElement };
type Wire = { b: P2[]; step: number; id: string; kid: boolean; i: number };
type Cell = { x: number; y: number; f: number; s: number; g: number };

export function treeArt(stage: HTMLElement, canvas: HTMLCanvasElement, core: HTMLElement, scene: () => Scene) {
  const cx = canvas.getContext("2d")!, still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const cp = core.querySelector<HTMLElement>("[data-cp]")!, cv = core.querySelector<HTMLElement>("[data-cv]")!;
  let W = 0, H = 0, raf = 0, t0 = performance.now(), t1 = t0 + 900, on = true, cards: Card[] = [], shown: Record<string, number> = {};
  let G: { X: number; Y: number; q: number; r: number; z: number; wires: Wire[]; cells: Cell[] } | null = null;
  const roll = (k: string, v: number) => { const s = shown[k] ?? 0, n = still || Math.abs(v - s) < Math.abs(v) * 4e-4 + 1e-4 ? v : s + (v - s) * .13; shown[k] = n; return n; };
  const put = (e: HTMLElement, t: string) => { if (e.textContent !== t) e.textContent = t; };

  /** Where the heart and the cards are now: after a resize, a new branch or new figures. */
  function measure() {
    const box = (e: HTMLElement) => { let x = 0, y = 0, o: HTMLElement | null = e; while (o && o !== stage) { x += o.offsetLeft; y += o.offsetTop; o = o.offsetParent as HTMLElement | null; } return { x, y, w: e.offsetWidth, h: e.offsetHeight }; };
    cards = [...stage.querySelectorAll<HTMLElement>("[data-path]")].map(e => ({ e, id: e.dataset.path!, v: e.querySelector<HTMLElement>("[data-v]")!, p: e.querySelector<HTMLElement>("[data-p]")!, f: e.querySelector<HTMLElement>("[data-f]")! }));
    const d = Math.min(2, devicePixelRatio || 1), w = stage.clientWidth, h = stage.clientHeight;
    if (W !== w || H !== h) { W = w; H = h; canvas.width = (W + 2 * EDGE) * d; canvas.height = (H + 2 * EDGE) * d; cx.setTransform(d, 0, 0, d, EDGE * d, EDGE * d); }
    const c = box(core), X = c.x + c.w / 2, Y = c.y + c.h / 2, q = c.w / 2, r = q * .66, stacked = scene().stacked, at = new Map(cards.map(k => [k.id, box(k.e)]));
    const tops = cards.filter(k => !k.id.includes("/")).map(k => k.id), seen: Record<string, number> = {};
    const wires = cards.map((k): Wire => {
      const a = at.get(k.id)!, kid = k.id.includes("/"), y = a.y + a.h / 2, up = k.id.split("/")[0], i = kid ? (seen[up] = (seen[up] ?? -1) + 1) : tops.indexOf(k.id), p = at.get(up) ?? a;
      let b: P2[];
      if (stacked) { const rx = a.x + a.w, px = p.x + p.w - 14; b = kid ? [[px, p.y + p.h], [px, y], [px, y], [rx, y]] : [[X + q * .3 + i % 3 * 4, Y + r * .98], [W - 6, Y + r + 40], [W + 2, y - 30], [rx, y]]; }
      else if (kid) { const m = (p.x + a.x + a.w) / 2, py = p.y + p.h / 2; b = [[p.x, py], [m, py], [m, y], [a.x + a.w, y]]; }
      else { const f = (i - (tops.length - 1) / 2) / tops.length * .9, px = X - Math.cos(f) * (r + 13), py = Y + Math.sin(f) * (r + 13), ex = a.x + a.w, m = (px + ex) / 2; b = [[px, py], [m, py], [m, y], [ex, y]]; }
      return { b, step: 4.2 / (Math.hypot(b[3][0] - b[0][0], b[3][1] - b[0][1]) * 1.12 + 20), id: k.id, kid, i };
    });
    const z = q * .052, cells: Cell[] = [];
    for (let a = -14; a <= 14; a++) for (let e = -16; e <= 16; e++) {
      const x = (a + (e & 1) / 2) * z * 1.95, y = e * z * 1.69, f = (Math.hypot(x, y) - r * 1.17) / (q - r * 1.17), s = Math.abs(Math.sin(a * 12.9 + e * 78.2) * 43758.5) % 1;
      if (f > 0 && f < 1 && s > f * .75) cells.push({ x, y, f, s, g: (Math.atan2(y, x) + Math.PI * 2.5) % TAU });
    }
    G = { X, Y, q, r, z, wires, cells };
    if (!raf && on) raf = requestAnimationFrame(draw);
  }

  function draw(now: number) {
    raf = on ? requestAnimationFrame(draw) : 0;
    if (!G || document.hidden) return;
    const S = scene(), P = S.dark ? PAL.night : PAL.day, T = still ? 0 : now / 1000, a = still ? 9e9 : now - t0, k1 = still ? 1 : ease((now - t1) / 650), { X, Y, q, r, z } = G;
    const tone = (l: Look) => l.muted ? P.mu : l.ok ? P.ok : P.no;
    for (const c of cards) {
      const l = S.look(c.id), wait = !still && (c.id.includes("/") ? now < t1 : a < 350), v = wait ? 0 : roll(`v${c.id}`, l.v), p = wait || l.p === null ? 0 : roll(`p${c.id}`, l.p), b = wait || l.bar === null ? 0 : roll(`b${c.id}`, l.bar);
      put(c.v, l.say(v)); put(c.p, l.p === null ? l.alt : `${Math.round(p * 100)}%`); c.f.style.width = `${(clamp(b) * 100).toFixed(1)}%`;
    }
    const level = roll("c", S.root.p ?? S.root.fill ?? 0); put(cp, S.root.p === null ? S.root.alt : `${Math.round(level * 100)}%`); put(cv, S.root.say(roll("cv", S.root.v)));
    cx.clearRect(-EDGE, -EDGE, W + 2 * EDGE, H + 2 * EDGE);
    const beat = still ? 0 : Math.pow(Math.max(0, Math.sin(T * 2.1)), 8) * .022, rc = tone(S.root);
    let g = cx.createRadialGradient(X, Y, r * .4, X, Y, q * 1.08); g.addColorStop(0, `rgba(${rc},.26)`); g.addColorStop(1, `rgba(${rc},0)`); cx.fillStyle = g; cx.beginPath(); cx.arc(X, Y, q * 1.08, 0, 7); cx.fill();
    // wires, and the light in them
    for (const w of G.wires) {
      const ks = w.kid ? k1 : ease((a - 500 - w.i * 70) / 600); if (ks <= 0) continue;
      const hot = w.id === S.sel || (!w.kid && w.id === S.open && S.sel !== "r"), co = hot ? P.go : tone(S.look(w.id));
      cx.beginPath(); for (let i = 0; i <= 26 * ks; i++) { const p = bez(w.b, i / 26); if (i) cx.lineTo(...p); else cx.moveTo(...p); }
      cx.strokeStyle = hot ? `rgba(${P.go},.95)` : `rgba(${P.ln},.42)`; cx.lineWidth = hot ? 2.8 : 1.4; cx.lineCap = "round"; cx.stroke();
      if (ks >= 1 && !still) { const s = 1 - ((T * (hot ? .42 : .27) + w.i * .23 + (w.kid ? .4 : 0)) % 1); for (let j = 0; j < 11; j++) { const e = s + j * w.step; if (e > 1) break; const p = bez(w.b, e); cx.beginPath(); cx.arc(p[0], p[1], (hot ? 4.6 : 3.6) * (1 - j / 12), 0, 7); cx.fillStyle = `rgba(${co},${.95 * (1 - j / 11)})`; cx.fill(); } }
    }
    const N = S.ring.length, sg = TAU / Math.max(1, N), came = (i: number) => i <= S.today || S.forecast, hue = (i: number) => S.ring[i] === null ? P.mu : S.ring[i] ? P.ok : P.no;
    cx.lineWidth = 1;
    for (const h of G.cells) {
      const ap = ease((a - 250 - h.g * 110) / 500); if (ap <= 0) continue;
      const i = Math.min(N - 1, h.g / sg | 0), wave = still ? .25 : Math.pow(Math.max(0, Math.sin(h.g * 1.5 - T * .75 + h.f * 1.6)), 10), tw = still ? 0 : .12 * Math.sin(T * 1.4 + h.s * 30), al = (1 - h.f * .8) * ap, dr = 1 + (still ? 0 : .012 * Math.sin(T * .9 + h.s * 9)), x = X + h.x * dr, y = Y + h.y * dr, c = came(i) ? hue(i) : P.cell;
      cx.beginPath(); for (let j = 0; j < 6; j++) { const u = Math.PI / 3 * j + Math.PI / 6, px = x + Math.cos(u) * z * .92 * ap, py = y + Math.sin(u) * z * .92 * ap; if (j) cx.lineTo(px, py); else cx.moveTo(px, py); } cx.closePath();
      cx.fillStyle = `rgba(${wave > .05 || h.s > .82 ? c : P.cell},${al * (.05 + (h.s > .82 ? .16 : 0) + wave * .62 + Math.max(0, tw) * .5)})`; cx.fill(); cx.strokeStyle = `rgba(${wave > .3 ? c : P.cell},${al * (.3 + wave * .6)})`; cx.stroke();
    }
    // the ring: days gone by are filled, days to come are empty, or faint when the month end is asked for
    cx.lineCap = "butt";
    for (let i = 0; i < N; i++) {
      const s = ease((a - 80 - i * 780 / N) / 420), b = -Math.PI / 2 + i * sg + .022, e = b + sg - .044, me = S.picked === i;
      cx.lineWidth = q * .085; cx.strokeStyle = P.off; cx.beginPath(); cx.arc(X, Y, r, b, e); cx.stroke();
      if (s <= 0 || (!came(i) && !me)) continue;
      const dim = S.day !== null && !me;
      cx.strokeStyle = me ? `rgb(${P.go})` : `rgba(${hue(i)},${dim ? .3 : i > S.today ? .42 : S.ring[i] === null ? .4 : .95})`; cx.lineWidth = q * (me ? .115 : .085); cx.beginPath(); cx.arc(X, Y, r, b, b + (e - b) * s); cx.stroke();
    }
    if (S.mark >= 0 && a > 900) { const u = -Math.PI / 2 + S.mark * sg, x = X + Math.cos(u) * r, y = Y + Math.sin(u) * r, b = still ? 0 : (T * .55) % 1; cx.fillStyle = `rgb(${P.go})`; cx.beginPath(); cx.arc(x, y, q * .032, 0, 7); cx.fill(); cx.strokeStyle = `rgba(${P.go},${.7 * (1 - b)})`; cx.lineWidth = 2; cx.beginPath(); cx.arc(x, y, q * (.032 + b * .07), 0, 7); cx.stroke(); }
    // the heart
    const R0 = r * .84 * (1 + beat) * ease(a / 600); if (R0 <= 2) return;
    const blob = () => { cx.beginPath(); for (let i = 0; i <= 72; i++) { const u = i / 72 * TAU, m = R0 * (1 + .026 * Math.sin(3 * u + T * .8) + .018 * Math.sin(2 * u - T * .55)), px = X + Math.cos(u) * m, py = Y + Math.sin(u) * m; if (i) cx.lineTo(px, py); else cx.moveTo(px, py); } cx.closePath(); };
    const yAt = (p: number) => Y + R0 - 2 * R0 * clamp(p / 1.3), wave = (o: number, amp: number, sp: number, f: string | CanvasGradient) => { const b = yAt(level) + o; cx.beginPath(); cx.moveTo(X - R0 * 1.1, Y + R0 * 1.2); for (let i = 0; i <= 40; i++) cx.lineTo(X - R0 * 1.1 + i / 40 * R0 * 2.2, b + Math.sin(i * .24 + T * sp) * amp + Math.sin(i * .11 - T * sp * .7) * amp * .6); cx.lineTo(X + R0 * 1.1, Y + R0 * 1.2); cx.closePath(); cx.fillStyle = f; cx.fill(); };
    cx.save(); blob(); cx.fillStyle = P.in; cx.fill(); cx.clip();
    if (level > .004) { wave(-R0 * .05, R0 * .045, 1.5, P.top); g = cx.createLinearGradient(0, yAt(level), 0, Y + R0); g.addColorStop(0, P.liq[0]); g.addColorStop(1, P.liq[1]); wave(0, R0 * .04, -1.9, g); }
    if (S.root.p !== null) { const y = yAt(1); cx.strokeStyle = `rgba(${P.go},.9)`; cx.lineWidth = 2; cx.setLineDash([5, 5]); cx.beginPath(); cx.moveTo(X - R0, y); cx.lineTo(X + R0, y); cx.stroke(); cx.setLineDash([]); }
    cx.restore(); blob(); cx.strokeStyle = `rgba(${P.go},.85)`; cx.lineWidth = 1.8; cx.stroke();
  }

  // it rests while it is off the screen
  const io = new IntersectionObserver(e => { on = e[e.length - 1].isIntersecting; if (on && !raf) raf = requestAnimationFrame(draw); }); io.observe(stage);
  const ro = new ResizeObserver(measure); ro.observe(stage); void document.fonts?.ready.then(measure);
  return {
    measure,
    /** From the start, as when the page opens. */
    replay() { t0 = performance.now(); t1 = t0 + 900; shown = {}; measure(); },
    /** Another branch is open: its wires are drawn again. */
    branch() { t1 = performance.now(); measure(); },
    /** The month of the ring at this point of the screen, if any. */
    ringAt(x: number, y: number): number | null {
      if (!G) return null;
      const b = canvas.getBoundingClientRect(), dx = x - b.left - EDGE - G.X, dy = y - b.top - EDGE - G.Y, l = Math.hypot(dx, dy), N = scene().ring.length;
      return N && l > G.r * .88 && l < G.r * 1.16 ? Math.min(N - 1, ((Math.atan2(dy, dx) + Math.PI * 2.5) % TAU) / (TAU / N) | 0) : null;
    },
    stop() { on = false; cancelAnimationFrame(raf); raf = 0; io.disconnect(); ro.disconnect(); },
  };
}
export type TreeArt = ReturnType<typeof treeArt>;
