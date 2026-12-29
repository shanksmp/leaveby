export type Program = { p: WebGLProgram; u: Record<string, WebGLUniformLocation | null> };
export function program(gl: WebGL2RenderingContext, vs: string, fs: string): Program {
  const p = gl.createProgram()!;
  if (fs.includes("RAW_DEPTH") && !comparesDepth(gl)) fs = fs.replace("\n", "\n#define RAW_DEPTH\n");
  for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]] as const) {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(s) ?? "shader");
    gl.attachShader(p, s);
  }
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(gl.getProgramInfoLog(p) ?? "link");
  const u: Program["u"] = {};
  for (let i = 0, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS) ?? 0; i < n; i++) { const name = gl.getActiveUniform(p, i)!.name; u[name] = gl.getUniformLocation(p, name); }
  return { p, u };
}

const compares = new WeakMap<WebGL2RenderingContext, boolean>();
/**
 * Whether the graphics chip can answer "is this point in shadow?" by itself. The iPhone simulator says yes for every point,
 * which lays shade over the whole city. So ask once about a point that is surely in the sun; if wrong, our own code compares.
 */
export function comparesDepth(gl: WebGL2RenderingContext) {
  let ok = compares.get(gl);
  if (ok !== undefined) return ok;
  compares.set(gl, true); // also keeps the small program below from asking again
  const p = program(gl, `#version 300 es
void main(){ gl_Position=vec4(vec2(gl_VertexID&1,gl_VertexID>>1)*4.-1.,0.,1.); }`, `#version 300 es
precision highp float; uniform highp sampler2DShadow u_t; out vec4 o; void main(){ o=vec4(texture(u_t,vec3(.5))); }`);
  const depth = gl.createTexture(), picture = gl.createTexture(), a = gl.createFramebuffer(), b = gl.createFramebuffer(), vao = gl.createVertexArray(), px = new Uint8Array(4);
  const set = (k: number, v: number) => gl.texParameteri(gl.TEXTURE_2D, k, v);
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, picture); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, 1, 1);
  gl.bindFramebuffer(gl.FRAMEBUFFER, b); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, picture, 0);
  gl.bindTexture(gl.TEXTURE_2D, depth); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, 4, 4);
  set(gl.TEXTURE_MIN_FILTER, gl.LINEAR); set(gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE); set(gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL);
  gl.bindFramebuffer(gl.FRAMEBUFFER, a); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, depth, 0); gl.drawBuffers([gl.NONE]); gl.readBuffer(gl.NONE);
  gl.disable(gl.SCISSOR_TEST); gl.depthMask(true); gl.clearDepth(1); gl.clear(gl.DEPTH_BUFFER_BIT);
  gl.bindFramebuffer(gl.FRAMEBUFFER, b); gl.viewport(0, 0, 1, 1); gl.colorMask(true, true, true, true);
  for (const k of [gl.DEPTH_TEST, gl.STENCIL_TEST, gl.BLEND, gl.CULL_FACE]) gl.disable(k);
  gl.useProgram(p.p); gl.uniform1i(p.u.u_t, 0); gl.bindVertexArray(vao); gl.drawArrays(gl.TRIANGLES, 0, 3);
  gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); ok = px[0] > 127 || gl.isContextLost();
  const cv = gl.canvas; gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, cv.width, cv.height); gl.bindVertexArray(null); gl.bindTexture(gl.TEXTURE_2D, null); gl.useProgram(null);
  gl.deleteProgram(p.p); gl.deleteTexture(depth); gl.deleteTexture(picture); gl.deleteFramebuffer(a); gl.deleteFramebuffer(b); gl.deleteVertexArray(vao);
  compares.set(gl, ok);
  return ok;
}
