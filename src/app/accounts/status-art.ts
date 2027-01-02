/**
 * The drawing of «Status»: the orb in the middle (a slow, calm breath), the ring of 100 bars round it, each 1% of the target, the
 * lines that feed it from every card, the small ring on each card, and a drop that runs to the orb when a new invoice comes in.
 * It reads `live()` on every frame and only draws: the figures and the words are the page's.
 */
export type ArtCard = { id: string; /** done ÷ target; null: no target */ q: number | null; ok: boolean; gold?: boolean };
export type Scene = { dark: boolean; cards: ArtCard[]; /** the share due by today; null hides its mark */ due: number | null; /** the chosen card */ sel: string | null; q: number | null; value: number; gold: boolean; say: (v: number) => string; pct: (v: number) => string };
export type StatusArt = { measure: () => void; drop: (id: string) => void; poke: () => void; stop: () => void };

const TAU = Math.PI * 2, TICKS = 40;
const tick = (i: number, a: number, b: number) => { const q = -Math.PI / 2 - (i + .5) / TICKS * TAU, x = Math.cos(q), y = Math.sin(q); return `M${(x * a).toFixed(1)} ${(y * a).toFixed(1)}L${(x * b).toFixed(1)} ${(y * b).toFixed(1)}`; };
type P = [number, number]; type Road = [P, P, P, P];
const along = (r: Road, t: number): P => { const u = 1 - t; return [0, 1].map(k => u * u * u * r[0][k] + 3 * u * u * t * r[1][k] + 3 * u * t * t * r[2][k] + t * t * t * r[3][k]) as P; };

export function statusArt(root: HTMLElement, cv: HTMLCanvasElement, orb: HTMLElement, live: () => Scene): StatusArt {
  const c = cv.getContext("2d")!, still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  let hx = 0, hy = 0, R = 0, W = 0, H = 0, wide = false, roads: Record<string, Road> = {}, raf = 0, last = 0, ph = 0, kick = 0, dead = false;
  const roll: Record<string, number> = {}, sparks: Array<{ x: number; y: number; vx: number; vy: number; l: number; g: boolean; r: number }> = [], rings: number[] = [], drops: Array<{ u: number; r: Road }> = [];
  const to = (k: string, v: number, dt: number) => roll[k] = Math.abs(v - (roll[k] ??= 0)) < 1e-4 * Math.max(1, Math.abs(v)) || still ? v : roll[k] + (v - roll[k]) * (1 - Math.exp(-dt * 3.2));
  const cardEls = () => [...root.querySelectorAll<HTMLElement>("[data-card]")];

  function measure() {
    const a = root.getBoundingClientRect(), d = Math.min(2, devicePixelRatio || 1), ox = a.left - root.scrollLeft, oy = a.top - root.scrollTop;
    W = root.clientWidth; H = root.scrollHeight;
    // the canvas must not hold the page open when the content gets shorter
    cv.style.height = "0px"; H = Math.max(root.clientHeight, root.scrollHeight); cv.style.height = `${H}px`;
    if (cv.width !== Math.round(W * d) || cv.height !== Math.round(H * d)) { cv.width = Math.round(W * d); cv.height = Math.round(H * d); }
    c.setTransform(d, 0, 0, d, 0, 0);
    const o = orb.getBoundingClientRect(); hx = o.left - ox + o.width / 2; hy = o.top - oy + o.height / 2; R = o.width * .365;
    const els = cardEls().map(e => { const r = e.getBoundingClientRect(); return { id: e.dataset.card!, x: r.left - ox, y: r.top - oy, w: r.width, h: r.height }; });
    // the cards stand beside the orb, not under it
    wide = els.every(e => e.x + e.w < hx - R || e.x > hx + R) && els.some(e => e.y < hy + R); roads = {};
    if (wide) for (const e of els) {
      const right = e.x > hx, sg = right ? 1 : -1, cy = e.y + e.h / 2, inner = !els.some(o2 => (o2.x > hx) === right && Math.abs(o2.y - e.y) < 4 && (right ? o2.x < e.x : o2.x > e.x));
      const an = Math.max(-.62, Math.min(.62, (cy - hy) / (H * .55))) + (inner ? 0 : cy < hy ? .17 : -.17), end: P = [hx + sg * R * 1.37 * Math.cos(an), hy + R * 1.37 * Math.sin(an)];
      if (inner) { const x = right ? e.x : e.x + e.w; roads[e.id] = [[x, cy], [x - sg * 50, cy], [end[0] + sg * 50, end[1]], end]; }
      else { const x = e.x + e.w / 2, up = cy < hy, y = up ? e.y + e.h : e.y, g = up ? 1 : -1; roads[e.id] = [[x, y], [x, y + g * 26], [hx + sg * R * 2.1, y + g * 6], end]; }
    }
  }
  const blob = (r: number, t: number, k: number, o = 0) => { c.beginPath(); for (let i = 0; i <= 120; i++) { const a = i / 120 * TAU, q = r * (1 + k * (Math.sin(a * 3 + t * .45 + o) * .5 + Math.sin(a * 5 - t * .6 + o * 2) * .3 + Math.sin(a * 2 + t * .3 - o) * .45)); c.lineTo(hx + Math.cos(a) * q, hy + Math.sin(a) * q); } c.closePath(); };
  const dot = (x: number, y: number, r: number, s: string) => { c.beginPath(); c.arc(x, y, r, 0, TAU); c.fillStyle = s; c.fill(); };
  const burst = (n: number, f = 1) => { if (!still) for (let i = 0; i < n; i++) { const a = Math.random() * TAU, s = (.35 + Math.random()) * f, x = Math.cos(a), y = Math.sin(a); sparks.push({ x: hx + x * R * 1.3, y: hy + y * R * 1.3, vx: x * 70 * s, vy: y * 70 * s, l: 1, g: Math.random() < .5, r: 1.2 + Math.random() * 2.6 }); } };

  function cards(S: Scene, t: number, dt: number) {
    for (const [n, e] of cardEls().entries()) {
      const k = S.cards.find(x => x.id === e.dataset.card); if (!k) continue;
      const q = to(`c${k.id}`, Math.max(0, k.q ?? 0), dt), lit = k.q === null ? 0 : Math.round(Math.min(1, q) * TICKS); let on = "", off = "";
      for (let i = 0; i < TICKS; i++) if (i < lit) on += tick(i, 37, 41.5 + (still ? 1.5 : Math.max(0, Math.sin(i * .55 - t * 1.1 + n)) * 4.5) + (i === lit - 1 ? 3 : 0)); else off += tick(i, 37, 40);
      const w = e.querySelector("[data-w]"), m = e.querySelector("[data-e]"), b = e.querySelector("[data-pc]");
      w?.setAttribute("d", on || "M0 0"); w?.setAttribute("stroke", k.gold ? "#c19a58" : k.ok ? "#2f93a5" : "#d0893f"); e.querySelector("[data-t]")?.setAttribute("d", off || "M0 0");
      if (m) { const a = -Math.PI / 2 - (S.due ?? 0) * TAU; m.setAttribute("cx", String(Math.cos(a) * 32)); m.setAttribute("cy", String(Math.sin(a) * 32)); m.setAttribute("opacity", S.due === null || k.q === null ? "0" : "1"); }
      const txt = k.q === null ? "-" : k.q < 0 ? S.pct(k.q) : S.pct(q); if (b && b.textContent !== txt) b.textContent = txt;
    }
  }

  function frame(now: number) {
    if (dead) return;
    const t = still ? 0 : now / 1000, dt = Math.min(.05, now / 1000 - last || .016), S = live(), N = S.dark; last = now / 1000;
    cards(S, t, dt);
    const q = Math.max(0, Math.min(1, to("q", Math.max(0, S.q ?? 0), dt))), v = to("v", S.value, dt), val = orb.querySelector("[data-v]"), txt = S.say(v); if (val && val.textContent !== txt) val.textContent = txt;
    // one breath about every four seconds
    const was = ph; ph += dt * .235; kick = Math.max(0, kick - dt * .6); if (Math.floor(ph) > Math.floor(was) && !still) { rings.push(0); burst(4); }
    const f = ph % 1, beat = still ? 0 : Math.exp(-(((f - .3) / .16) ** 2)), r = R * (1 + beat * .03 + kick * .03);
    c.clearRect(0, 0, W, H);
    if (wide) for (const id in roads) {
      const A = roads[id], on = !S.sel || S.sel === id; c.beginPath(); c.moveTo(...A[0]); c.bezierCurveTo(...A[1], ...A[2], ...A[3]); c.strokeStyle = N ? `rgba(160,210,238,${on ? .26 : .1})` : `rgba(18,55,85,${on ? .17 : .07})`; c.lineWidth = 4.5; c.lineCap = "round"; c.stroke();
      if (!still && on) for (let k = 0; k < 3; k++) { const u = (t * .09 + k / 3 + id.length * .13) % 1, [x, y] = along(A, u); c.globalAlpha = Math.sin(u * Math.PI); dot(x, y, 2.6, id === "net" ? "#c8a56a" : N ? "#8fdbe0" : "#2f8a9c"); c.globalAlpha = 1; }
    }
    const glow = Math.max(R * 1.1, Math.min(R * 1.75, W / 2, hy)), gl = c.createRadialGradient(hx, hy, R * .4, hx, hy, glow); gl.addColorStop(0, N ? `rgba(95,200,215,${.34 + beat * .15})` : `rgba(110,190,210,${.28 + beat * .15})`); gl.addColorStop(1, "rgba(110,190,210,0)"); c.fillStyle = gl; c.fillRect(hx - R * 2, hy - R * 2, R * 4, R * 4);
    for (let i = rings.length; i--;) { rings[i] += dt * .35; const a = rings[i]; if (a > 1) { rings.splice(i, 1); continue; } blob(R * (1.34 + a * .4), t, .03, i); c.strokeStyle = N ? `rgba(226,196,136,${(1 - a) * .5})` : `rgba(168,128,58,${(1 - a) * .4})`; c.lineWidth = 2.6 * (1 - a) + .4; c.stroke(); }
    // 100 bars, each 1% of the target
    const lit = S.q === null ? 0 : Math.round(q * 100);
    for (let i = 0; i < 100; i++) {
      const on = i < lit, head = on && i === lit - 1, a = -Math.PI / 2 - (i + .5) / 100 * TAU, wave = still ? 0 : Math.max(0, Math.sin(i * .42 - t * 1.3)) * .05 + Math.max(0, 1 - Math.abs((i / 100 - f * 1.15) * 9)) * .11 + beat * .035;
      const a0 = R * 1.15, a1 = R * (1.15 + (on ? .1 + wave + (head ? .07 : 0) : .045)), x = Math.cos(a), y = Math.sin(a), m = i / Math.max(1, lit);
      c.beginPath(); c.moveTo(hx + x * a0, hy + y * a0); c.lineTo(hx + x * a1, hy + y * a1); c.lineWidth = R * .033; c.lineCap = "round";
      c.strokeStyle = !on ? N ? "rgba(170,212,238,.2)" : "rgba(9,35,61,.16)" : head ? N ? "#ffe2a6" : "#a97c2f" : S.gold ? `hsl(${40 - m * 4} ${48 + m * 8}% ${N ? 66 - m * 6 : 50 - m * 6}%)` : `hsl(${196 - m * 26} ${48 - m * 2}% ${N ? 58 + m * 8 : 44 - m * 8}%)`; c.stroke();
    }
    if (S.due !== null && S.q !== null) { const a = -Math.PI / 2 - S.due * TAU; dot(hx + Math.cos(a) * R * 1.075, hy + Math.sin(a) * R * 1.075, 4, "#c8a56a"); }
    const orbits = (front: boolean) => { for (let k = 0; k < 3; k++) {
      const tl = [-.42, .42, 1.35][k] + Math.sin(t * .12 + k) * .12, rx = R * (1.07 + k * .012), ry = R * [.34, .3, .36][k], ct = Math.cos(tl), sn = Math.sin(tl), pt = (u: number): P => [hx + Math.cos(u) * rx * ct - Math.sin(u) * ry * sn, hy + Math.cos(u) * rx * sn + Math.sin(u) * ry * ct];
      c.beginPath(); for (let i = 0; i <= 40; i++) c.lineTo(...pt((front ? 0 : Math.PI) + i / 40 * Math.PI)); c.lineWidth = 1.3; c.strokeStyle = front ? "rgba(255,255,255,.15)" : N ? "rgba(160,210,238,.22)" : "rgba(18,55,85,.16)"; c.stroke();
      const dir = k % 2 ? -1 : 1, u = ((t * (.4 + k * .1) * dir + k * 2) % TAU + TAU) % TAU;
      // a light passing in front never crosses the figures
      if (u < Math.PI === front) for (let j = 0; j < 8; j++) { const [x, y] = pt(u - j * .05 * dir); if (front && Math.abs(y - hy) < r * .36 && Math.abs(x - hx) < r * .9) continue; dot(x, y, Math.max(.6, 4.4 - j * .5), k === 1 ? `rgba(232,200,140,${1 - j * .12})` : `rgba(${front ? "190,236,240" : "63,156,171"},${1 - j * .12})`); } } };
    orbits(false);
    const am = .02 + beat * .016 + kick * .03; blob(r, t, am); c.save(); c.shadowColor = N ? "rgba(60,180,200,.5)" : "rgba(9,60,90,.4)"; c.shadowBlur = 36; c.shadowOffsetY = N ? 0 : 12; c.fillStyle = S.gold ? "#5e4216" : "#0d3a5a"; c.fill(); c.restore();
    c.save(); blob(r, t, am); c.clip();
    for (const [i, h] of (S.gold ? ["#b98d45", "#8a6526", "#d2ac66", "#6b4a18"] : ["#2b8c9f", "#123f66", "#3fa9b0", "#1b6385"]).entries()) { const a = t * (.2 + i * .05) * (i % 2 ? -1 : 1) + i * 1.7, x = hx + Math.cos(a) * r * .58, y = hy + Math.sin(a * 1.2) * r * .58, G = c.createRadialGradient(x, y, 0, x, y, r); G.addColorStop(0, h); G.addColorStop(1, `${h}00`); c.fillStyle = G; c.fillRect(hx - r * 1.2, hy - r * 1.2, r * 2.4, r * 2.4); }
    for (let w = 0; w < 5; w++) { c.beginPath(); for (let x = -1.1; x <= 1.11; x += .05) c.lineTo(hx + x * r, hy + (w - 2) * r * .3 + Math.sin(x * 3.4 + t * (.4 + w * .08) + w) * r * .11); c.strokeStyle = "rgba(255,255,255,.1)"; c.lineWidth = 1.4; c.stroke(); }
    const mid = c.createRadialGradient(hx, hy, 0, hx, hy, r * .85); mid.addColorStop(0, S.gold ? "rgba(60,40,8,.6)" : "rgba(6,34,58,.55)"); mid.addColorStop(1, "rgba(6,34,58,0)"); c.fillStyle = mid; c.fillRect(hx - r, hy - r, r * 2, r * 2);
    const sh = c.createRadialGradient(hx - r * .35, hy - r * .5, r * .1, hx, hy, r * 1.12); sh.addColorStop(0, "rgba(255,255,255,.28)"); sh.addColorStop(.45, "rgba(255,255,255,0)"); sh.addColorStop(1, "rgba(3,18,34,.5)"); c.fillStyle = sh; c.fillRect(hx - r * 1.2, hy - r * 1.2, r * 2.4, r * 2.4); c.restore();
    blob(r, t, am); c.strokeStyle = "rgba(232,206,150,.9)"; c.lineWidth = 2; c.stroke(); orbits(true);
    for (let i = drops.length; i--;) { const d = drops[i]; d.u += dt * .7; if (d.u >= 1) { drops.splice(i, 1); hit(); continue; } const e = d.u * d.u * (3 - 2 * d.u); for (let k = 0; k < 9; k++) { const [x, y] = along(d.r, Math.max(0, e - k * .014)); dot(x, y, 9 - k * .8, `rgba(200,165,106,${1 - k * .11})`); } }
    for (let i = sparks.length; i--;) { const s = sparks[i]; s.l -= dt * .6; if (s.l <= 0) { sparks.splice(i, 1); continue; } s.x += s.vx * dt; s.y += s.vy * dt; dot(s.x, s.y, s.r, s.g ? `rgba(200,165,106,${s.l})` : `rgba(63,156,171,${s.l * .8})`); }
    raf = requestAnimationFrame(frame);
  }
  const hit = () => { kick = 1; rings.push(0); burst(40, 1.9); };
  measure(); raf = requestAnimationFrame(frame);
  const ro = new ResizeObserver(measure); ro.observe(root); ro.observe(orb); void document.fonts?.ready.then(() => { if (!dead) measure(); });
  return { measure, poke: () => { kick = 1; burst(14, 1.3); }, drop: id => { const r = roads[id]; if (r && !still) drops.push({ u: 0, r }); else hit(); }, stop: () => { dead = true; cancelAnimationFrame(raf); ro.disconnect(); } };
}
