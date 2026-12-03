// The studio sign as a 3D model: its lemon-shaped outline made into a slab
// about 1 cm thick, with softly rounded edges and two holes to hang it by.
//
// Only geometry here, no browser APIs. sign.js draws the model.
//
// Units are those of the sign's SVGs (images/sign-front.svg and
// sign-back.svg). The model is centred on their viewBox, with x to the
// right, y up and z towards the viewer: the front face is at z = +THICKNESS/2.

// The outline, as traced in images/sign-front.svg: a start point, then
// cubic Bézier curves of three points each.
const OUTLINE = [
  36.3, 567.2,
  36.9, 568.9, 36.7, 570.2, 37.9, 571.7,
  41.5, 575.9, 53.3, 570.9, 58, 569.8,
  78.1, 565.1, 99.2, 561.6, 119.9, 561.5,
  177.5, 561.5, 217.7, 575.8, 258.6, 617.3,
  281.8, 640.9, 298.3, 669.4, 316.4, 696.9,
  355.9, 756.9, 416.8, 853.4, 473.2, 895.9,
  489.2, 908, 506.9, 917.3, 523.8, 928,
  534.3, 934.7, 544.2, 942.4, 555, 948.9,
  583.7, 966.3, 621.9, 983.2, 654.4, 991.8,
  697.7, 1003.3, 764.4, 1004.7, 809.4, 1001.9,
  830.1, 1000.7, 852.1, 1001, 872.2, 995.2,
  896, 988.4, 947.7, 962.1, 970.3, 949.2,
  980.2, 943.6, 989.6, 937.3, 999.2, 931.4,
  1028.3, 913.3, 1057.5, 896.5, 1082.2, 872.3,
  1109.4, 845.7, 1143.3, 802.7, 1165.2, 771.2,
  1172.4, 760.8, 1178.8, 749.9, 1185.9, 739.5,
  1193, 729.1, 1200.6, 719.2, 1207.6, 708.7,
  1228.7, 677.5, 1247, 643.7, 1275, 617.8,
  1301.6, 593.2, 1331.7, 584.2, 1366.4, 577,
  1379.5, 574.3, 1408.2, 574.5, 1417.6, 566.5,
  1412.1, 560.4, 1403.2, 557.8, 1396, 554.1,
  1389.9, 551, 1384.9, 546.6, 1379.2, 543,
  1373.3, 539.1, 1366.7, 536.5, 1361.1, 532.2,
  1342.3, 517.7, 1311.7, 478.3, 1296.5, 458.5,
  1266, 418.7, 1239.6, 376.2, 1216.7, 331.6,
  1198.4, 296, 1183.9, 257.7, 1158.1, 226.7,
  1142.2, 207.6, 1123.4, 191, 1103.8, 175.8,
  1048.3, 132.7, 998.6, 111.6, 933.7, 86.9,
  859.2, 58.6, 774.1, 27.5, 693.3, 40.5,
  666.5, 44.8, 640.7, 54.3, 616.5, 66.7,
  531.6, 110, 445, 198.7, 382.9, 270.6,
  351.8, 306.7, 323.3, 345.4, 288.9, 378.4,
  267.8, 398.6, 245.3, 417.2, 222.8, 435.8,
  189.7, 463.1, 156.5, 490.3, 120.1, 513.3,
  100.8, 525.6, 80.3, 535.7, 60.7, 547.5,
  52, 552.7, 40.7, 558, 36.3, 567.2,
];

// The holes: centre x, centre y and radius, as drawn in the SVG.
const HOLES = [
  [1255.7, 535.92, 16.48],
  [292.28, 500.74, 15.95],
];

export const VIEWBOX = [28, 29, 1398, 983];
const CENTER_X = VIEWBOX[0] + VIEWBOX[2] / 2;
const CENTER_Y = VIEWBOX[1] + VIEWBOX[3] / 2;

export const THICKNESS = 48; // the sign is about 28 cm wide, so this is about 1 cm
const EDGE_RADIUS = 12; // how rounded the edges are
const ROUND_STEPS = 6; // steps around each rounded edge
const SPACING = 7; // distance between points along the outline
const HOLE_STEPS = 40;
const STROKE = 1.75; // half the outline stroke in the SVGs: the drawn sign is this much bigger

// Returns flat arrays for WebGL: positions and normals (3 numbers per
// vertex), triangle indices, and the holes as [x, y, radius], so the
// shader can cut them out of the two faces.
export function buildSlab() {
  const points = outlinePoints();
  const n = points.length;
  const normals = points.map((_, i) => outwardNormal(points, i));
  const radii = edgeRadii(points, normals);

  const positions = [];
  const vertexNormals = [];
  const indices = [];
  const vertex = (x, y, z, nx, ny, nz) => {
    const length = Math.hypot(nx, ny, nz);
    positions.push(x, y, z);
    vertexNormals.push(nx / length, ny / length, nz / length);
    return positions.length / 3 - 1;
  };
  // Add a triangle facing the way its vertex normals point, whatever
  // order the corners come in.
  const triangle = (a, b, c) => {
    const p = (i, k) => positions[3 * i + k];
    const ux = p(b, 0) - p(a, 0), uy = p(b, 1) - p(a, 1), uz = p(b, 2) - p(a, 2);
    const vx = p(c, 0) - p(a, 0), vy = p(c, 1) - p(a, 1), vz = p(c, 2) - p(a, 2);
    const fx = uy * vz - uz * vy, fy = uz * vx - ux * vz, fz = ux * vy - uy * vx;
    let dot = 0;
    for (const i of [a, b, c]) {
      dot += fx * vertexNormals[3 * i] + fy * vertexNormals[3 * i + 1] + fz * vertexNormals[3 * i + 2];
    }
    if (dot < 0) indices.push(a, c, b);
    else indices.push(a, b, c);
  };

  // The edge, as rings around the outline: from the rim of the front face
  // round the front edge, down the side, and round the back edge to the rim
  // of the back face. At each point the edge is a quarter of an ellipse: as
  // round as EDGE_RADIUS, or flatter where the slab gets thin (the tips).
  const half = THICKNESS / 2;
  const profile = [];
  for (let k = 0; k <= ROUND_STEPS; k++) {
    profile.push([(Math.PI / 2) * (1 - k / ROUND_STEPS), half - EDGE_RADIUS]);
  }
  for (let k = 0; k <= ROUND_STEPS; k++) {
    profile.push([(-Math.PI / 2) * (k / ROUND_STEPS), EDGE_RADIUS - half]);
  }
  const rings = profile.map(([angle, z0]) =>
    points.map(([x, y], i) => {
      const [nx, ny] = normals[i];
      const r = radii[i];
      const inset = r * (1 - Math.cos(angle));
      return vertex(
        x - nx * inset,
        y - ny * inset,
        z0 + EDGE_RADIUS * Math.sin(angle),
        EDGE_RADIUS * Math.cos(angle) * nx,
        EDGE_RADIUS * Math.cos(angle) * ny,
        r * Math.sin(angle),
      );
    }),
  );
  for (let k = 0; k + 1 < rings.length; k++) {
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      triangle(rings[k][i], rings[k][j], rings[k + 1][j]);
      triangle(rings[k][i], rings[k + 1][j], rings[k + 1][i]);
    }
  }

  // The two faces: the area inside the rims. The holes are cut out later,
  // by the shader.
  const rim = rings[0].map((v) => [positions[3 * v], positions[3 * v + 1]]);
  const faces = triangulate(rim);
  const front = rings[0];
  const back = rings[rings.length - 1];
  for (let t = 0; t < faces.length; t += 3) {
    triangle(front[faces[t]], front[faces[t + 1]], front[faces[t + 2]]);
    triangle(back[faces[t]], back[faces[t + 1]], back[faces[t + 2]]);
  }

  // The holes: straight tubes through the slab.
  const holes = [];
  for (const [hx, hy, hr] of HOLES) {
    const cx = hx - CENTER_X;
    const cy = CENTER_Y - hy;
    const r = hr - STROKE;
    const top = [];
    const bottom = [];
    for (let k = 0; k < HOLE_STEPS; k++) {
      const a = (2 * Math.PI * k) / HOLE_STEPS;
      const c = Math.cos(a), s = Math.sin(a);
      top.push(vertex(cx + r * c, cy + r * s, half, -c, -s, 0));
      bottom.push(vertex(cx + r * c, cy + r * s, -half, -c, -s, 0));
    }
    for (let k = 0; k < HOLE_STEPS; k++) {
      const j = (k + 1) % HOLE_STEPS;
      triangle(top[k], top[j], bottom[j]);
      triangle(top[k], bottom[j], bottom[k]);
    }
    // cut the faces just inside the tube's flat sides, so no gap shows
    holes.push([cx, cy, r * Math.cos(Math.PI / HOLE_STEPS)]);
  }

  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(vertexNormals),
    indices: positions.length / 3 < 65536 ? new Uint16Array(indices) : new Uint32Array(indices),
    holes,
  };
}

// The outline as evenly spaced points, counter-clockwise, in model units,
// pushed out by half the stroke so the model is as big as the drawing.
function outlinePoints() {
  const dense = [];
  let [x0, y0] = OUTLINE;
  for (let i = 2; i < OUTLINE.length; i += 6) {
    const [x1, y1, x2, y2, x3, y3] = OUTLINE.slice(i, i + 6);
    for (let k = 0; k < 32; k++) {
      const t = k / 32, u = 1 - t;
      const a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t;
      dense.push([a * x0 + b * x1 + c * x2 + d * x3 - CENTER_X, CENTER_Y - (a * y0 + b * y1 + c * y2 + d * y3)]);
    }
    x0 = x3;
    y0 = y3;
  }
  const n = dense.length;
  const along = [0];
  for (let i = 1; i <= n; i++) {
    const [px, py] = dense[i - 1];
    const [qx, qy] = dense[i % n];
    along.push(along[i - 1] + Math.hypot(qx - px, qy - py));
  }
  const total = along[n];
  const count = Math.round(total / SPACING);
  let points = [];
  let j = 0;
  for (let k = 0; k < count; k++) {
    const s = (k * total) / count;
    while (along[j + 1] < s) j++;
    const t = (s - along[j]) / (along[j + 1] - along[j] || 1);
    const [px, py] = dense[j];
    const [qx, qy] = dense[(j + 1) % n];
    points.push([px + (qx - px) * t, py + (qy - py) * t]);
  }
  if (signedArea(points) < 0) points.reverse();
  points = points.map((p, i) => {
    const [nx, ny] = outwardNormal(points, i);
    return [p[0] + nx * STROKE, p[1] + ny * STROKE];
  });
  return points;
}

function signedArea(points) {
  let area = 0;
  for (let i = 0; i < points.length; i++) {
    const [px, py] = points[i];
    const [qx, qy] = points[(i + 1) % points.length];
    area += px * qy - qx * py;
  }
  return area / 2;
}

function outwardNormal(points, i) {
  const n = points.length;
  const [px, py] = points[(i + n - 1) % n];
  const [qx, qy] = points[(i + 1) % n];
  const length = Math.hypot(qx - px, qy - py);
  return [(qy - py) / length, (px - qx) / length];
}

// How round the edge can be at each point. Near the thin tips of the
// lemon, a full EDGE_RADIUS on both sides would make the two sides cross,
// so there the edge gets flatter.
function edgeRadii(points, normals) {
  const n = points.length;
  const reach = EDGE_RADIUS / 0.35; // wider across than this, and the edge is fully round
  const limit = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const [px, py] = points[i];
    const dx = -normals[i][0], dy = -normals[i][1];
    // the distance straight across the slab from here (if it is within reach)
    let across = Infinity;
    for (let j = 0; j < n; j++) {
      if (j === i || (j + 1) % n === i) continue;
      const [ax, ay] = points[j];
      const [bx, by] = points[(j + 1) % n];
      if (
        Math.min(ax, bx) > px + reach || Math.max(ax, bx) < px - reach ||
        Math.min(ay, by) > py + reach || Math.max(ay, by) < py - reach
      ) {
        continue; // too far away to matter
      }
      const ex = bx - ax, ey = by - ay;
      const den = dx * ey - dy * ex;
      if (Math.abs(den) < 1e-9) continue;
      const wx = ax - px, wy = ay - py;
      const t = (wx * ey - wy * ex) / den;
      const s = (wx * dy - wy * dx) / den;
      if (t > 1e-6 && s >= 0 && s <= 1) across = Math.min(across, t);
    }
    // and how sharply the outline bends here (outwards)
    const [ax, ay] = points[(i + n - 1) % n];
    const [bx, by] = points[(i + 1) % n];
    const turn = Math.atan2((px - ax) * (by - py) - (py - ay) * (bx - px), (px - ax) * (bx - px) + (py - ay) * (by - py));
    const bend = turn > 0 ? (0.8 * SPACING) / turn : Infinity;
    limit[i] = Math.max(0.5, Math.min(EDGE_RADIUS, 0.35 * across, bend));
  }
  // vary smoothly along the outline, never above the limit
  const radii = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let lowest = Infinity;
    for (let k = -4; k <= 4; k++) lowest = Math.min(lowest, limit[(i + k + n) % n]);
    radii[i] = lowest;
  }
  return radii;
}

// Split a simple polygon (no holes, counter-clockwise, as [x, y] points)
// into triangles by cutting off "ears" one at a time. Returns the corners
// of the triangles as indices into the polygon.
export function triangulate(polygon) {
  const n = polygon.length;
  const prev = Array.from({ length: n }, (_, i) => (i + n - 1) % n);
  const next = Array.from({ length: n }, (_, i) => (i + 1) % n);
  const cross = (a, b, c) =>
    (polygon[b][0] - polygon[a][0]) * (polygon[c][1] - polygon[a][1]) -
    (polygon[b][1] - polygon[a][1]) * (polygon[c][0] - polygon[a][0]);
  const isEar = (a, b, c) => {
    if (cross(a, b, c) <= 0) return false; // points inwards, or flat
    for (let p = next[c]; p !== a; p = next[p]) {
      if (cross(a, b, p) > 0 && cross(b, c, p) > 0 && cross(c, a, p) > 0) return false;
    }
    return true;
  };
  const triangles = [];
  let left = n;
  let i = 0;
  let tries = 0;
  while (left > 3) {
    const a = prev[i], c = next[i];
    if (isEar(a, i, c) || tries > left) {
      // (after a full round without an ear, which only rounding errors
      // could cause, cut one off anyway so this always finishes)
      triangles.push(a, i, c);
      next[a] = c;
      prev[c] = a;
      left--;
      i = a;
      tries = 0;
    } else {
      i = c;
      tries++;
    }
  }
  triangles.push(prev[i], i, next[i]);
  return triangles;
}
