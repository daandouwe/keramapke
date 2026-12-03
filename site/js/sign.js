// The studio sign turns over when you click it, or press Enter or Space on
// it. The home page shows its front, "kera mapke studio", and its back is
// plain glaze. The shop shows another back first, which says "Coming soon!":
// there the sign has data-start="back".
//
// It is drawn as a small 3D model (slab.js) with plain WebGL, so it has a
// real edge and is shaded as it turns. The two faces are the pictures that
// are already on the page. The model is set up only once the page has
// loaded, and in small steps, so the page never waits for it. Until it is
// ready, and without WebGL, the sign turns over in CSS instead (flat, no
// edge). Without JavaScript it is just the picture of the side it starts on.
//
// This script only draws: it loads nothing but those two pictures, sends
// nothing anywhere and stores nothing.

import { buildSlab, THICKNESS, VIEWBOX } from "./slab.js";

// The canvas reaches this far past the sign on every side (as a share of
// its width), for the corners that swing out as it turns. css/style.css
// places the canvas with the same 8%.
const MARGIN = 0.08;
const DISTANCE = 2.6; // camera distance, in sign widths: less is more perspective
const LIFT = 60; // how far the sign comes forward as it turns
const TURN = { frequency: 6.5, damping: 0.72 }; // a spring, settling with a small wobble
const LEAN = { frequency: 10, damping: 0.9 };
const MAX_LEAN = [0.06, 0.08]; // how far it leans away from the mouse (radians, up/down and sideways)
const NUDGE = 3.2; // a little push after loading, to show that it moves (radians per second)

const sign = document.querySelector("[data-sign]");
if (sign) setUp(sign);

function setUp(sign) {
  const faces = sign.querySelector(".sign-faces");
  const [front, back] = faces.querySelectorAll("img");
  const startsOnBack = sign.dataset.start === "back";
  const button = document.createElement("button");
  button.type = "button";
  button.className = "sign-button";
  button.setAttribute("aria-pressed", "false");
  const label = document.createElement("span");
  label.className = "visually-hidden";
  label.textContent = "Turn the studio sign over";
  // The button's label says it now, and the status line says what is on the
  // side that turns to you (the pictures' data-says).
  front.alt = "";
  back.alt = "";
  button.append(label, faces);
  const status = document.createElement("p");
  status.className = "visually-hidden";
  status.setAttribute("aria-live", "polite");
  sign.append(button, status);

  let turned = false; // from the side it started on
  let touched = false; // someone has pointed at it, tapped it or tabbed to it
  let model = null;
  // The 3D model's angle counts half turns on from the side it started on,
  // so the first turn always goes the same way.
  const angle = () => Math.PI * (Number(startsOnBack) + Number(turned));
  button.addEventListener("click", () => {
    turned = !turned;
    button.setAttribute("aria-pressed", String(turned));
    status.textContent = (turned === startsOnBack ? front : back).dataset.says ?? "";
    if (model) model.turn(angle());
  });
  for (const type of ["pointerdown", "pointermove", "focus"]) {
    button.addEventListener(type, () => (touched = true));
  }

  startWebGL(sign, button, front, back, angle(), () => touched)
    .then((m) => {
      model = m;
      model.turn(angle(), true);
    })
    .catch((error) => {
      console.info("The sign turns over without 3D:", error.message);
    });
}

async function startWebGL(sign, button, front, back, startAngle, touched) {
  await pageLoaded();
  await Promise.all([front.decode(), back.decode()]);
  const canvas = document.createElement("canvas");
  canvas.className = "sign-canvas";
  canvas.setAttribute("aria-hidden", "true");
  const gl = canvas.getContext("webgl2", { antialias: true, alpha: true, premultipliedAlpha: true });
  if (!gl) throw new Error("WebGL 2 is not available");
  sign.append(canvas);

  const program = await createProgram(gl);
  await breather();
  const uniform = (name) => gl.getUniformLocation(program, name);
  const slab = buildSlab();
  gl.bindVertexArray(gl.createVertexArray());
  attribute(gl, program, "position", slab.positions);
  attribute(gl, program, "normal", slab.normals);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, slab.indices, gl.STATIC_DRAW);
  const indexType = slab.indices instanceof Uint32Array ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT;

  const [, , width, height] = VIEWBOX;
  const dpr = () => Math.min(window.devicePixelRatio || 1, 2);

  // The pictures go to the GPU only as big as the sign is on the screen,
  // and again, bigger, if it grows (a tablet turned sideways, a bigger
  // window). One picture per step.
  const textures = [gl.createTexture(), gl.createTexture()];
  let detail = 0; // the textures' width, in pixels
  async function paint() {
    const needed = Math.min(
      gl.getParameter(gl.MAX_TEXTURE_SIZE),
      2048,
      Math.max(256, Math.ceil((sign.clientWidth * dpr()) / 128) * 128),
    );
    if (needed <= detail) return false;
    detail = needed;
    for (const [unit, img] of [front, back].entries()) {
      await breather();
      gl.activeTexture(gl.TEXTURE0 + unit);
      upload(gl, textures[unit], img, needed);
    }
    return true;
  }
  await paint();
  await breather();

  gl.useProgram(program);
  gl.uniform1i(uniform("frontPicture"), 0);
  gl.uniform1i(uniform("backPicture"), 1);
  gl.uniform4f(uniform("picture"), -width / 2, height / 2, width, height);
  gl.uniform3fv(uniform("holes"), slab.holes.flat());
  gl.enable(gl.DEPTH_TEST);
  gl.enable(gl.CULL_FACE);

  // The camera sees the sign's front face at rest exactly where the
  // pictures are on the page, with MARGIN to spare all round.
  const margin = MARGIN * width;
  const distance = DISTANCE * width;
  const eye = distance + THICKNESS / 2;
  const projection = perspective(
    2 * Math.atan((height / 2 + margin) / distance),
    (width / 2 + margin) / (height / 2 + margin),
    distance - width,
    distance + 1.2 * width,
  );
  gl.uniformMatrix4fv(uniform("viewProjection"), false, multiply(projection, translate(0, 0, -eye)));
  const modelUniform = uniform("model");

  const angle = spring(TURN, startAngle);
  const leanX = spring(LEAN);
  const leanY = spring(LEAN);
  const springs = [angle, leanX, leanY];
  const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");
  let lost = false;

  // Fit the canvas's pixels to its size on the screen. True if they changed
  // (which also clears it).
  function fit() {
    const w = Math.max(1, Math.round(canvas.clientWidth * dpr()));
    const h = Math.max(1, Math.round(canvas.clientHeight * dpr()));
    if (canvas.width === w && canvas.height === h) return false;
    canvas.width = w;
    canvas.height = h;
    return true;
  }

  function draw() {
    if (lost) return;
    fit();
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    const lift = LIFT * Math.abs(Math.sin(angle.value));
    const model = multiply(translate(0, 0, lift), multiply(rotateX(leanX.value), rotateY(angle.value + leanY.value)));
    gl.uniformMatrix4fv(modelUniform, false, model);
    gl.drawElements(gl.TRIANGLES, slab.indices.length, indexType, 0);
  }

  // Animate only while something moves.
  let frame = 0;
  let last = 0;
  function tick() {
    const now = performance.now();
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    for (let t = 0; t < dt; t += 1 / 240) springs.forEach((s) => s.step(Math.min(1 / 240, dt - t)));
    draw();
    frame = springs.some((s) => s.moving()) ? requestAnimationFrame(tick) : 0;
  }
  function wake() {
    if (frame || lost) return;
    last = performance.now();
    frame = requestAnimationFrame(tick);
  }

  button.addEventListener("pointermove", (event) => {
    if (event.pointerType !== "mouse" || reduceMotion.matches) return;
    const box = button.getBoundingClientRect();
    leanX.target = ((event.clientY - box.top) / box.height - 0.5) * 2 * MAX_LEAN[0];
    leanY.target = ((event.clientX - box.left) / box.width - 0.5) * 2 * MAX_LEAN[1];
    wake();
  });
  button.addEventListener("pointerleave", () => {
    leanX.target = 0;
    leanY.target = 0;
    wake();
  });
  if (!reduceMotion.matches) {
    setTimeout(() => {
      if (touched()) return;
      angle.velocity = NUDGE;
      wake();
    }, 1500);
  }

  canvas.addEventListener("webglcontextlost", () => {
    lost = true;
    sign.classList.remove("is-3d");
    canvas.remove();
  });
  new ResizeObserver(() => {
    if (fit()) draw();
    paint().then((sharper) => sharper && draw());
  }).observe(canvas);

  draw();
  sign.classList.add("is-3d");

  return {
    turn(to, instantly = false) {
      angle.target = to;
      if (instantly || reduceMotion.matches) {
        if (angle.value === to && angle.velocity === 0) return;
        angle.value = to;
        angle.velocity = 0;
        draw();
      } else {
        wake();
      }
    },
  };
}

// Wait for the page to finish loading, and then for a moment when the
// browser has nothing else to do.
function pageLoaded() {
  return new Promise((resolve) => {
    const whenIdle = () =>
      window.requestIdleCallback ? requestIdleCallback(() => resolve(), { timeout: 2000 }) : setTimeout(resolve, 200);
    if (document.readyState === "complete") whenIdle();
    else window.addEventListener("load", whenIdle, { once: true });
  });
}

// A pause between two steps of the set-up, so the browser can answer a
// click or draw the page in between.
function breather() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

// A damped spring, stepped in small fixed steps so it behaves the same at
// any frame rate.
function spring({ frequency, damping }, start = 0) {
  return {
    value: start,
    velocity: 0,
    target: start,
    step(dt) {
      const force = frequency * frequency * (this.target - this.value) - 2 * damping * frequency * this.velocity;
      this.velocity += force * dt;
      this.value += this.velocity * dt;
    },
    moving() {
      if (Math.abs(this.target - this.value) > 1e-4 || Math.abs(this.velocity) > 1e-4) return true;
      this.value = this.target;
      this.velocity = 0;
      return false;
    },
  };
}

// A picture (SVG) drawn at the given width, into a texture for the GPU.
function upload(gl, texture, img, width) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = Math.round((width * VIEWBOX[3]) / VIEWBOX[2]);
  canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const anisotropic = gl.getExtension("EXT_texture_filter_anisotropic");
  if (anisotropic) {
    const most = gl.getParameter(anisotropic.MAX_TEXTURE_MAX_ANISOTROPY_EXT);
    gl.texParameterf(gl.TEXTURE_2D, anisotropic.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, most));
  }
}

function attribute(gl, program, name, data) {
  const location = gl.getAttribLocation(program, name);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(location);
  gl.vertexAttribPointer(location, 3, gl.FLOAT, false, 0, 0);
}

const VERTEX_SHADER = `#version 300 es
in vec3 position;
in vec3 normal;
uniform mat4 model;
uniform mat4 viewProjection;
out vec3 local;        // where on the sign
out vec3 localNormal;  // which way the sign's surface faces there
out vec3 worldNormal;
void main() {
  local = position;
  localNormal = normal;
  worldNormal = mat3(model) * normal;
  gl_Position = viewProjection * model * vec4(position, 1.0);
}`;

const FRAGMENT_SHADER = `#version 300 es
precision highp float;
in vec3 local;
in vec3 localNormal;
in vec3 worldNormal;
uniform sampler2D frontPicture;
uniform sampler2D backPicture;
uniform vec4 picture;   // the pictures' left edge, top edge, width and height on the sign
uniform vec3 holes[2];  // centre and radius
out vec4 color;

const vec3 EDGE = vec3(0.92, 0.70, 0.05);           // the glaze on the cut edge
const vec3 LIGHT = vec3(-0.3668, 0.4483, 0.8151);   // from the upper left

void main() {
  vec3 facing = normalize(localNormal);
  vec2 uv = vec2((local.x - picture.x) / picture.z, (picture.y - local.y) / picture.w);
  vec4 front = texture(frontPicture, uv);
  vec4 back = texture(backPicture, vec2(1.0 - uv.x, uv.y)); // seen from behind
  if (abs(facing.z) > 0.5) {
    for (int i = 0; i < 2; i++) {
      if (distance(local.xy, holes[i].xy) < holes[i].z) discard;
    }
  }
  vec4 face = facing.z > 0.0 ? front : back;
  vec3 glaze = face.rgb + EDGE * (1.0 - face.a); // the pictures have premultiplied alpha
  vec3 base = mix(EDGE, glaze, smoothstep(0.2, 0.75, abs(facing.z)));

  // Soft shading only, no shine. Exactly 1 for a face looking straight at
  // you, so at rest the faces look just like the pictures.
  vec3 n = normalize(worldNormal);
  float light = 1.0 + 0.4 * (max(dot(n, LIGHT), 0.0) - LIGHT.z);
  color = vec4(min(base * light, 1.0), 1.0);
}`;

// The shaders, compiled. Where the browser can do that in the background
// (KHR_parallel_shader_compile), the page goes on meanwhile.
async function createProgram(gl) {
  const parallel = gl.getExtension("KHR_parallel_shader_compile");
  const program = gl.createProgram();
  const shaders = [
    [gl.VERTEX_SHADER, VERTEX_SHADER],
    [gl.FRAGMENT_SHADER, FRAGMENT_SHADER],
  ].map(([type, source]) => {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    return shader;
  });
  gl.linkProgram(program);
  if (parallel) {
    while (!gl.getProgramParameter(program, parallel.COMPLETION_STATUS_KHR)) {
      await new Promise((resolve) => requestAnimationFrame(resolve));
    }
  }
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    throw new Error(shaders.map((shader) => gl.getShaderInfoLog(shader)).join(" ") + gl.getProgramInfoLog(program));
  }
  return program;
}

// 4x4 matrices, column by column, as WebGL wants them.
function multiply(a, b) {
  const out = new Float32Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      let sum = 0;
      for (let k = 0; k < 4; k++) sum += a[k * 4 + r] * b[c * 4 + k];
      out[c * 4 + r] = sum;
    }
  }
  return out;
}

function perspective(fovY, aspect, near, far) {
  const f = 1 / Math.tan(fovY / 2);
  const nf = 1 / (near - far);
  return [f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) * nf, -1, 0, 0, 2 * far * near * nf, 0];
}

function translate(x, y, z) {
  return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
}

function rotateX(a) {
  const c = Math.cos(a), s = Math.sin(a);
  return [1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1];
}

function rotateY(a) {
  const c = Math.cos(a), s = Math.sin(a);
  return [c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1];
}
