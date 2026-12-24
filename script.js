/* ===== Elementos e estado ===== */
const $ = (id) => document.getElementById(id);
const cv = $("draw"),
  c = cv.getContext("2d", { willReadFrequently: true }),
  st = $("stroke"),
  s = st.getContext("2d");
let brush = "redondo",
  last = null,
  pid = null,
  undo = [],
  redo = [];
const sizes = {
  redondo: 16,
  macio: 60,
  mapa: 4,
  caneta: 8,
  marcador: 30,
  spray: 40,
  borracha: 40,
  contagotas: 1,
};

/* ===== Escolha de pincel e cores ===== */
function pick(b) {
  if (b === "contagotas" && brush !== "contagotas") previousBrush = brush;
  sizes[brush] = +$("size").value;
  brush = b;
  $("size").value = sizes[b];
  $("sv").textContent = sizes[b];
  document
    .querySelectorAll("[data-b]")
    .forEach((e) => e.setAttribute("aria-pressed", e.dataset.b === b));
  syncBrush();
}
$("brushes").onclick = (e) => e.target.dataset.b && pick(e.target.dataset.b);
$("size").oninput = (e) => ($("sv").textContent = e.target.value);
[
  "#1d1d1d",
  "#ffffff",
  "#d62f2f",
  "#f08c1e",
  "#f5d032",
  "#2f9e54",
  "#2353d6",
  "#8a4bd1",
  "#8b5a36",
  "#f2c4a0",
].forEach((h) => {
  const b = document.createElement("button");
  b.className = "sw";
  b.style.background = h;
  b.setAttribute("aria-label", "Color " + h);
  b.onclick = () => {
    setColor(h);
    if (brush === "borracha") pick("redondo");
  };
  $("colors").append(b);
});

/* ===== Desenho dos traços ===== */
let penPressure = 0.1;
const pos = (e) => {
  let p = 1;
  if (e.pointerType === "pen") {
    if (e.pressure > 0) penPressure = e.pressure * 1.6;
    p = penPressure;
  }
  return {
    ...toCanvas(e),
    p,
  };
};
/* ===== Motor de pincéis (carimbos) ===== */
const opts = {
  caneta: { hardness: 96, smoothing: 45, taper: 70 }, // G-Pen
  redondo: { hardness: 100, smoothing: 10, taper: 0 },
  macio: { hardness: 0, smoothing: 10, taper: 0 },
  mapa: { hardness: 98, smoothing: 55, taper: 90 },
  spray: { hardness: 0, smoothing: 10 },
  marcador: { hardness: 90, smoothing: 30 },
  borracha: { hardness: 80 },
};
const makeCanvas = (w, h) =>
  Object.assign(document.createElement("canvas"), { width: w, height: h });
const tip = makeCanvas(256, 256);

function makeTip() {
  const t = tip.getContext("2d");
  const hard = Math.min(0.98, (opts[brush].hardness ?? 80) / 100);
  const color = $("color").value;
  t.clearRect(0, 0, 256, 256);
  const g = t.createRadialGradient(128, 128, 0, 128, 128, 128);
  g.addColorStop(0, color);
  g.addColorStop(hard, color);
  // queda suave na borda
  g.addColorStop((1 + hard) / 2, color + "80");
  g.addColorStop(1, color + "00");
  t.fillStyle = g;
  t.fillRect(0, 0, 256, 256);
}

function dab(x, y, width) {
  const erasing = brush === "borracha";
  const t = erasing ? c : s;
  t.save();
  if (erasing) {
    t.globalCompositeOperation = "destination-out";
    t.globalAlpha = strokeOpacity;
  } else if (brush === "spray") t.globalAlpha = 0.06;
  else if (brush === "macio") t.globalAlpha = 0.14;
  t.globalAlpha *= strokeFlow;
  t.translate(x, y);
  if (brush === "marcador") {
    // ponta chanfrada
    t.rotate(-Math.PI / 4);
    t.scale(1, 0.4);
  }
  t.drawImage(tip, -width / 2, -width / 2, width, width);
  t.restore();
}

let prev, mid, smooth, travelled, speedWidth;

// desenha uma curva suave e espaça os carimbos por distância
function curve(from, control, to) {
  const size = +$("size").value;
  const length =
    Math.hypot(control.x - from.x, control.y - from.y) +
    Math.hypot(to.x - control.x, to.y - control.y);
  const gap = Math.max(0.6, size * (brush === "spray" ? 0.12 : 0.07));
  let d = gap - travelled;
  for (; d <= length; d += gap) {
    const t = d / length;
    const u = 1 - t;
    dab(
      u * u * from.x + 2 * u * t * control.x + t * t * to.x,
      u * u * from.y + 2 * u * t * control.y + t * t * to.y,
      Math.max(1, size * control.p * speedWidth),
    );
  }
  travelled = length - (d - gap);
}

function addPoint(point) {
  // estabilizador: o traço persegue o cursor
  const follow = 1 - ((opts[brush].smoothing ?? 0) / 100) * 0.85;
  const next = {
    x: smooth.x + (point.x - smooth.x) * follow,
    y: smooth.y + (point.y - smooth.y) * follow,
    p: smooth.p + (point.p - smooth.p) * 0.5,
  };
  const speed = Math.min(
    1,
    Math.hypot(next.x - smooth.x, next.y - smooth.y) / 60,
  );
  const target = 1 - speed * ((opts[brush].taper ?? 0) / 100) * 0.7;
  speedWidth += (target - speedWidth) * 0.25;
  smooth = next;
  const middle = { x: (prev.x + next.x) / 2, y: (prev.y + next.y) / 2 };
  curve(mid, prev, middle);
  prev = next;
  mid = middle;
}

// o estado para o desfazer é copiado com o navegador ocioso,
// para não atrasar o início do traço seguinte
let ready_ = null;
let idle = 0;
let strokeOpacity = 1;
let strokeFlow = 1;
const whenIdle = window.requestIdleCallback || ((fn) => setTimeout(fn, 60));
const snap = () => c.getImageData(0, 0, cv.width, cv.height);
function changed() {
  ready_ = null;
  clearTimeout(idle);
  idle = setTimeout(
    () => whenIdle(() => pid === null && (ready_ = snap())),
    150,
  );
}
function pushUndo() {
  undo.push(ready_ || snap());
  ready_ = null;
  redo = [];
  // limita a memória do histórico (~120 MB)
  const max = Math.max(4, Math.floor(120e6 / (cv.width * cv.height * 4)));
  while (undo.length > max) undo.shift();
}
const alpha = () => ($("op").value / 100) * (brush === "marcador" ? 0.6 : 1);
cv.onpointerdown = (e) => {
  $("brushmenu").hidden = true;
  if (brush === "contagotas") {
    const p = pos(e);
    eyedrop(flatten(), p.x, p.y);
    return;
  }
  if (pid !== null || e.button) return;
  pid = e.pointerId;
  cv.setPointerCapture(pid);
  pushUndo();
  strokeOpacity = $("op").value / 100;
  strokeFlow = $("flow").value / 100;
  st.style.opacity = alpha();
  makeTip();
  penPressure = 0.1;
  prev = mid = smooth = pos(e);
  travelled = 0;
  speedWidth = 1;
  dab(prev.x, prev.y, Math.max(1, $("size").value * prev.p));
};
cv.onpointermove = (e) => {
  if (e.pointerId !== pid) return;
  const list = e.getCoalescedEvents?.();
  (list?.length ? list : [e]).forEach((ev) => addPoint(pos(ev)));
};
cv.onpointerup = cv.onpointercancel = (e) => {
  if (e.pointerId !== pid) return;
  curve(mid, prev, pos(e)); // termina onde o cursor soltou
  pid = null;
  if (brush !== "borracha") {
    c.globalAlpha = alpha();
    c.drawImage(st, 0, 0);
    c.globalAlpha = 1;
    s.clearRect(0, 0, cv.width, cv.height);
  }
  changed();
};
function step(from, to) {
  if (pid !== null || !from.length) return;
  to.push(snap());
  const image = from.pop();
  if (image.width !== cv.width || image.height !== cv.height) {
    setSize(image.width, image.height);
  }
  c.putImageData(image, 0, 0);
  changed();
}
$("undo").onclick = () => step(undo, redo);
$("redo").onclick = () => step(redo, undo);
$("gridbtn").onclick = (e) =>
  e.target.setAttribute(
    "aria-pressed",
    document.body.classList.toggle("gridon"),
  );

/* ===== Imagem de referência ===== */
let z = 1,
  ox = 0,
  oy = 0,
  flip = false,
  gray = false,
  drag = null;
const ref = $("ref");
function show() {
  $("frame").style.transform =
    `translate(${ox}px,${oy}px) scale(${flip ? -z : z},${z})`;
  $("img").style.filter = gray ? "grayscale(1)" : "";
}
function load(f) {
  if (!f || !f.type.startsWith("image/")) return;
  const reader = new FileReader();
  reader.onload = () => addRef({ src: reader.result });
  reader.readAsDataURL(f);
}
document
  .querySelectorAll(".pick")
  .forEach((b) => (b.onclick = () => $("file").click()));
$("file").onchange = (e) => {
  load(e.target.files[0]);
  e.target.value = "";
};
addEventListener("dragover", (e) => e.preventDefault());
addEventListener("drop", (e) => {
  e.preventDefault();
  load(e.dataTransfer.files[0]);
});
addEventListener("paste", (e) => load([...e.clipboardData.files][0]));
ref.onwheel = (e) => {
  if (!ref.classList.contains("has")) return;
  e.preventDefault();
  z = Math.min(8, Math.max(0.2, z * (e.deltaY < 0 ? 1.1 : 0.9)));
  show();
};
ref.onpointerdown = (e) => {
  if (brush === "contagotas" && e.target === $("img")) {
    const box = $("img").getBoundingClientRect();
    let fx = (e.clientX - box.left) / box.width;
    if (flip) fx = 1 - fx;
    const fy = (e.clientY - box.top) / box.height;
    eyedrop($("img"), fx * $("img").naturalWidth, fy * $("img").naturalHeight);
    return;
  }
  if (e.target.closest("button, select, a, #tools2")) return;
  drag = { x: e.clientX - ox, y: e.clientY - oy };
  ref.setPointerCapture(e.pointerId);
};
ref.onpointermove = (e) => {
  if (drag) {
    ox = e.clientX - drag.x;
    oy = e.clientY - drag.y;
    show();
  }
};
ref.onpointerup = ref.onpointercancel = () => (drag = null);
$("flip").onclick = (e) => {
  flip = !flip;
  e.target.setAttribute("aria-pressed", flip);
  show();
};
$("gray").onclick = (e) => {
  gray = !gray;
  e.target.setAttribute("aria-pressed", gray);
  show();
};
$("fit").onclick = () => {
  z = 1;
  ox = oy = 0;
  show();
};

/* ===== Atalhos de teclado ===== */
// id da ação: [nome, tecla padrão, o que faz]
const actions = {
  redondo: ["Hard Round", "b", () => pick("redondo")],
  macio: ["Soft Round", "s", () => pick("macio")],
  mapa: ["Mapping Pen", "n", () => pick("mapa")],
  caneta: ["G-Pen", "p", () => pick("caneta")],
  marcador: ["Marker", "m", () => pick("marcador")],
  spray: ["Airbrush", "a", () => pick("spray")],
  borracha: ["Eraser", "e", () => pick("borracha")],
  contagotas: ["Eyedropper", "i", () => pick("contagotas")],
  aumentar: ["Bigger brush", "]", () => resize(3)],
  diminuir: ["Smaller brush", "[", () => resize(-3)],
  anterior: ["Previous reference", ",", () => $("prev").click()],
  proxima: ["Next reference", ".", () => $("next").click()],
  desfazer: ["Undo", "ctrl+z", () => $("undo").click()],
  limpar: ["Clear canvas", "delete", () => $("clear").click()],
  refazer: ["Redo", "ctrl+y", () => $("redo").click()],
};
const defaults = () =>
  Object.fromEntries(Object.entries(actions).map(([id, a]) => [id, a[1]]));
let keys = defaults();
try {
  Object.assign(keys, JSON.parse(localStorage.getItem("prancheta-atalhos")));
} catch {}
let recording = null;

function resize(direction) {
  const size = +$("size").value;
  // passo proporcional: fino nos pincéis pequenos, rápido nos grandes
  const step = Math.max(1, Math.round(size * 0.25));
  $("size").value = size + Math.sign(direction) * step;
  $("sv").textContent = $("size").value;
  syncSize();
}

// transforma o evento em texto, ex.: "ctrl+shift+z"
function combo(e) {
  if (["Control", "Shift", "Alt", "Meta", "AltGraph"].includes(e.key))
    return "";
  const k = e.key === " " ? "space" : e.key.toLowerCase();
  const mod = e.ctrlKey || e.metaKey;
  return (
    (mod ? "ctrl+" : "") +
    (e.altKey ? "alt+" : "") +
    (e.shiftKey && (mod || k.length > 1) ? "shift+" : "") +
    k
  );
}

function renderKeys() {
  $("keylist").replaceChildren(
    ...Object.entries(actions).map(([id, [name]]) => {
      const row = document.createElement("div");
      row.className = "row";
      const label = document.createElement("span");
      label.textContent = name;
      const btn = document.createElement("button");
      btn.textContent =
        recording === id ? "Press a key..." : keys[id] || "none";
      btn.onclick = () => {
        recording = id;
        renderKeys();
      };
      row.append(label, btn);
      return row;
    }),
  );
}

function saveKeys() {
  try {
    localStorage.setItem("prancheta-atalhos", JSON.stringify(keys));
  } catch {}
}

$("keysbtn").onclick = () => {
  recording = null;
  renderKeys();
  $("keys").showModal();
};
$("keysclose").onclick = () => $("keys").close();
$("keys").onclose = () => (recording = null);
$("keysreset").onclick = () => {
  keys = defaults();
  recording = null;
  saveKeys();
  renderKeys();
};

addEventListener("keydown", (e) => {
  if (e.target.matches('input[type="text"], input[type="password"]')) return;
  const k = combo(e);
  if ($("keys").open) {
    if (!recording) return;
    e.preventDefault();
    if (!k) return;
    if (k !== "escape") {
      // se a tecla já era usada, sai da outra ação
      for (const id in keys) if (keys[id] === k) keys[id] = "";
      keys[recording] = k;
      saveKeys();
    }
    recording = null;
    renderKeys();
    return;
  }
  const id = Object.keys(actions).find((a) => keys[a] === k);
  if (id) {
    e.preventDefault();
    actions[id][2]();
  }
});

/* ===== Salvar PNG ===== */

/* ===== Cores (HSB) ===== */
let hsv = [0, 0, 11];
let mode = "quadrado";
const wheel = $("wheel");
const wx = wheel.getContext("2d");
const ranges = [...document.querySelectorAll("#sliders input")];

function rgb(h, s, v) {
  s /= 100;
  v /= 100;
  const f = (n) => {
    const k = (n + h / 60) % 6;
    return Math.round(255 * (v - v * s * Math.max(0, Math.min(k, 4 - k, 1))));
  };
  return [f(5), f(3), f(1)];
}
const toHex = (a) =>
  "#" + a.map((n) => n.toString(16).padStart(2, "0")).join("");

function setColor(hex) {
  const [R, G, B] = [1, 3, 5].map((i) => parseInt(hex.substr(i, 2), 16) / 255);
  const max = Math.max(R, G, B);
  const d = max - Math.min(R, G, B);
  let H = hsv[0];
  if (d) {
    if (max === R) H = 60 * (((G - B) / d + 6) % 6);
    else if (max === G) H = 60 * ((B - R) / d + 2);
    else H = 60 * ((R - G) / d + 4);
  }
  hsv = [H, max ? (d / max) * 100 : 0, max * 100];
  $("color").value = hex;
  paintPicker();
  if (brush === "borracha") pick("redondo");
}

function setHsv(h, s, v) {
  hsv = [h, s, v];
  $("color").value = toHex(rgb(h, s, v));
  paintPicker();
  if (brush === "borracha") pick("redondo");
}

function marker(x, y) {
  [
    ["#0008", 7.5],
    ["#fff", 6],
  ].forEach(([color, radius]) => {
    wx.strokeStyle = color;
    wx.lineWidth = 2;
    wx.beginPath();
    wx.arc(x, y, radius, 0, 7);
    wx.stroke();
  });
}

function paintPicker() {
  const [H, S, V] = hsv;
  const hex = $("color").value;
  $("colorbtn").style.background = hex;
  $("railchip").style.background = hex;
  $("wheelbtn").style.setProperty("--c", hex);
  $("hex").value = hex.toUpperCase();
  ranges.forEach((input, i) => {
    input.value = Math.round(hsv[i]);
    input.previousElementSibling.textContent = Math.round(hsv[i]);
  });
  // cada slider mostra o resultado de movê-lo
  const tracks = [
    "linear-gradient(to right,#f00,#ff0,#0f0,#0ff,#00f,#f0f,#f00)",
    `linear-gradient(to right,${toHex(rgb(H, 0, V))},${toHex(rgb(H, 100, V))})`,
    `linear-gradient(to right,#000,${toHex(rgb(H, S, 100))})`,
  ];
  ranges.forEach((input, i) => input.style.setProperty("--track", tracks[i]));
  $("op").style.setProperty(
    "--track",
    `linear-gradient(to right,transparent,${hex}), repeating-conic-gradient(#999 0 25%,#ddd 0 50%) 0 0/8px 8px`,
  );
  drawWheel();
}

function fill(style) {
  wx.fillStyle = style;
  wx.fillRect(0, 0, 440, 440);
}
let shape = store("shape") === "triangle" ? "triangle" : "square";
const layer = document.createElement("canvas");
layer.width = layer.height = 440;

// square: saturation (x) and brightness (y)
function drawSquare() {
  const [H, S, V] = hsv;
  fill(toHex(rgb(H, 100, 100)));
  [
    [440, 0, "#fff", "#fff0"],
    [0, 440, "#0000", "#000"],
  ].forEach(([x, y, from, to]) => {
    const g = wx.createLinearGradient(0, 0, x, y);
    g.addColorStop(0, from);
    g.addColorStop(1, to);
    fill(g);
  });
  wx.setTransform(2, 0, 0, 2, 0, 0);
  marker((S / 100) * 220, 220 - (V / 100) * 220);
}

// triangle corners: pure hue (200,110), white (65,32), black (65,188)
let layerHue = null;
function drawTriangle() {
  const [H, S, V] = hsv;
  wx.clearRect(0, 0, 440, 440);
  const ring = wx.createConicGradient(0, 220, 220);
  for (let i = 0; i <= 6; i++) {
    ring.addColorStop(i / 6, toHex(rgb(i * 60, 100, 100)));
  }
  wx.fillStyle = ring;
  wx.beginPath();
  wx.arc(220, 220, 216, 0, Math.PI * 2);
  wx.arc(220, 220, 184, 0, Math.PI * 2, true);
  wx.fill();

  const hue = rgb(H, 100, 100);
  if (layerHue !== H) {
    layerHue = H;
    const lx = layer.getContext("2d");
    const img = lx.createImageData(440, 440);
    for (let y = 62; y < 378; y++) {
      for (let x = 128; x < 402; x++) {
        const p = triangle(x / 2, y / 2);
        const i = (y * 440 + x) * 4;
        for (let n = 0; n < 3; n++) img.data[i + n] = p.h * hue[n] + p.w * 255;
        img.data[i + 3] = 255;
      }
    }
    lx.putImageData(img, 0, 0);
  }
  wx.save();
  wx.beginPath();
  wx.moveTo(400, 220);
  wx.lineTo(130, 64);
  wx.lineTo(130, 376);
  wx.clip();
  wx.drawImage(layer, 0, 0);
  wx.restore();

  wx.setTransform(2, 0, 0, 2, 0, 0);
  const rad = (H * Math.PI) / 180;
  marker(110 + Math.cos(rad) * 100, 110 + Math.sin(rad) * 100);
  const ph = (S / 100) * (V / 100);
  const pw = (V / 100) * (1 - S / 100);
  marker(65 + 135 * ph, 187.94 - 77.94 * ph - 155.88 * pw);
}

// point to barycentric weights: h = pure hue, w = white
function triangle(x, y) {
  const h = Math.max(0, Math.min(1, (x - 65) / 135));
  const w = Math.max(0, Math.min(1 - h, (187.94 - 77.94 * h - y) / 155.88));
  return { h, w };
}

function drawWheel() {
  wx.setTransform(1, 0, 0, 1, 0, 0);
  if (shape === "triangle") drawTriangle();
  else drawSquare();
}

function setShape(name) {
  shape = name;
  store("shape", name);
  for (const b of $("shapes").children) {
    b.setAttribute("aria-pressed", b.dataset.shape === name);
  }
  paintPicker();
}
$("shapes").onclick = (e) =>
  e.target.dataset.shape && setShape(e.target.dataset.shape);

let zone = null;
function wheelInput(e) {
  const box = wheel.getBoundingClientRect();
  const x = ((e.clientX - box.left) * 220) / box.width;
  const y = ((e.clientY - box.top) * 220) / box.height;
  const clamp = (n) => Math.max(0, Math.min(100, n));
  if (e.type === "pointerdown") {
    const onRing = shape === "triangle" && Math.hypot(x - 110, y - 110) >= 91;
    zone = onRing ? "ring" : "area";
  }
  if (zone === "ring") {
    const deg = (Math.atan2(y - 110, x - 110) * 180) / Math.PI;
    setHsv((deg + 360) % 360, hsv[1], hsv[2]);
  } else if (shape === "triangle") {
    const p = triangle(x, y);
    const v = p.h + p.w;
    setHsv(hsv[0], v ? (p.h / v) * 100 : hsv[1], v * 100);
  } else {
    setHsv(hsv[0], clamp(x / 2.2), clamp(100 - y / 2.2));
  }
}
wheel.onpointerdown = (e) => {
  wheel.setPointerCapture(e.pointerId);
  wheelInput(e);
};
wheel.onpointermove = (e) => zone && wheelInput(e);
wheel.onpointerup = wheel.onpointercancel = () => (zone = null);
ranges.forEach((input) => {
  input.oninput = () => setHsv(...ranges.map((x) => +x.value));
});

function showDock(visible) {
  $("dock").hidden = !visible;
  $("dockbtn").setAttribute("aria-pressed", visible);
}
$("dockbtn").onclick = () => showDock($("dock").hidden);
showDock(true);
$("hex").onchange = (e) => {
  const code = e.target.value.trim().replace(/^#?/, "#").toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(code)) setColor(code);
  else paintPicker();
};
setColor($("color").value);

/* ===== Conta-gotas ===== */
let previousBrush = "redondo";
function eyedrop(source, x, y) {
  const one = document.createElement("canvas");
  one.width = one.height = 1;
  const g = one.getContext("2d");
  g.fillStyle = "#fff";
  g.fillRect(0, 0, 1, 1);
  g.drawImage(source, Math.floor(x), Math.floor(y), 1, 1, 0, 0, 1, 1);
  const back = previousBrush;
  try {
    setColor(toHex([...g.getImageData(0, 0, 1, 1).data].slice(0, 3)));
  } catch {
    // o servidor da imagem não permite ler os pixels
    status("Can't pick colors from this image.");
    return;
  }
  if (altHeld) altPicked = true;
  else pick(back === "borracha" ? "redondo" : back);
}

/* ===== Contorno do pincel ===== */
let cursorPos = null;
function updateCursor() {
  const el = $("cursor");
  el.hidden = !cursorPos || brush === "contagotas";
  cv.style.cursor = brush === "contagotas" ? "crosshair" : "none";
  if (el.hidden) return;
  el.style.left = (cursorPos.x / cv.width) * 100 + "%";
  el.style.top = (cursorPos.y / cv.height) * 100 + "%";
  el.style.width = ($("size").value / cv.width) * 100 + "%";
}
["pointermove", "pointerdown"].forEach((type) => {
  cv.addEventListener(type, (e) => {
    cursorPos = pos(e);
    updateCursor();
  });
});
cv.addEventListener("pointerleave", () => {
  cursorPos = null;
  updateCursor();
});
$("size").addEventListener("input", updateCursor);
addEventListener("keyup", updateCursor);
addEventListener("keydown", () => requestAnimationFrame(updateCursor));

/* ===== Divisão arrastável ===== */
const split = $("split");
const main = document.querySelector("main");
let percent = 50;
function setSplit(p) {
  percent = Math.max(20, Math.min(80, p));
  main.style.setProperty("--split", percent + "%");
}
split.onpointerdown = (e) => split.setPointerCapture(e.pointerId);
split.onpointermove = (e) => {
  if (!split.hasPointerCapture(e.pointerId)) return;
  const box = main.getBoundingClientRect();
  const vertical = matchMedia("(max-width: 700px)").matches;
  setSplit(
    vertical
      ? ((e.clientY - box.top) / box.height) * 100
      : ((e.clientX - box.left) / box.width) * 100,
  );
};
split.ondblclick = () => setSplit(50);
split.onkeydown = (e) => {
  if (e.key === "ArrowLeft" || e.key === "ArrowUp") setSplit(percent - 2);
  if (e.key === "ArrowRight" || e.key === "ArrowDown") setSplit(percent + 2);
};

/* ===== Ícones ===== */
const icons = {
  redondo: "M12 5a7 7 0 100 14 7 7 0 000-14zM12 9a3 3 0 100 6 3 3 0 000-6z",
  macio:
    "M12 3v2M12 19v2M3 12h2M19 12h2M6 6l1 1M17 17l1 1M6 18l1-1M17 7l1-1M12 8a4 4 0 100 8 4 4 0 000-8z",
  mapa: "M12 3l3 11-3 7-3-7zM12 3v12",
  caneta: "M12 3l7 9-4 8H9l-4-8zM12 3v9M12 12v.1",
  marcador: "M9 14l-3 4v2h5l2-2M9 14l8-10 4 4-8 10zM3 22h18",
  spray: "M7 10h8v11H7zM9 10V6h4v4M17 5h.1M20 3h.1M20 8h.1M17 9h.1",
  borracha: "M4 15L14 5l6 6-9 9H8zM9 10l6 6M11 20h10",
  contagotas:
    "M13 7l4 4M15 9l3.5-3.5a2.1 2.1 0 00-3-3L12 6M11 5l8 8M14 9l-9 9-2 3 1-1 3-1 9-9",
  undo: "M9 6L4 11l5 5M4 11h10a6 6 0 010 12",
  redo: "M15 6l5 5-5 5M20 11H10a6 6 0 000 12",
  clear: "M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14",
};
for (const [name, path] of Object.entries(icons)) {
  const button = document.querySelector(`[data-b="${name}"]`) || $(name);
  button.title = button.textContent.trim();
  button.setAttribute("aria-label", button.title);
  button.innerHTML = `<svg viewBox="0 0 24 24"><path d="${path}"/></svg>`;
}

/* ===== Alt segurado: conta-gotas temporário ===== */
let altHeld = false;
let altPicked = false;

function releaseAlt() {
  if (!altHeld) return;
  altHeld = false;
  // se pegou uma cor enquanto usava a borracha, volta para o lápis
  pick(altPicked && previousBrush === "borracha" ? "redondo" : previousBrush);
  updateCursor();
}

addEventListener("keydown", (e) => {
  if (e.key !== "Alt" || $("keys").open) return;
  e.preventDefault(); // impede o navegador de focar o menu
  if (altHeld || pid !== null || brush === "contagotas") return;
  altHeld = true;
  altPicked = false;
  pick("contagotas");
  updateCursor();
});
addEventListener("keyup", (e) => {
  if (e.key !== "Alt") return;
  e.preventDefault();
  releaseAlt();
});
addEventListener("blur", releaseAlt);

/* ===== Referências online ===== */
// várias buscas por categoria, para ter mais variedade
const queries = {
  retrato: [
    "portrait woman face",
    "portrait man face",
    "headshot",
    "old man portrait",
    "old woman portrait",
    "actor portrait",
    "actress portrait",
    "street portrait face",
  ],
  paisagem: [
    "landscape",
    "mountain landscape",
    "valley",
    "coast",
    "forest",
    "lake",
    "desert",
    "countryside",
  ],
  natureza: [
    "still life photography",
    "still life fruit",
    "still life flowers",
    "still life bottles",
    "still life vase",
    "still life food",
  ],
  animais: ["mammal", "bird", "horse", "dog", "cat", "wildlife"],
  arquitetura: [
    "building facade",
    "cathedral",
    "house",
    "bridge",
    "castle",
    "interior architecture",
  ],
};
// palavras no título ou nas etiquetas que descartam a imagem
const banned =
  /\b(map|logo|diagram|chart|poster|screenshot|drawing|painting|illustration|engraving|stamp|coin|document)s?\b/i;
const bannedPortrait =
  /\b(monkey|ape|gorilla|chimpanzee|orangutan|animal|dog|cat|statue|sculpture|bust|doll|mannequin|mask|figurine|puppet|toy|group|crowd|cosplay)s?\b/i;

const refs = []; // histórico
const seen = new Set();
let current = -1;
let category = "";
let queue = [];
let ready = null; // próxima imagem, já buscada e conferida
let busy = false;

function store(key, value) {
  try {
    if (value === undefined) return localStorage.getItem("prancheta-" + key);
    localStorage.setItem("prancheta-" + key, value);
  } catch {}
  return null;
}

function status(text) {
  $("status").textContent = text;
  if (current >= 0)
    showCredit(
      text || refs[current].credit || "",
      text ? "" : refs[current].link,
    );
}

function showCredit(text, url) {
  const box = $("credit");
  const el = document.createElement(url?.startsWith("https://") ? "a" : "span");
  el.textContent = text;
  if (el.tagName === "A") {
    el.href = url;
    el.target = "_blank";
    el.rel = "noopener";
  }
  box.replaceChildren(el);
  box.hidden = !text;
}

function showRef(i) {
  current = i;
  const item = refs[i];
  const img = $("img");
  img.crossOrigin = "anonymous";
  img.onerror = () => {
    if (img.hasAttribute("crossorigin")) {
      img.removeAttribute("crossorigin");
      img.src = item.src;
    } else status("The image didn't load. Click Next.");
  };
  img.src = item.src;
  $("empty").hidden = true;
  $("view").style.display = "grid";
  $("tools2").style.display = "flex";
  ref.classList.add("has");
  z = 1;
  ox = oy = 0;
  show();
  showCredit(item.credit || "", item.link);
  updateNav();
}

function addRef(item) {
  refs.push(item);
  showRef(refs.length - 1);
}

function updateNav() {
  $("prev").disabled = current <= 0;
  $("next").disabled = busy || (current >= refs.length - 1 && !category);
}

const pickOne = (list) => list[Math.floor(Math.random() * list.length)];
const shuffle = (list) => list.sort(() => Math.random() - 0.5);
async function getJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(res.status);
  return res.json();
}

async function fromOpenverse(q) {
  const page = 1 + Math.floor(Math.random() * 5);
  const data = await getJson(
    `https://api.openverse.org/v1/images/?q=${encodeURIComponent(q)}&category=photograph&page_size=20&page=${page}`,
  );
  return data.results.map((p) => ({
    src: p.url,
    width: p.width,
    words: [p.title, ...(p.tags || []).map((t) => t.name)].join(" "),
    credit: `${p.title || "Untitled"} by ${p.creator || "unknown author"} (${p.license.toUpperCase()}, via Openverse)`,
    link: p.foreign_landing_url,
  }));
}

async function fromCommons(q, name) {
  // paisagens, animais e arquitetura: só a seleção de imagens de qualidade
  const quality = ["paisagem", "animais", "arquitetura"].includes(name);
  const search = `filetype:bitmap ${q}${quality ? ' incategory:"Quality images"' : ""}`;
  const offset = Math.floor(Math.random() * (name === "natureza" ? 100 : 300));
  const data = await getJson(
    "https://commons.wikimedia.org/w/api.php?action=query&format=json&origin=*" +
      "&generator=search&gsrnamespace=6&gsrlimit=50" +
      `&gsrsearch=${encodeURIComponent(search)}&gsroffset=${offset}` +
      "&prop=imageinfo&iiprop=url|size|mime|extmetadata&iiurlwidth=1280",
  );
  return Object.values(data.query?.pages || {})
    .filter((p) => p.imageinfo?.[0].mime === "image/jpeg")
    .map((p) => {
      const info = p.imageinfo[0];
      const meta = info.extmetadata || {};
      const author = (meta.Artist?.value || "").replace(/<[^>]*>/g, "").trim();
      return {
        src: info.thumburl,
        width: info.width,
        words: `${p.title} ${meta.Categories?.value || ""}`.replace(
          /[_|:]/g,
          " ",
        ),
        credit: `${author || "Unknown author"} (${meta.LicenseShortName?.value || "see license"}, Wikimedia Commons)`,
        link: info.descriptionurl,
      };
    });
}

async function search(name) {
  const q = pickOne(queries[name]);
  const found = await Promise.allSettled([
    fromOpenverse(q),
    fromCommons(q, name),
  ]);
  if (found.every((f) => f.status === "rejected")) throw new Error("rede");
  return shuffle(found.flatMap((f) => f.value || [])).filter((item) => {
    if (!item.src || seen.has(item.src)) return false;
    if (item.width && item.width < 700) return false;
    if (banned.test(item.words)) return false;
    return name !== "retrato" || !bannedPortrait.test(item.words);
  });
}

/* ===== Filtro de rosto humano (MediaPipe) ===== */
const MEDIAPIPE =
  "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14";
let detector = null;

function getDetector() {
  detector ||= (async () => {
    const lib = await import(MEDIAPIPE + "/vision_bundle.mjs");
    const files = await lib.FilesetResolver.forVisionTasks(MEDIAPIPE + "/wasm");
    return lib.FaceDetector.createFromOptions(files, {
      baseOptions: {
        modelAssetPath:
          "https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite",
      },
      runningMode: "IMAGE",
      minDetectionConfidence: 0.75,
    });
  })().catch(() => {
    detector = null;
    throw new Error("detector");
  });
  return detector;
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    const timeout = setTimeout(() => reject(new Error("demorou")), 10000);
    img.onload = () => {
      clearTimeout(timeout);
      resolve(img);
    };
    img.onerror = () => {
      clearTimeout(timeout);
      reject(new Error("erro"));
    };
    img.src = src;
  });
}

// retrato: exatamente um rosto, grande o bastante na foto
async function accept(item, name) {
  const face = name === "retrato" ? await getDetector() : null;
  try {
    const img = await loadImage(item.src);
    if (!face) return true;
    const { detections } = face.detect(img);
    return (
      detections.length === 1 &&
      detections[0].boundingBox.width >= img.naturalWidth * 0.2
    );
  } catch {
    return false;
  }
}

async function findNext(name) {
  if (name === "local") return localRefs[localIndex++ % localRefs.length];
  let tries = 0;
  for (let round = 0; round < 6 && tries < 80; round++) {
    if (name !== category) return null;
    if (!queue.length) queue = await search(name);
    while (queue.length && tries < 80 && name === category) {
      const item = queue.shift();
      tries++;
      if (seen.has(item.src)) continue;
      seen.add(item.src);
      if (await accept(item, name)) return item;
    }
  }
  return null;
}

function prefetch() {
  ready = findNext(category);
  ready.catch(() => {});
}

async function nextRef() {
  if (current < refs.length - 1) return showRef(current + 1);
  if (!category || busy) return;
  busy = true;
  updateNav();
  status("Searching for an image...");
  const wanted = category;
  try {
    if (!ready) prefetch();
    const item = await ready;
    if (wanted !== category) return;
    ready = null;
    if (item) {
      status("");
      addRef(item);
      prefetch();
    } else status("Nothing found. Click Next to try again.");
  } catch (err) {
    ready = null;
    status(
      err.message === "detector"
        ? "Couldn't load the face filter. Check your connection."
        : "Couldn't search. Try again shortly.",
    );
  } finally {
    busy = false;
    updateNav();
    if (wanted !== category) nextRef();
  }
}

function chooseCategory(name) {
  store("category", name);
  category = name;
  $("category").value = name;
  queue = [];
  ready = null;
  current = refs.length - 1;
  nextRef();
}
document.querySelectorAll("[data-cat]").forEach((b) => {
  b.onclick = () => chooseCategory(b.dataset.cat);
});
$("category").onchange = (e) => chooseCategory(e.target.value);
$("next").onclick = nextRef;
$("prev").onclick = () => current > 0 && showRef(current - 1);

/* ===== Timer ===== */
let remaining = +$("duration").value;
let ticking = null;

function paintClock() {
  const m = String(Math.floor(remaining / 60)).padStart(2, "0");
  const s = String(remaining % 60).padStart(2, "0");
  $("clock").textContent = `${m}:${s}`;
}
function stopClock() {
  clearInterval(ticking);
  ticking = null;
  $("startbtn").textContent = "Start";
}
function resetClock() {
  stopClock();
  remaining = +$("duration").value;
  $("clock").classList.remove("done");
  paintClock();
}
$("startbtn").onclick = () => {
  if (ticking) return stopClock();
  if (!remaining) resetClock();
  const end = Date.now() + remaining * 1000;
  $("startbtn").textContent = "Pause";
  ticking = setInterval(async () => {
    remaining = Math.max(0, Math.ceil((end - Date.now()) / 1000));
    paintClock();
    if (remaining) return;
    stopClock();
    $("clock").classList.add("done");
    if (session) return advanceSession();
    // troca a imagem e reinicia o tempo
    if (!category && refs.length < 2) return;
    if ($("autoclear").checked) $("clear").click(); // Desfazer recupera
    if (!category && current >= refs.length - 1) showRef(0);
    else await nextRef();
    resetClock();
    $("startbtn").click();
  }, 250);
};
$("resetbtn").onclick = resetClock;
$("duration").onchange = resetClock;

/* ===== Tema e opções ===== */
function setTheme(theme) {
  document.documentElement.dataset.theme = theme;
  $("themebtn").textContent = theme === "dark" ? "Light mode" : "Dark mode";
}
setTheme(store("tema") || "dark");
$("themebtn").onclick = () => {
  const theme =
    document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  setTheme(theme);
  store("tema", theme);
};
$("autoclear").checked = store("autoclear") !== "0";
$("autoclear").onchange = () =>
  store("autoclear", $("autoclear").checked ? "1" : "0");
$("opttabs").onclick = (e) => {
  const tab = e.target.dataset.tab;
  if (!tab) return;
  recording = null;
  renderKeys();
  for (const name of ["geral", "atalhos"]) {
    $("tab-" + name).hidden = name !== tab;
  }
  for (const b of $("opttabs").children) {
    b.setAttribute("aria-pressed", b.dataset.tab === tab);
  }
};

// o rótulo dos pincéis já aparece pelo CSS
document
  .querySelectorAll("#brushes button")
  .forEach((b) => b.removeAttribute("title"));

/* ===== Janela de cores flutuante ===== */
const dock = $("dock");
function placeDock(x, y) {
  const maxX = innerWidth - dock.offsetWidth;
  const maxY = innerHeight - dock.offsetHeight;
  dock.style.left = Math.max(0, Math.min(x, maxX)) + "px";
  dock.style.top = Math.max(0, Math.min(y, maxY)) + "px";
}
let grab = null;
$("grip").onpointerdown = (e) => {
  if (e.target.closest("#more, #min, #pin")) return;
  grab = { x: e.clientX - dock.offsetLeft, y: e.clientY - dock.offsetTop };
  $("grip").setPointerCapture(e.pointerId);
};
$("grip").onpointermove = (e) => {
  if (grab) placeDock(e.clientX - grab.x, e.clientY - grab.y);
};
$("grip").onpointerup = $("grip").onpointercancel = () => {
  grab = null;
  store("cor-pos", `${dock.offsetLeft},${dock.offsetTop}`);
};
$("more").onclick = () => {
  const open = dock.classList.toggle("open");
  $("more").setAttribute("aria-pressed", open);
  placeDock(dock.offsetLeft, dock.offsetTop);
};
$("dockbtn").addEventListener("click", () =>
  placeDock(dock.offsetLeft, dock.offsetTop),
);
addEventListener("resize", () => placeDock(dock.offsetLeft, dock.offsetTop));
const saved = store("cor-pos")?.split(",").map(Number);
placeDock(...(saved || [72, innerHeight - 240]));

setShape(shape);

/* ===== Submenu de pincéis ===== */
const painters = ["redondo", "caneta", "macio", "mapa", "spray", "marcador"];
let lastBrush = "redondo";
try {
  const data = JSON.parse(store("brushes")) || {};
  for (const id in data) if (opts[id]) Object.assign(opts[id], data[id]);
} catch {}

function syncBrush() {
  syncSize();
  if (painters.includes(brush)) lastBrush = brush;
  const svg = document.querySelector(`[data-b="${lastBrush}"] svg`);
  $("brushbtn").replaceChildren(svg.cloneNode(true));
  $("brushbtn").setAttribute("aria-pressed", painters.includes(brush));
  for (const label of document.querySelectorAll("[data-o]")) {
    const value = opts[lastBrush][label.dataset.o];
    label.hidden = value === undefined;
    label.querySelector("input").value = value ?? 0;
    label.querySelector("output").textContent = value ?? "";
  }
}
for (const b of $("types").children) {
  const name = document.createElement("span");
  name.textContent = b.title;
  b.append(name);
}
$("types").onclick = (e) => e.target.dataset.b && pick(e.target.dataset.b);
$("brushbtn").onclick = () => {
  if (!painters.includes(brush)) pick(lastBrush);
  $("brushmenu").hidden = !$("brushmenu").hidden;
};
document.querySelectorAll("[data-o] input").forEach((input) => {
  input.oninput = () => {
    opts[lastBrush][input.parentElement.dataset.o] = +input.value;
    store("brushes", JSON.stringify(opts));
    syncBrush();
  };
});
syncBrush();

/* ===== Tamanho da janela de cores ===== */
function sizeDock(width) {
  const max = Math.max(150, Math.min(380, innerHeight - 220));
  $("dock").style.width = Math.max(150, Math.min(width, max)) + "px";
}
const sizer = $("sizer");
sizer.onpointerdown = (e) => sizer.setPointerCapture(e.pointerId);
sizer.onpointermove = (e) => {
  if (sizer.hasPointerCapture(e.pointerId)) {
    sizeDock(e.clientX - $("dock").offsetLeft + 4);
  }
};
sizer.onpointerup = () => {
  store("cor-w", $("dock").offsetWidth);
  placeDock($("dock").offsetLeft, $("dock").offsetTop);
};
sizeDock(+store("cor-w") || 184);
// fecha o submenu ao clicar fora dele
addEventListener("pointerdown", (e) => {
  if (!e.target.closest("#brushmenu, #brushbtn")) $("brushmenu").hidden = true;
});

/* ===== Abre o site já com uma referência ===== */
(async () => {
  const saved = store("category");
  category = queries[saved] ? saved : "retrato";
  $("category").value = category;
  await nextRef();
  // se o filtro de rostos falhar, tenta uma categoria sem ele
  if (current < 0 && category === "retrato") {
    category = "natureza";
    $("category").value = category;
    ready = null;
    queue = [];
    await nextRef();
  }
})();

/* ===== Minimizar a janela de cores ===== */
function minimizeDock(small) {
  dock.classList.toggle("min", small);
  $("min").textContent = small ? "▢" : "−";
  $("min").title = small ? "Expand" : "Minimize";
  $("min").setAttribute(
    "aria-label",
    small ? "Expand color picker" : "Minimize color picker",
  );
  store("cor-min", small ? "1" : "0");
  // evita que a janela expandida saia da tela
  placeDock(dock.offsetLeft, dock.offsetTop);
}
$("min").onclick = () => minimizeDock(!dock.classList.contains("min"));
minimizeDock(store("cor-min") === "1");

/* ===== Atalho para a roda de cores na barra lateral ===== */
$("wheelbtn").onclick = () => {
  const closed = $("dock").hidden || dock.classList.contains("min");
  showDock(closed);
  if (closed) minimizeDock(false);
};

/* ===== Ícone do conta-gotas ===== */
document.querySelector('[data-b="contagotas"] svg').innerHTML =
  '<path d="M4 20v-3l9-9 3 3-9 9zM4 20l-1.5 1.5"/>' +
  '<path style="fill: currentColor" d="M11 6l1.5-1.5 1.5 1.5 2.500-2.500a2.830 2.830 0 014 4L18 10l1.5 1.5L18 13z"/>';

/* ===== Rodinha do mouse muda o tamanho do pincel ===== */
cv.addEventListener(
  "wheel",
  (e) => {
    e.preventDefault();
    if (!e.deltaY) return;
    resize(-e.deltaY);
    updateCursor();
  },
  { passive: false },
);

/* ===== Sem menu do botão direito ===== */
addEventListener("contextmenu", (e) => {
  if (!e.target.closest('input[type="text"]')) e.preventDefault();
});
// se o sistema interromper o ponteiro, o traço é finalizado
cv.addEventListener("lostpointercapture", (e) => cv.onpointerup(e));

/* ===== Botão de apagar tudo com texto ===== */
$("clear").insertAdjacentHTML("beforeend", "<span>Clear all</span>");

/* ===== Slider de tamanho em escala exponencial (1 a 4000) ===== */
function syncSize() {
  $("sizebar").value = (Math.log($("size").value) / Math.log(4000)) * 1000;
}
$("sizebar").oninput = (e) => {
  $("size").value = Math.round(4000 ** (e.target.value / 1000));
  $("size").dispatchEvent(new Event("input"));
};
syncSize();

/* ===== Opacidade e fluxo em porcentagem ===== */
function showPercent(id) {
  const value = $(id).value;
  $(id + "v").textContent = value + "%";
  if (id === "flow") {
    $(id).style.setProperty(
      "--track",
      `linear-gradient(to right, var(--ink) ${value}%, var(--hover) ${value}%)`,
    );
  }
}
["op", "flow"].forEach((id) => {
  $(id).addEventListener("input", () => showPercent(id));
  showPercent(id);
});

/* ===== Zoom, giro e espelho da tela ===== */
const sheet = cv.parentElement;
const paint = cv.closest("section");
const cam = { z: 1, x: 0, y: 0, a: 0, flip: 1 };
let spaceHeld = false;
let panFrom = null;

let measured = null;
function measure() {
  if (!measured) {
    const box = sheet.getBoundingClientRect();
    measured = {
      x: box.left + box.width / 2,
      y: box.top + box.height / 2,
      w: sheet.offsetWidth,
      h: sheet.offsetHeight,
    };
    requestAnimationFrame(() => (measured = null));
  }
  return measured;
}
function applyCam() {
  measured = null;
  sheet.style.transform = `translate(${cam.x}px,${cam.y}px) rotate(${cam.a}deg) scale(${cam.z * cam.flip},${cam.z})`;
}
// converte o ponto da tela do navegador para o desenho
function toCanvas(e) {
  const frame = measure();
  const dx = e.clientX - frame.x;
  const dy = e.clientY - frame.y;
  const rad = (-cam.a * Math.PI) / 180;
  const x = (dx * Math.cos(rad) - dy * Math.sin(rad)) / (cam.z * cam.flip);
  const y = (dx * Math.sin(rad) + dy * Math.cos(rad)) / cam.z;
  return {
    x: (x / frame.w + 0.5) * cv.width,
    y: (y / frame.h + 0.5) * cv.height,
  };
}
const camActions = {
  in: () => (cam.z = Math.min(8, cam.z * 1.25)),
  out: () => (cam.z = Math.max(0.25, cam.z / 1.25)),
  left: () => (cam.a -= 15),
  right: () => (cam.a += 15),
  mirror: () => {
    cam.flip *= -1;
    cam.a *= -1;
    cam.x *= -1;
  },
  reset: () => Object.assign(cam, { z: 1, x: 0, y: 0, a: 0, flip: 1 }),
};
function camDo(name) {
  camActions[name]();
  applyCam();
}
paint.addEventListener(
  "wheel",
  (e) => {
    if (!e.ctrlKey) return;
    e.preventDefault();
    e.stopPropagation();
    camDo(e.deltaY < 0 ? "in" : "out");
  },
  { passive: false, capture: true },
);
paint.addEventListener(
  "pointerdown",
  (e) => {
    if (!(spaceHeld || e.button === 1) || e.target.closest("#viewbar")) return;
    e.preventDefault();
    e.stopPropagation();
    panFrom = { x: e.clientX - cam.x, y: e.clientY - cam.y };
    paint.setPointerCapture(e.pointerId);
  },
  true,
);
paint.addEventListener("pointermove", (e) => {
  if (!panFrom) return;
  cam.x = e.clientX - panFrom.x;
  cam.y = e.clientY - panFrom.y;
  applyCam();
});
paint.addEventListener("pointerup", () => (panFrom = null));
addEventListener("keydown", (e) => {
  if (e.code !== "Space" || e.target.matches("input, select")) return;
  e.preventDefault();
  spaceHeld = true;
});
addEventListener("keyup", (e) => {
  if (e.code === "Space") spaceHeld = false;
});

/* ===== Tamanho da tela ===== */
function setSize(width, height) {
  cv.width = st.width = width;
  cv.height = st.height = height;
  sheet.style.aspectRatio = `${width} / ${height}`;
  sheet.style.width = `min(100cqw, ${(width / height) * 100}cqh)`;
  measured = null;
  const value = `${width}x${height}`;
  const select = $("canvassize");
  if (![...select.options].some((o) => o.value === value)) {
    select.add(new Option(`${width} × ${height}`, value), select.length - 1);
  }
  select.value = value;
}
// muda o tamanho mantendo o desenho inteiro, centralizado
function resizeCanvas(width, height) {
  if (pid !== null) return;
  const old = makeCanvas(cv.width, cv.height);
  old.getContext("2d").drawImage(cv, 0, 0);
  pushUndo();
  setSize(width, height);
  const scale = Math.min(width / old.width, height / old.height);
  const w = old.width * scale;
  const h = old.height * scale;
  c.drawImage(old, (width - w) / 2, (height - h) / 2, w, h);
  camDo("reset");
  changed();
  autosave();
}
$("canvassize").onchange = (e) => {
  if (e.target.value === "custom") {
    e.target.value = `${cv.width}x${cv.height}`;
    $("cw").value = cv.width;
    $("ch").value = cv.height;
    return $("sizedlg").showModal();
  }
  resizeCanvas(...e.target.value.split("x").map(Number));
  e.target.blur();
};
$("sizecancel").onclick = () => $("sizedlg").close();
$("sizeapply").onclick = () => {
  const limit = (id) =>
    Math.max(200, Math.min(4000, Math.round($(id).value) || 200));
  resizeCanvas(limit("cw"), limit("ch"));
  $("sizedlg").close();
};

function flatten() {
  const out = makeCanvas(cv.width, cv.height);
  const g = out.getContext("2d");
  g.fillStyle = "#fff";
  g.fillRect(0, 0, out.width, out.height);
  g.drawImage(cv, 0, 0);
  return out;
}
$("save").onclick = () =>
  flatten().toBlob((blob) => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "my-drawing.png";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });
$("clear").onclick = () => {
  pushUndo();
  c.clearRect(0, 0, cv.width, cv.height);
  changed();
  autosave();
};
$("viewbar").onclick = (e) => {
  if (e.target.dataset.cam) camDo(e.target.dataset.cam);
};

/* ===== Salvamento automático (IndexedDB) ===== */
const database = new Promise((resolve, reject) => {
  const request = indexedDB.open("quiet-practice", 1);
  request.onupgradeneeded = () => request.result.createObjectStore("drawing");
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});
let saveTimer;
let restored = false;
const toBlob = (canvas) => new Promise((done) => canvas.toBlob(done));
async function saveNow() {
  if (!restored) return;
  const image = await toBlob(cv);
  const db = await database;
  db.transaction("drawing", "readwrite")
    .objectStore("drawing")
    .put({ image }, "last");
}
// compactar em PNG é pesado: só depois de uma pausa no desenho
function autosave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    if (pid !== null) return autosave();
    whenIdle(() => saveNow().catch(() => {}));
  }, 2500);
}
(async () => {
  try {
    const db = await database;
    const data = await new Promise((done) => {
      const request = db
        .transaction("drawing")
        .objectStore("drawing")
        .get("last");
      request.onsuccess = () => done(request.result);
    });
    if (data) {
      // "mine" e "theirs" vêm da versão antiga, com camadas
      const blobs = data.image ? [data.image] : [data.mine, data.theirs];
      const images = await Promise.all(
        blobs.map((blob) => createImageBitmap(blob)),
      );
      setSize(images[0].width, images[0].height);
      images.forEach((image) => c.drawImage(image, 0, 0));
    }
  } catch {}
  restored = true;
  changed();
})();
["undo", "redo"].forEach((id) => $(id).addEventListener("click", autosave));
addEventListener("visibilitychange", () => saveNow().catch(() => {}));

/* ===== Calendário de prática ===== */
const dayKey = (d) => `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
function practicedDays() {
  try {
    return new Set(JSON.parse(store("days")) || []);
  } catch {
    return new Set();
  }
}
cv.addEventListener("pointerup", () => {
  if (brush === "contagotas") return;
  autosave();
  const days = practicedDays();
  days.add(dayKey(new Date()));
  store("days", JSON.stringify([...days]));
});
function showCalendar() {
  const days = practicedDays();
  const back = (n) => {
    const d = new Date();
    d.setDate(d.getDate() - n);
    return d;
  };
  let streak = 0;
  let n = days.has(dayKey(back(0))) ? 0 : 1; // hoje ainda pode contar
  while (days.has(dayKey(back(n + streak)))) streak++;
  $("streaktext").textContent =
    `${streak} day${streak === 1 ? "" : "s"} in a row`;
  const total = 28 + new Date().getDay() + 1; // começa num domingo
  $("cells").replaceChildren(
    ...Array.from({ length: total }, (_, i) => {
      const date = back(total - 1 - i);
      const cell = document.createElement("span");
      cell.textContent = date.getDate();
      cell.className = days.has(dayKey(date)) ? "done" : "";
      cell.title = date.toLocaleDateString("en");
      return cell;
    }),
  );
  $("calendar").showModal();
}
$("streakbtn").onclick = showCalendar;
$("calclose").onclick = () => $("calendar").close();

/* ===== Sessão guiada ===== */
const defaultPlan = { 30: 5, 60: 3, 180: 2, 300: 1 };
let plan = { ...defaultPlan };
try {
  plan = JSON.parse(store("plan")) || plan;
} catch {}
const planSteps = () =>
  [...document.querySelectorAll("#plan input")].flatMap((input) =>
    Array(Math.max(0, Math.min(50, Math.floor(input.value) || 0))).fill(
      +input.dataset.sec,
    ),
  );
function showTotal() {
  const steps = planSteps();
  const minutes = Math.round(steps.reduce((a, b) => a + b, 0) / 6) / 10;
  $("plantotal").textContent = `${steps.length} drawings, ${minutes} min`;
}
document.querySelectorAll("#plan input").forEach((input) => {
  input.value = plan[input.dataset.sec] || 0;
  input.oninput = () => {
    plan[input.dataset.sec] = +input.value;
    store("plan", JSON.stringify(plan));
    showTotal();
  };
});
showTotal();
let session = null;
function runStep() {
  stopClock();
  $("clock").classList.remove("done");
  remaining = session.steps[session.i];
  paintClock();
  $("sessionbtn").textContent = `Stop ${session.i + 1}/${session.steps.length}`;
  $("startbtn").click();
}
function endSession(text = "Start session") {
  session = null;
  $("sessionbtn").textContent = text;
}
async function advanceSession() {
  if (++session.i >= session.steps.length) return endSession("Done! Again?");
  if ($("autoclear").checked) $("clear").click();
  const current_ = session;
  if (category) await nextRef();
  else if (refs.length > 1) showRef((current + 1) % refs.length);
  if (session === current_) runStep();
}
$("sessionbtn").onclick = () => {
  if (session) {
    endSession();
    return resetClock();
  }
  const steps = planSteps();
  if (!steps.length) return endSession("Add drawings in Options");
  session = { steps, i: 0 };
  runStep();
};
$("resetbtn").addEventListener("click", () => endSession());

/* ===== Modo foco ===== */
let focusMode = false;
$("focusbtn").onclick = () => {
  focusMode = !focusMode;
  $("focusbtn").setAttribute("aria-pressed", focusMode);
  if (focusMode) document.body.classList.add("hush");
};
cv.addEventListener("pointerdown", () => {
  if (focusMode) document.body.classList.add("hush");
});
// encostar no topo (ou Esc) mostra as barras de novo
addEventListener("pointermove", (e) => {
  if (e.clientY < 14 && pid === null) document.body.classList.remove("hush");
});
addEventListener("keydown", (e) => {
  if (e.key === "Escape") document.body.classList.remove("hush");
});

/* ===== Sua própria pasta de referências ===== */
let localRefs = [];
let localIndex = 0;
$("folder").onchange = (e) => {
  const files = [...e.target.files].filter((f) => f.type.startsWith("image/"));
  e.target.value = "";
  if (!files.length) return status("No images found in that folder.");
  localRefs = shuffle(files).map((f) => ({
    src: URL.createObjectURL(f),
    credit: f.name,
  }));
  localIndex = 0;
  chooseCategory("local");
};
document.querySelectorAll(".pickfolder").forEach((b) => {
  b.onclick = () => $("folder").click();
});

/* ===== Novos atalhos ===== */
Object.entries({
  espelhar: ["Mirror canvas", "f", () => camDo("mirror")],
  zoomin: ["Zoom in", "=", () => camDo("in")],
  zoomout: ["Zoom out", "-", () => camDo("out")],
  giraresq: ["Rotate left", "q", () => camDo("left")],
  girardir: ["Rotate right", "w", () => camDo("right")],
  vista: ["Reset view", "0", () => camDo("reset")],
  foco: ["Focus mode", "x", () => $("focusbtn").click()],
}).forEach(([id, action]) => {
  actions[id] = action;
  if (keys[id] === undefined) {
    keys[id] = Object.values(keys).includes(action[1]) ? "" : action[1];
  }
});

// fecha Options antes de abrir o calendário ou entrar no modo foco
["streakbtn", "focusbtn"].forEach((id) => {
  $(id).addEventListener("click", () => $("keys").close());
});

/* ===== Arrastar um painel sobre o outro inverte os lados ===== */
function swapPanels(swapped) {
  document.body.classList.toggle("swapped", swapped);
  store("swapped", swapped ? "1" : "0");
  measured = null;
}
document.querySelectorAll(".panelgrip").forEach((grip) => {
  const own = grip.parentElement;
  const over = (e) => {
    const target = document.elementFromPoint(e.clientX, e.clientY);
    const section = target?.closest("main > section");
    return section && section !== own ? section : null;
  };
  const clean = () =>
    document
      .querySelectorAll("main > section")
      .forEach((s) => s.classList.remove("drop", "dragging"));
  grip.onpointerdown = (e) => {
    e.stopPropagation();
    grip.setPointerCapture(e.pointerId);
    own.classList.add("dragging");
  };
  grip.onpointermove = (e) => {
    if (!grip.hasPointerCapture(e.pointerId)) return;
    document
      .querySelectorAll("main > section")
      .forEach((s) => s.classList.toggle("drop", s === over(e)));
  };
  grip.onpointerup = (e) => {
    if (over(e)) swapPanels(!document.body.classList.contains("swapped"));
    clean();
  };
  grip.onpointercancel = clean;
});
swapPanels(store("swapped") === "1");

/* ===== Sair do modo foco ===== */
$("focusbtn").addEventListener("click", () => {
  document.body.classList.toggle("focus", focusMode);
  if (!focusMode) document.body.classList.remove("hush");
});
$("exitfocus").onclick = () => $("focusbtn").click();

/* ===== Cores encaixadas na esquerda ===== */
function dockColors(docked) {
  const sliders = $("sliders");
  if (docked) $("raildock").append(sliders);
  else dock.insertBefore(sliders, $("colors"));
  $("raildock").hidden = !docked;
  document.body.classList.toggle("coldock", docked);
  showDock(!docked);
  if (!docked) minimizeDock(false);
  store("cor-docked", docked ? "1" : "0");
  measured = null;
}
$("pin").onclick = () => dockColors(true);
$("undock").onclick = () => dockColors(false);
// soltar o painel na borda esquerda também encaixa
$("grip").addEventListener("pointerup", (e) => {
  if (e.clientX < 60 && !e.target.closest("button:not(#colorbtn)")) {
    dockColors(true);
  }
});
$("wheelbtn").addEventListener("click", () => {
  if (document.body.classList.contains("coldock")) dockColors(false);
});
if (store("cor-docked") === "1") dockColors(true);
