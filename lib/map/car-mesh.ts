// One 'L' car, built from numbers: rounded roof, underframe, wheels, roof units, and the light a leading car throws on the track.
// A unit car runs from -0.5 to 0.5 along x and y and 0 to 1 upwards; the shader stretches it and paints windows, doors and lamps.

/** Which part a corner belongs to. The shader paints each differently; 0 is the plain box used when trains are far away. */
export const PART = { body: 1, end: 3, under: 4, unit: 5, gangway: 6, beam: 7, wheel: 8 } as const;
type V = [number, number, number];
const WIDE = 3.1, HIGH = 3.9, LONG = 14; // rough metres, only for getting the slope of rounded surfaces right

/** Triangles as x, y, z, normal x, y, z, part. */
export function carMesh(): Float32Array {
  const out: number[] = [];
  const corner = (p: V, n: V, part: number) => { const l = Math.hypot(...n) || 1; out.push(...p, n[0] / l, n[1] / l, n[2] / l, part); };
  const quad = (a: V, b: V, c: V, d: V, na: V, nb: V, part: number) => { corner(a, na, part); corner(b, nb, part); corner(c, nb, part); corner(a, na, part); corner(c, nb, part); corner(d, na, part); };
  const block = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, part: number) => {
    const f = (a: V, b: V, c: V, d: V, n: V) => quad(a, b, c, d, n, n, part);
    f([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, 1]);
    f([x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1], [0, 1, 0]); f([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], [0, -1, 0]);
    f([x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1], [1, 0, 0]); f([x0, y0, z0], [x0, y1, z0], [x0, y1, z1], [x0, y0, z1], [-1, 0, 0]);
  };

  // Outline of the body seen from the front, right side up and over to the left.
  const half: [number, number][] = [[0.47, 0.13], [0.5, 0.2], [0.5, 0.72], [0.485, 0.79], [0.445, 0.85], [0.375, 0.9], [0.27, 0.935], [0.14, 0.955], [0, 0.96]];
  const ring = [...half, ...half.slice(0, -1).reverse().map(([y, z]): [number, number] => [-y, z])];
  const slope = ring.map((_, i): V => { // the average of the two faces that meet here, so the roof shades as one curve
    const at = (k: number) => ring[Math.max(0, Math.min(ring.length - 1, k))], a = at(i - 1), b = at(i + 1);
    return [0, (b[1] - a[1]) * HIGH, -(b[0] - a[0]) * WIDE];
  });
  slope[1] = slope[2] = [0, 1, 0]; slope[ring.length - 2] = slope[ring.length - 3] = [0, -1, 0];
  // The ends are drawn in a little, like the real cars' corners.
  const rings = [[-0.5, 0.9], [-0.487, 0.975], [-0.465, 1], [0.465, 1], [0.487, 0.975], [0.5, 0.9]];
  const place = (r: number[], i: number): V => [r[0], ring[i][0] * r[1], 0.13 + (ring[i][1] - 0.13) * (1 - (1 - r[1]) * 0.35)];
  for (let r = 0; r < rings.length - 1; r++) {
    const lean = ((rings[r][1] - rings[r + 1][1]) * WIDE * 0.5) / ((rings[r + 1][0] - rings[r][0]) * LONG);
    for (let i = 0; i < ring.length - 1; i++) quad(place(rings[r], i), place(rings[r], i + 1), place(rings[r + 1], i + 1), place(rings[r + 1], i), [lean, slope[i][1], slope[i][2]].map((v, k) => (k ? v / Math.hypot(slope[i][1], slope[i][2]) : v)) as V, [lean, slope[i + 1][1], slope[i + 1][2]].map((v, k) => (k ? v / Math.hypot(slope[i + 1][1], slope[i + 1][2]) : v)) as V, PART.body);
  }
  for (const [r, n] of [[rings[0], [-1, 0, 0]], [rings[rings.length - 1], [1, 0, 0]]] as [number[], V][])
    for (let i = 0; i < ring.length; i++) { corner([r[0], 0, 0.45], n, PART.end); corner(place(r, i), n, PART.end); corner(place(r, (i + 1) % ring.length), n, PART.end); } // all the way round, or the bottom is left open

  block(-0.46, 0.46, -0.4, 0.4, 0.09, 0.14, PART.under);
  for (const x of [-0.17, 0.02, 0.18]) block(x - 0.06, x + 0.06, -0.43, 0.43, 0.045, 0.12, PART.under); // equipment boxes
  for (const x of [-0.34, 0.34]) {
    block(x - 0.1, x + 0.1, -0.41, -0.35, 0.05, 0.12, PART.under); block(x - 0.1, x + 0.1, 0.35, 0.41, 0.05, 0.12, PART.under);
    for (const at of [x - 0.065, x + 0.065]) for (const side of [-1, 1]) for (let k = 0; k < 12; k++) {
      const rim = (i: number): V => { const a = (i / 12) * Math.PI * 2; return [at + (Math.cos(a) * 0.39) / LONG, side * 0.42, 0.1 + (Math.sin(a) * 0.39) / HIGH]; }, n: V = [0, side, 0];
      corner([at, side * 0.42, 0.1], n, PART.wheel); corner(rim(k), n, PART.wheel); corner(rim(k + 1), n, PART.wheel);
    }
  }
  for (const x of [-0.27, 0.27]) block(x - 0.1, x + 0.1, -0.27, 0.27, 0.9, 1, PART.unit);
  block(-0.545, -0.49, -0.2, 0.2, 0.17, 0.72, PART.gangway); // the way through to the car behind
  const beam = (x: number, y: number): V => [x, y, 0.01], up: V = [0, 0, 1];
  quad(beam(0.5, -0.36), beam(2.3, -1.05), beam(2.3, 1.05), beam(0.5, 0.36), up, up, PART.beam);
  return new Float32Array(out);
}
