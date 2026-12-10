// Style follows diagramdesign.dev's exploded animation.
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";

// Each figure names its config with data-config. Part numbers index the children of the model's root node.
// A group with `hinge` swings open around an axis instead of lifting: `point` is on the axis (model units),
// `axis` is "x", "y" or "z", and `angle` is the rotation from the model's exported pose back to closed.
// `boards` lists parts whose plain (grey or black) circuit-board faces get the board tint; GuardIt's Pi board is
// found by its green color instead. Pads and connectors on those parts keep the normal part color.
// `turn` spins the whole model around the vertical axis (radians) to choose which side faces the viewer.
const CONFIGS = {
  guardit: {
    gap: 0.016,
    groups: [
      { label: "Lid",                  note: "3D printed · closes the top",        step: 1, kind: "plastic", parts: [11] },
      { label: "Camera, GPS, IMU, buzzer & LED", note: "Pi Camera v2.1 · u-blox GPS", step: 2, kind: "parts", parts: [3, 5, 7, 8, 12, 14, 24, 26] },
      {                                                                             step: 2, kind: "plastic", parts: [10, 15, 16, 21] },   // upper standoffs
      { label: "Mounting layer",       note: "3D printed · holds every component", step: 3, kind: "focal",   parts: [2] },
      {                                                                             step: 3, kind: "plastic", parts: [1, 20, 28, 29] },    // lower standoffs
      { label: "Raspberry Pi 4",       note: "Model B · runs the alarm and app",   step: 4, kind: "parts",   parts: [0, 4, 6, 9, 13, 17, 18, 22, 23, 25, 27] },
      { label: "Main casing",          note: "3D printed · five faces",            step: 1, kind: "plastic", parts: [19] }
    ],
    steps: ["Assembled", "Lid off", "Camera, GPS, IMU, buzzer & LED out", "Mounting layer out", "Raspberry Pi out"]
  },
  ankle: {
    gap: 0.007,
    turn: -Math.PI / 2,   // hinge at the back left and LED on the right, like the CAD render
    groups: [
      { label: "Hinged lid",           note: "3D printed · closes over the electronics", step: 1, kind: "plastic", parts: [26],
        hinge: { point: [0, 0.0364, 0.02895], axis: "x", angle: -Math.PI } },
      { label: "3.7 V LiPo battery",   note: "Feeds the XIAO's VBAT pin",          step: 2, kind: "parts",   parts: [5, 36] },
      { label: "XIAO, MPU-6050 & LED", note: "ESP32-C3 · motion sensor · status LED", step: 3, kind: "parts", boards: [4, 19],
        parts: [1, 3, 4, 7, 9, 10, 11, 14, 15, 16, 17, 21, 24, 25, 27, 28, 29, 32, 34, 35, 39, 42, 44, 45, 46, 47, 48, 49, 52, 53, 54,   // XIAO
                0, 8, 12, 13, 18, 19, 22, 30, 31, 33, 37, 40, 50, 51, 55,                                                             // MPU-6050
                2, 6, 23, 41, 43] },                                                                                                   // LED
      { label: "Mini breadboard",      note: "Wires the boards together",          step: 4, kind: "focal",   parts: [20] },
      { label: "Enclosure",            note: "3D printed · houses all the electronics", step: 1, kind: "plastic", parts: [38] }
    ],
    steps: ["Assembled", "Lid open", "Battery out", "Electronics out", "Breadboard out"]
  }
};

document.querySelectorAll(".explode").forEach(fig => {
  const config = CONFIGS[fig.dataset.config];
  if (config) init(fig, config);
});

function init(fig, { gap: GAP, groups: GROUPS, steps: STEP_NAMES, turn = 0 }) {
  const stage = fig.querySelector(".explode-stage");
  const status = fig.querySelector(".explode-status");
  const svg = fig.querySelector("svg");
  const stepText = fig.querySelector(".explode-step");
  const playBtn = fig.querySelector('[data-act="play"]');
  const root = document.documentElement;
  const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const LAST = STEP_NAMES.length - 1;

  let renderer;

  const scene = new THREE.Scene();
  scene.add(new THREE.AmbientLight(0xffffff, 1.4));
  const sun = new THREE.DirectionalLight(0xffffff, 1.9);
  sun.position.set(-0.6, 2.4, 1.4);
  scene.add(sun);

  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.01, 10);
  const viewDir = new THREE.Vector3(1, 0.5 * Math.SQRT2, 1).normalize();

  const bands = new THREE.DataTexture(new Uint8Array([150, 205, 255]), 3, 1, THREE.RedFormat);
  bands.minFilter = bands.magFilter = THREE.NearestFilter;
  bands.needsUpdate = true;
  const mats = {
    plastic: new THREE.MeshToonMaterial({ gradientMap: bands }),
    focal:   new THREE.MeshToonMaterial({ gradientMap: bands }),
    parts:   new THREE.MeshToonMaterial({ gradientMap: bands }),
    board:   new THREE.MeshToonMaterial({ gradientMap: bands })
  };
  const inkLine = new THREE.LineBasicMaterial();
  const fineLine = new THREE.LineBasicMaterial();

  const groups = [];
  let step = 0, playing = false, timer = 0, frame = 0;

  let ready = false;

  // Setup pauses for a frame every 30ms so the page never locks up while the model is built.
  let lastYield = 0;
  const breathe = async () => {
    if (performance.now() - lastYield < 30) return;
    await new Promise(r => setTimeout(r));
    lastYield = performance.now();
  };

  new IntersectionObserver(([e], io) => {
    if (!e.isIntersecting) return;
    io.disconnect();
    new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).load(fig.dataset.model, gltf => build(gltf).catch(fail), undefined, fail);
  }, { rootMargin: "800px 0px" }).observe(stage);

  function fail(err) {
    console.error(err);
    status.textContent = "The 3D model couldn't load. The CAD render above shows the same design.";
  }

  async function build(gltf) {
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    stage.prepend(renderer.domElement);
    lastYield = performance.now();
    const parts = [...gltf.scene.children[0].children];
    const pivot = new THREE.Group();
    pivot.rotation.y = turn;
    scene.add(pivot);

    for (const def of GROUPS) {
      // A hinged group sits in a frame whose origin is on the hinge axis, so rotating the frame swings it open.
      const g = new THREE.Group(), holder = def.hinge ? new THREE.Group() : g;
      if (def.hinge) {
        g.position.fromArray(def.hinge.point);
        holder.position.fromArray(def.hinge.point).negate();
        g.add(holder);
      }
      for (const i of def.parts) {
        const part = parts[i];
        if (!part) continue;
        part.traverse(o => {
          if (!o.isMesh) return;
          const c = o.material.color;
          const grey = c && Math.max(c.r, c.g, c.b) - Math.min(c.r, c.g, c.b) < 0.05;
          const isBoard = c && ((c.r < 0.01 && c.b < 0.01 && c.g > 0.7) || (def.boards?.includes(i) && grey));
          o.material = isBoard ? mats.board : mats[def.kind];
          const big = def.kind !== "parts" || isBoard;
          o.add(new THREE.LineSegments(new THREE.EdgesGeometry(o.geometry, big ? 30 : 50), big ? inkLine : fineLine));
        });
        holder.add(part);
        await breathe();
      }
      pivot.add(g);
      groups.push({ ...def, obj: g, t: 0, from: 0, to: 0 });
    }

    const box = new THREE.Box3().setFromObject(pivot);
    pivot.position.sub(box.getCenter(new THREE.Vector3()));
    const up = new THREE.Vector3(0, 1, 0).addScaledVector(viewDir, -viewDir.y).normalize();
    const right = new THREE.Vector3(0, 1, 0).cross(viewDir).normalize();
    scene.updateMatrixWorld(true);
    const p = new THREE.Vector3();
    const eachVertex = async (g, fn) => {
      const meshes = [];
      g.obj.traverse(o => o.isMesh && meshes.push(o));
      for (const o of meshes) {
        const pos = o.geometry.attributes.position;
        for (let i = 0; i < pos.count; i++) fn(p.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld));
        await breathe();
      }
    };
    for (const g of groups) {
      let lo = Infinity, hi = -Infinity;
      await eachVertex(g, v => { const d = v.dot(up); if (d < lo) lo = d; if (d > hi) hi = d; });
      g.lo = lo; g.hi = hi;
      if (!g.label) continue;
      // Leader-line anchor: the rightmost on-screen point of the part, near its middle height.
      const mid = (lo + hi) / 2, band = (hi - lo) * 0.2;
      let best = -Infinity;
      g.anchor = new THREE.Vector3();
      await eachVertex(g, v => {
        const r = v.dot(right);
        if (r > best && Math.abs(v.dot(up) - mid) <= band) { best = r; g.anchor.copy(v); }
      });
      g.obj.worldToLocal(g.anchor);
    }
    let top = null;
    [...groups].reverse().forEach(g => {
      if (g.hinge) return (g.lift = 0);
      g.lift = top === null ? 0 : (top + GAP - g.lo) / up.y;
      top = g.hi + g.lift * up.y;
    });

    groups.filter(g => g.label).forEach(g => {
      g.labelEl = document.createElement("span");
      g.labelEl.className = "explode-label";
      g.labelEl.innerHTML = "<b></b><small></small>";
      g.labelEl.firstChild.textContent = g.label;
      g.labelEl.lastChild.textContent = g.note;
      stage.append(g.labelEl);
      g.line = document.createElementNS("http://www.w3.org/2000/svg", "polyline");
      g.dot = document.createElementNS("http://www.w3.org/2000/svg", "circle");
      g.dot.setAttribute("r", 3);
      svg.append(g.line, g.dot);
    });
    camera.position.copy(viewDir).multiplyScalar(2);
    camera.lookAt(0, 0, 0);
    await renderer.compileAsync(scene, camera);
    ready = true;
    paint();
    fig.classList.add("ready");
    status.remove();
    resize();
    if (reduceMotion) setStep(LAST, true);
    else new IntersectionObserver(([e], io) => { if (e.isIntersecting) { io.disconnect(); play(); } }, { threshold: 0.5 }).observe(stage);
    draw();
  }

  function paint() {
    const css = getComputedStyle(root);
    const col = name => new THREE.Color(css.getPropertyValue(name).trim());
    const bg = col("--faint"), ink = col("--ink"), accent = col("--accent");
    const dark = bg.getHSL({}).l < 0.5;
    mats.plastic.color.set(dark ? "#3a3a3f" : "#ffffff");
    mats.parts.color.set(dark ? "#55565c" : "#c9cbd1");
    mats.board.color.set(dark ? "#4a5a4f" : "#b9c6bc");
    mats.focal.color.copy(bg).lerp(accent, dark ? 0.55 : 0.35);
    inkLine.color.copy(ink);
    fineLine.color.copy(ink).lerp(bg, 0.45);
    draw();
  }
  new MutationObserver(paint).observe(root, { attributes: true, attributeFilter: ["data-theme"] });
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", paint);

  const share = () => (stage.clientWidth < 700 ? 0.58 : 0.64);
  function resize() {
    const w = stage.clientWidth, h = stage.clientHeight;
    if (!w || !ready) return;
    renderer.setSize(w, h, false);
    svg.setAttribute("viewBox", `0 0 ${w} ${h}`);

    camera.position.copy(viewDir).multiplyScalar(2);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();
    groups.forEach(g => pose(g, 1));
    scene.updateMatrixWorld();
    const ext = new THREE.Box3(), p = new THREE.Vector3();
    groups.forEach(g => {
      const b = new THREE.Box3().setFromObject(g.obj);
      for (const x of [b.min.x, b.max.x]) for (const y of [b.min.y, b.max.y]) for (const z of [b.min.z, b.max.z])
        ext.expandByPoint(p.set(x, y, z).applyMatrix4(camera.matrixWorldInverse));
    });
    groups.forEach(g => pose(g, g.t));

    const pad = 28, f = share();
    const s = Math.max((ext.max.x - ext.min.x) / (w * f - pad * 2), (ext.max.y - ext.min.y) / (h - pad * 2));
    const cx = (ext.min.x + ext.max.x) / 2, cy = (ext.min.y + ext.max.y) / 2;
    camera.left = cx - (w * f / 2) * s;
    camera.right = camera.left + w * s;
    camera.top = cy + (h / 2) * s;
    camera.bottom = camera.top - h * s;
    camera.updateProjectionMatrix();
    draw();
  }
  new ResizeObserver(resize).observe(stage);

  // t = 0 is assembled (lid closed), t = 1 is fully out (lid open).
  function pose(g, t) {
    if (g.hinge) g.obj.rotation[g.hinge.axis] = g.hinge.angle * (1 - t);
    else g.obj.position.y = g.lift * t;
  }

  const v = new THREE.Vector3();
  function draw() {
    if (!ready || camera.right === 1) return;
    const w = stage.clientWidth, h = stage.clientHeight;
    groups.forEach(g => pose(g, g.t));
    renderer.render(scene, camera);

    const labelX = w * share() + 12;
    let lastY = -Infinity;
    // Labels stack top to bottom in the order their parts appear on screen, so a part that ends up low
    // (like a lid swung open beside the box) never pushes the others down.
    const labelled = groups.filter(g => g.labelEl && g.anchor);
    labelled.forEach(g => {
      v.copy(g.anchor);
      g.obj.localToWorld(v).project(camera);
      g.ax = (v.x + 1) / 2 * w;
      g.ay = (1 - v.y) / 2 * h;
    });
    labelled.sort((a, b) => a.ay - b.ay).forEach(g => {
      const on = step >= g.step && g.t > 0.98;
      g.labelEl.classList.toggle("on", on);
      g.line.classList.toggle("on", on);
      g.dot.classList.toggle("on", on);
      const ax = g.ax, ay = g.ay;
      let ly = ay;
      if (on) { ly = Math.max(ay, lastY + g.labelEl.offsetHeight + 8); lastY = ly; }
      g.labelEl.style.transform = `translate(${labelX}px, ${ly - 10}px)`;
      g.dot.setAttribute("cx", ax);
      g.dot.setAttribute("cy", ay);
      g.line.setAttribute("points", ly === ay ? `${ax},${ay} ${labelX - 8},${ay}` : `${ax},${ay} ${labelX - 24},${ly} ${labelX - 8},${ly}`);
    });
  }

  const easeInOut = t => (t < 0.5 ? 16 * t ** 5 : 1 - (-2 * t + 2) ** 5 / 2);
  function setStep(n, instant) {
    step = Math.max(0, Math.min(LAST, n));
    stepText.textContent = `Step ${step} of ${LAST} - ${STEP_NAMES[step]}`;
    groups.forEach(g => { g.from = g.t; g.to = step >= g.step ? 1 : 0; });
    cancelAnimationFrame(frame);
    if (instant || reduceMotion) { groups.forEach(g => (g.t = g.to)); return draw(); }
    const start = performance.now(), dur = 850;
    const tick = now => {
      const k = Math.min(1, (now - start) / dur);
      groups.forEach(g => (g.t = g.from + (g.to - g.from) * easeInOut(k)));
      draw();
      if (k < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
  }
  function play() {
    if (step === LAST) setStep(0, true);
    playing = true;
    playBtn.textContent = "Pause";
    const next = () => {
      if (!playing) return;
      if (step >= LAST) return pause();
      setStep(step + 1);
      timer = setTimeout(next, 1100);
    };
    timer = setTimeout(next, 500);
  }
  function pause() {
    playing = false;
    clearTimeout(timer);
    playBtn.textContent = "Play";
  }

  fig.querySelectorAll("[data-act]").forEach(btn => btn.addEventListener("click", () => {
    const act = btn.dataset.act;
    if (act === "play") return playing ? pause() : play();
    pause();
    if (act === "prev") setStep(step - 1);
    if (act === "next") setStep(step + 1);
  }));
  fig.addEventListener("keydown", e => {
    const keys = { ArrowLeft: () => setStep(step - 1), ArrowRight: () => setStep(step + 1), Home: () => setStep(0), End: () => setStep(LAST), r: () => { setStep(0, true); play(); } };
    if (e.key === " ") { e.preventDefault(); return playing ? pause() : play(); }
    if (keys[e.key]) { e.preventDefault(); pause(); keys[e.key](); }
  });
}
