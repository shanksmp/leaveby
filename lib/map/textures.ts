// Surface detail, made once in the browser instead of downloaded. Mipmaps average it away with distance,
// which is what keeps the picture calm: no shimmer and no grain.
const SIZE = 256;

/** Layers: 0 building fronts, 1 train steel, 2 water. rgb: surface direction (and for water, a in rgb.b its caustics); a: windows, grooves or drifting fog. */
export function surfaceTextures(gl: WebGL2RenderingContext) {
  const out = new Uint8Array(SIZE * SIZE * 4 * 3), step = (a: number, b: number, x: number) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  const wrap = (v: number) => ((v % 1) + 1) % 1;
  // Building front: two windows by two floors, each set back into the wall.
  const window = (u: number, v: number) => { const x = Math.abs(wrap(u * 2) - 0.5), y = Math.abs(wrap(v * 2) - 0.53); return (1 - step(0.27, 0.32, x)) * (1 - step(0.29, 0.34, y)); };
  const front = (u: number, v: number) => -window(u, v) - 0.25 * (1 - step(0.0, 0.035, Math.abs(wrap(v * 2 + 0.03) - 0.03)));
  // Train sides are ribbed steel, like the real cars.
  const steel = (_u: number, v: number) => 0.5 * Math.sin(v * Math.PI * 2 * 8);
  // Waves that repeat without a seam: whole numbers of ripples in both directions.
  const waves = [[2, 1, 0.3], [-1, 3, 1.9], [4, -2, 4.1], [3, 5, 2.2], [-5, 3, 0.9], [6, 4, 5.3], [-4, -7, 3.6]];
  const water = (u: number, v: number) => waves.reduce((s, [a, b, p]) => s + Math.sin((a * u + b * v) * Math.PI * 2 + p) / Math.hypot(a, b), 0);
  let seed = 7; const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const cells = Array.from({ length: 26 }, () => [random(), random()]), soft = Array.from({ length: 9 }, (_, i) => [((i * 3) % 4) - 2, ((i * 5) % 5) - 2, random() * 6.28]);
  const caustic = (u: number, v: number) => { // the bright web of light where neighbouring ripples meet
    let a = 9, b = 9;
    for (const [x, y] of cells) { let dx = Math.abs(u - x), dy = Math.abs(v - y); dx = Math.min(dx, 1 - dx); dy = Math.min(dy, 1 - dy); const d = Math.hypot(dx, dy); if (d < a) { b = a; a = d; } else if (d < b) b = d; }
    return Math.pow(1 - step(0, 0.075, b - a), 1.6);
  };
  const cloud = (u: number, v: number) => 0.5 + soft.reduce((s, [a, b, p]) => s + Math.sin((a * u + b * v) * Math.PI * 2 + p), 0) / 11;
  const e = 1 / SIZE;
  [[front, 5], [steel, 14], [water, 7]].forEach(([f, deep], layer) => {
    const h = f as (u: number, v: number) => number, k = (deep as number) / SIZE * 32;
    for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
      const u = x * e, v = y * e, o = (layer * SIZE * SIZE + y * SIZE + x) * 4;
      const nx = (h(u - e, v) - h(u + e, v)) * k, ny = (h(u, v - e) - h(u, v + e)) * k, l = Math.hypot(nx, ny, 1);
      out[o] = 127.5 + (127.5 * nx) / l; out[o + 1] = 127.5 + (127.5 * ny) / l;
      out[o + 2] = layer === 2 ? 255 * caustic(u, v) : 255 / l;
      out[o + 3] = 255 * Math.max(0, Math.min(1, layer === 0 ? window(u, v) : layer === 1 ? 0.5 + steel(u, v) : cloud(u, v)));
    }
  });
  const t = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D_ARRAY, t);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  gl.texImage3D(gl.TEXTURE_2D_ARRAY, 0, gl.RGBA8, SIZE, SIZE, 3, 0, gl.RGBA, gl.UNSIGNED_BYTE, out);
  gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  const sharp = gl.getExtension("EXT_texture_filter_anisotropic");
  if (sharp) gl.texParameterf(gl.TEXTURE_2D_ARRAY, sharp.TEXTURE_MAX_ANISOTROPY_EXT, 4);
  return t;
}
