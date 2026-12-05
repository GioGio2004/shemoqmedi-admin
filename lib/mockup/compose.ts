/**
 * Mockup renderer for the admin Cover tool: puts a listing screenshot into a
 * licensed photo mockup, in the browser, with one WebGL2 pass.
 *
 * The mockup's files come from the admin's own computer (lib/mockup/
 * library.ts) and never leave it; only the finished, flattened image is
 * uploaded. That is what the mockups-design.com licence allows: closed
 * formats only, no sharing of the mockup or an editable copy.
 *
 * A scene is three pictures, measured from the PSD's own compositor
 * (shemoqmedi-brand/cover-studio/psd_extract2.py), pixel by pixel:
 *
 *   scene   W: the scene with a white screen on a white background
 *   bgk     B: how much of the background colour shows (scenes with one)
 *   screen  S: how much of the screen's colour shows, inside screenBox
 *
 *   out = max(W - B * (1 - background), 0)
 *   out = max(out - S * (1 - screenshot), 0)
 *
 * W - B is the scene without its background (device, stand, paper). Where
 * that is coloured (a pink desktop, a red poster stand) it can be repainted:
 * the colour is swapped, the shading kept.
 *
 * Every blend the mockups use (normal, multiply, screen, linear burn, masks,
 * clipping) is a straight line in the screenshot and in the background, so
 * this reproduces the PSD exactly: antialiased edges, rounded corners,
 * highlights, paper texture, shadows on a recoloured background.
 *
 * The screenshot can be a still image or a video frame (lib/mockup/video.ts
 * draws a video into a scene frame by frame). Finished files are drawn at
 * twice their size and scaled down (drawMockup), with the texture detail
 * level biased towards the sharper mipmap: small text on the screen stays
 * crisp instead of being averaged with a blurrier level.
 */

export type Quad = [number, number, number, number, number, number, number, number];
export type Box = [number, number, number, number];

export type MockupRecipe = {
  id: string;
  /** 2: the W / B / S format above. Older folders are rebuilt with build_library.py. */
  format: 2;
  label: string;
  source?: string;
  /** Scene size in px (the PSD's canvas), e.g. 4000 x 3000. */
  stage: [number, number];
  /** The screen smart object's own size; the screenshot is fitted into it. */
  inner: [number, number];
  /** Screen corners in scene px: top-left, top-right, bottom-right, bottom-left. */
  quad: Quad;
  /** The part of the scene the `screen` picture covers. */
  screenBox: Box;
  /** Scenes whose background colour can be changed, with the PSD's own colour. */
  background?: { default: string } | null;
  /** Scenes with a coloured object that can be repainted: what to call it, and its own colour. */
  tint?: { label: string; ref: string } | null;
  /**
   * Device scenes: the screen's edge (bezel), measured by
   * cover-studio/bezel.py: its own colour, and how far it reaches past the
   * screen on each side in the screen's own px [left, top, right, bottom].
   */
  bezel?: { ref: string; margin: [number, number, number, number] } | null;
  /**
   * The flat background reaches all four edges of the photo, so the scene can
   * be drawn smaller than the picture (the Studio's taller post shapes): the
   * renderer repeats the edge pixels, which is seamless only there.
   */
  extend?: boolean;
  /** The screen's light on the room (stage screens), drawn blurred with multiply. */
  spill?: { opacity: number; quad: Quad }[];
  /** Framing for a 16:9 cover, and how the screenshot fits (posters fill the paper, devices default to full width). */
  defaults: { zoom: number; panX: number; panY: number; fit?: "width" | "fill" };
};

/** The framing's zoom range: 1 covers the picture; below 1 only for a scene that can extend (recipe.extend). */
export const ZOOM_MAX = 2.2;
export const ZOOM_OUT_MIN = 0.4;

export type MockupView = {
  zoom: number;
  panX: number;
  panY: number;
  /** Where the screenshot sits inside the screen, 0..1 (CSS object-position). */
  focusX: number;
  focusY: number;
  spill: boolean;
  /**
   * "width": the screenshot always spans the screen edge to edge and only
   * the bottom of the page is cut, like a browser window (a short screenshot
   * gets its own bottom colour below it). "fill": it covers the screen,
   * cropping the sides when it is wider. Missing (older mockups) = "fill".
   */
  fit?: "width" | "fill";
  /** Background colour "#rrggbb", for scenes that have one. Missing = the scene's own. */
  bg?: string;
  /**
   * A picture as the background instead of the colour, for scenes that have
   * one (its URL): it covers the whole finished picture, the device's shadows
   * fall on it. Missing = the colour.
   */
  bgImage?: string;
  /** Colour of the scene's coloured object (device, stand), "#rrggbb". Missing = its own. */
  tint?: string;
  /** Colour of the screen's edge (bezel), "#rrggbb". Missing = its own. */
  bezel?: string;
};

export type MockupLayers = {
  recipe: MockupRecipe;
  scene: TexImageSource;
  bgk: TexImageSource | null;
  screen: TexImageSource;
};

/** Homography mapping the four src points onto the four dst points (row-major 3x3). */
export function homography(src: number[][], dst: number[][]): number[] {
  const A: number[][] = [];
  const b: number[] = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = src[i];
    const [u, w] = dst[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]);
    b.push(u);
    A.push([0, 0, 0, x, y, 1, -w * x, -w * y]);
    b.push(w);
  }
  for (let c = 0; c < 8; c++) {
    let p = c;
    for (let r = c + 1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    [A[c], A[p]] = [A[p], A[c]];
    [b[c], b[p]] = [b[p], b[c]];
    for (let r = c + 1; r < 8; r++) {
      const f = A[r][c] / A[c][c];
      for (let k = c; k < 8; k++) A[r][k] -= f * A[c][k];
      b[r] -= f * b[c];
    }
  }
  const h = new Array<number>(8).fill(0);
  for (let r = 7; r >= 0; r--) {
    let s = b[r];
    for (let k = r + 1; k < 8; k++) s -= A[r][k] * h[k];
    h[r] = s / A[r][r];
  }
  return [...h, 1];
}

function invert3(m: number[]): number[] {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h;
  const B = -(d * i - f * g);
  const C = d * h - e * g;
  const det = a * A + b * B + c * C;
  return [
    A / det, -(b * i - c * h) / det, (b * f - c * e) / det,
    B / det, (a * i - c * g) / det, -(a * f - c * d) / det,
    C / det, -(a * h - b * g) / det, (a * e - b * d) / det,
  ];
}

/** Scene px -> screen (inner) px, as a column-major mat3 for GLSL. */
function sceneToInner(quad: Quad, inner: [number, number]): Float32Array {
  const [iw, ih] = inner;
  const H = homography(
    [[0, 0], [iw, 0], [iw, ih], [0, ih]],
    [[quad[0], quad[1]], [quad[2], quad[3]], [quad[4], quad[5]], [quad[6], quad[7]]],
  );
  const Hi = invert3(H);
  return new Float32Array([Hi[0], Hi[3], Hi[6], Hi[1], Hi[4], Hi[7], Hi[2], Hi[5], Hi[8]]);
}

/** "#rrggbb" -> 0..1 channels; null when it is not a colour. */
export function parseHex(hex: string | undefined | null): [number, number, number] | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex ?? "");
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

const VERT = `#version 300 es
in vec2 p;
void main() { gl_Position = vec4(p, 0.0, 1.0); }`;

const FRAG = `#version 300 es
precision highp float;
out vec4 outColor;
uniform vec2 uOut;
uniform vec3 uView;           // tx, ty, scale: scene = (out - t) / s
uniform vec2 uStage;
uniform sampler2D uScene;     // W
uniform sampler2D uBgK;       // B
uniform int uHasBg;
uniform vec3 uBg;
uniform int uHasBgImg;        // a picture instead of the background colour
uniform sampler2D uBgImg;
uniform vec2 uBgImgSize;
uniform int uHasTint;
uniform vec3 uTint;
uniform float uTintRef;       // luminance of the object's own colour
uniform int uHasBezel;
uniform vec3 uBezel;          // the chosen screen-edge colour
uniform vec3 uBezelRef;       // the screen edge's own colour
uniform vec4 uBezelMargin;    // how far it reaches past the screen: left, top, right, bottom (inner px)
uniform float uBezelSnap;     // about 3 scene px, in inner px: the screen's own soft edge
uniform sampler2D uScreenK;   // S, inside uScreenBox
uniform vec4 uScreenBox;
uniform sampler2D uShot;
uniform float uShotBias;      // mipmap level bias: below 0 = sharper
uniform float uSceneBias;
uniform vec2 uShotSize;
uniform vec2 uInner;
uniform vec2 uFocus;
uniform int uFitWidth;
uniform vec3 uFill;           // the screenshot's bottom colour, below a short screenshot
uniform mat3 uScreen;
uniform int uSpillCount;
uniform mat3 uSpill[4];
uniform float uSpillOpacity[4];

vec2 toInner(mat3 H, vec2 s) { vec3 q = H * vec3(s, 1.0); return q.xy / q.z; }

vec2 shotUv(vec2 inner) {
  float k = uFitWidth == 1 ? uInner.x / uShotSize.x : max(uInner.x / uShotSize.x, uInner.y / uShotSize.y);
  vec2 d = uShotSize * k;
  vec2 o = (uInner - d) * uFocus;
  if (uFitWidth == 1) {
    o.x = 0.0;
    if (d.y < uInner.y) o.y = 0.0;   // short screenshot: top-aligned, its colour below
  }
  return (inner - o) / d;
}

vec3 shotColor(vec2 uv) {
  if (uv.y > 1.0) return uFill;
  return texture(uShot, clamp(uv, 0.0, 1.0), uShotBias).rgb;
}

float coverage(vec2 inner) {
  float e = min(min(inner.x, uInner.x - inner.x), min(inner.y, uInner.y - inner.y));
  float px = max(length(dFdx(inner)), length(dFdy(inner)));
  return clamp(e / max(px, 1e-4) + 0.5, 0.0, 1.0);
}

void main() {
  vec2 o = vec2(gl_FragCoord.x, uOut.y - gl_FragCoord.y);
  vec2 s = (o - uView.xy) / uView.z;
  vec2 suv = s / uStage;

  vec3 w = texture(uScene, suv, uSceneBias).rgb;
  vec3 b = uHasBg == 1 ? texture(uBgK, suv, uSceneBias).rgb : vec3(0.0);
  // The scene without its background (below 0 where a shadow burns the background).
  vec3 dev = w - b;
  vec2 si = toInner(uScreen, s);
  float paint = 0.0;
  if (uHasTint == 1) {
    // Repaint what is coloured: its saturation says how much paint, its luminance keeps the shading.
    vec3 d = max(dev, 0.0);
    float mx = max(d.r, max(d.g, d.b));
    float mn = min(d.r, min(d.g, d.b));
    float sat = mx > 0.004 ? (mx - mn) / mx : 0.0;
    float y = dot(d, vec3(0.2126, 0.7152, 0.0722));
    // Coloured for real, not image noise on a near-neutral pixel: the colour
    // difference itself must be visible, not only large next to a small value.
    paint = smoothstep(0.05, 0.14, sat) * smoothstep(0.03, 0.07, mx - mn);
    dev = mix(dev, uTint * (y / uTintRef), paint);
  }
  if (uHasBezel == 1) {
    // The screen's edge: the band just outside the screen, as far as it was
    // measured, where the colour is still the edge's own (not the chin, the
    // lid or the background). The new colour replaces the old one and keeps
    // the light on it (highlights, the camera dot, soft edges).
    float px = max(max(length(dFdx(si)), length(dFdy(si))), 1e-4);
    vec4 m = uBezelMargin;
    float eOut = min(min(si.x + m.x, uInner.x + m.z - si.x), min(si.y + m.y, uInner.y + m.w - si.y));
    float eIn = min(min(si.x, uInner.x - si.x), min(si.y, uInner.y - si.y));
    float band = clamp(eOut / px + 0.5, 0.0, 1.0) * (1.0 - smoothstep(uBezelSnap, 2.0 * uBezelSnap, eIn));
    // Where the screen shows, the screenshot replaces the white of W: only the
    // rest of the pixel is edge. This also takes the screen's own soft rim,
    // which would otherwise stay a light line against a dark edge.
    vec2 kuv0 = (s - uScreenBox.xy) / (uScreenBox.zw - uScreenBox.xy);
    float sk = all(greaterThanEqual(kuv0, vec2(0.0))) && all(lessThanEqual(kuv0, vec2(1.0)))
      ? dot(texture(uScreenK, kuv0, uSceneBias).rgb, vec3(1.0 / 3.0)) : 0.0;
    // How much of the pixel is device (the rest is background, already taken out of dev).
    float a = uHasBg == 1 ? clamp(1.0 - (b.r + b.g + b.b) / 3.0, 0.0, 1.0) : 1.0;
    vec3 own = a > 0.02 ? max(dev, 0.0) / a : vec3(0.0);
    vec3 diff = abs(own - uBezelRef);
    // Still the edge's own colour; right at the screen it always is (the rim blends both).
    float like = max(1.0 - smoothstep(0.1, 0.2, max(diff.r, max(diff.g, diff.b))), 1.0 - smoothstep(uBezelSnap, 2.0 * uBezelSnap, abs(eIn)));
    dev += a * (uBezel - uBezelRef) * band * (1.0 - sk) * like * (1.0 - paint);
    // The edge's outer rim: in the photo the old edge colour fades into the
    // body there, and the body's lit chamfer sits right next to it. Those
    // pixels are neither the edge's colour nor coloured enough for the device
    // colour, so they would stay a thin line of the old colour around the
    // new edge. On the rim nothing may stand out from the new colour towards
    // the old one (lighter, when a light edge was made dark; darker, when a
    // dark one was made light): it takes the new colour.
    vec3 luma = vec3(0.2126, 0.7152, 0.0722);
    float yNew = dot(uBezel, luma);
    float toward = dot(uBezelRef, luma) - yNew;
    float reach = 0.5 * uBezelSnap + 0.5 * px;
    float rim = clamp((eOut + reach) / px + 0.5, 0.0, 1.0) * (1.0 - smoothstep(uBezelSnap, 2.0 * uBezelSnap, eOut))
      * smoothstep(uBezelSnap, 2.0 * uBezelSnap, -eIn) * (1.0 - sk);
    if (a > 0.02 && rim > 0.0) {
      float off = (dot(max(dev, 0.0) / a, luma) - yNew) * sign(toward);
      dev = mix(dev, a * uBezel, rim * smoothstep(0.0, 0.08, off) * smoothstep(0.02, 0.06, abs(toward)));
    }
  }
  // The background: its colour, or a picture covering the whole output (centred, cropped to fit).
  vec3 bgc = uBg;
  if (uHasBgImg == 1) {
    float bk = max(uOut.x / uBgImgSize.x, uOut.y / uBgImgSize.y);
    vec2 bd = uBgImgSize * bk;
    bgc = texture(uBgImg, clamp((o - (uOut - bd) * 0.5) / bd, 0.0, 1.0), uSceneBias).rgb;
  }
  vec3 c = clamp(dev + b * bgc, 0.0, 1.0);

  // The screen's light on the room (stage screens), never on the screen itself.
  if (uSpillCount > 0) {
    float a = coverage(si);
    for (int i = 0; i < 4; i++) {
      if (i >= uSpillCount) break;
      vec2 ri = toInner(uSpill[i], s);
      float ra = coverage(ri);
      if (ra > 0.0) {
        vec3 blur = textureLod(uShot, clamp(shotUv(ri), 0.0, 1.0), 6.0).rgb;
        c = mix(c, c * blur, ra * uSpillOpacity[i] * (1.0 - a));
      }
    }
  }

  // The screenshot: S already carries the screen's shape, edges and highlights.
  vec2 kuv = (s - uScreenBox.xy) / (uScreenBox.zw - uScreenBox.xy);
  if (all(greaterThanEqual(kuv, vec2(0.0))) && all(lessThanEqual(kuv, vec2(1.0)))) {
    vec3 k = texture(uScreenK, kuv, uSceneBias).rgb;
    // Only the screen takes the screenshot's colour: beyond it (plus two
    // pixels for S's own soft edge) nothing does, whatever S holds there.
    float e = min(min(si.x, uInner.x - si.x), min(si.y, uInner.y - si.y));
    float px = max(length(dFdx(si)), length(dFdy(si)));
    float near = clamp(e / max(px, 1e-4) + 2.0, 0.0, 1.0);
    c = max(c - k * (1.0 - shotColor(shotUv(si))) * near, 0.0);
  }

  outColor = vec4(c, 1.0);
}`;

function sizeOf(src: TexImageSource): [number, number] {
  const s = src as {
    width?: number;
    height?: number;
    naturalWidth?: number;
    naturalHeight?: number;
    videoWidth?: number;
    videoHeight?: number;
    displayWidth?: number;
    displayHeight?: number;
  };
  return [s.naturalWidth || s.videoWidth || s.displayWidth || s.width || 1, s.naturalHeight || s.videoHeight || s.displayHeight || s.height || 1];
}

/** Average colour of the screenshot's bottom row, 0..1 (fills below a short screenshot). */
function bottomColour(src: TexImageSource, [w, h]: [number, number]): [number, number, number] {
  try {
    const c = new OffscreenCanvas(64, 1);
    const ctx = c.getContext("2d");
    if (!ctx) return [0, 0, 0];
    ctx.drawImage(src as CanvasImageSource, 0, h - 2, w, 2, 0, 0, 64, 1);
    const px = ctx.getImageData(0, 0, 64, 1).data;
    let r = 0, g = 0, b = 0;
    for (let i = 0; i < px.length; i += 4) {
      r += px[i];
      g += px[i + 1];
      b += px[i + 2];
    }
    const n = (px.length / 4) * 255;
    return [r / n, g / n, b / n];
  } catch {
    return [0, 0, 0];
  }
}

/**
 * A renderer bound to one canvas. Textures are uploaded once per scene and
 * per screenshot (with mipmaps, so a 4000 px scene stays smooth in a small
 * preview), and the preview redraws cheaply while sliders move.
 */
export function createMockupRenderer(canvas: HTMLCanvasElement | OffscreenCanvas) {
  const gl = canvas.getContext("webgl2", {
    preserveDrawingBuffer: true,
    premultipliedAlpha: false,
    antialias: false,
  }) as WebGL2RenderingContext | null;
  if (!gl) throw new Error("This browser can't draw mockups (WebGL2 is off). Try Chrome or Edge.");
  if (gl.isContextLost()) throw new Error("The preview lost its graphics context. Close the tool and open it again.");

  const compile = (type: number, src: string) => {
    const sh = gl.createShader(type)!;
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh) || "Shader error");
    return sh;
  };
  const prog = gl.createProgram()!;
  gl.attachShader(prog, compile(gl.VERTEX_SHADER, VERT));
  gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, FRAG));
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) || "Link error");
  gl.useProgram(prog);

  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(prog, "p");
  gl.enableVertexAttribArray(loc);
  gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

  const U = (n: string) => gl.getUniformLocation(prog, n);
  const units = { scene: 0, shot: 1, bgk: 2, screen: 3, bgImg: 4 } as const;
  const textures = new Map<number, WebGLTexture>();
  const aniso = gl.getExtension("EXT_texture_filter_anisotropic");
  const maxAniso = aniso ? Math.min(16, Number(gl.getParameter(aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT)) || 1) : 1;
  const dims = gl.getParameter(gl.MAX_VIEWPORT_DIMS) as Int32Array | null;
  const maxSide = Math.min(dims ? dims[0] : 4096, dims ? dims[1] : 4096, Number(gl.getParameter(gl.MAX_RENDERBUFFER_SIZE)) || 4096);

  const upload = (unit: number, src: TexImageSource | null) => {
    let t = textures.get(unit);
    if (!t) {
      t = gl.createTexture()!;
      textures.set(unit, t);
    }
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    if (src) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    if (src) {
      // Mipmaps: without them a scene shown at a third of its size looks jagged.
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      if (aniso) gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, maxAniso);
    } else {
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    }
  };

  gl.uniform1i(U("uScene"), units.scene);
  gl.uniform1i(U("uShot"), units.shot);
  gl.uniform1i(U("uBgK"), units.bgk);
  gl.uniform1i(U("uScreenK"), units.screen);
  gl.uniform1i(U("uBgImg"), units.bgImg);
  upload(units.bgImg, null);

  let layers: MockupLayers | null = null;
  let shotSize: [number, number] = [1, 1];
  let fill: [number, number, number] = [0, 0, 0];
  let backdrop: TexImageSource | null = null;
  let backdropSize: [number, number] = [1, 1];

  return {
    setScene(next: MockupLayers) {
      if (layers === next) return;
      layers = next;
      upload(units.scene, next.scene);
      upload(units.bgk, next.bgk);
      upload(units.screen, next.screen);
    },
    /**
     * The screenshot (an image, or a video frame). `keepFill`: a video's next
     * frame keeps the bottom colour of its first one (reading it back every
     * frame would cost time and make the colour flicker).
     */
    setShot(shot: TexImageSource, opts: { keepFill?: boolean } = {}) {
      shotSize = sizeOf(shot);
      if (!opts.keepFill) fill = bottomColour(shot, shotSize);
      upload(units.shot, shot);
    },
    /**
     * The picture drawn as the background (view.bgImage, decoded), or null
     * for the colour. Used only by scenes whose background can be changed.
     */
    setBackdrop(next: TexImageSource | null) {
      if (backdrop === next) return;
      backdrop = next;
      backdropSize = next ? sizeOf(next) : [1, 1];
      upload(units.bgImg, next);
    },
    /** The largest picture this browser can draw in one pass, per side. */
    maxSide,
    /** `sharpen`: the mipmap bias (default on); off draws the way the tool did before 2026-12-02. */
    render(width: number, height: number, view: MockupView, opts: { sharpen?: boolean } = {}) {
      if (!layers) return;
      const r = layers.recipe;
      if (canvas.width !== width) canvas.width = width;
      if (canvas.height !== height) canvas.height = height;
      const [SW, SH] = r.stage;
      const scale = Math.max(width / SW, height / SH) * view.zoom;
      gl.uniform2f(U("uOut"), width, height);
      gl.uniform3f(U("uView"), (width - SW * scale) * view.panX, (height - SH * scale) * view.panY, scale);
      gl.uniform2f(U("uStage"), SW, SH);
      const bg = layers.bgk && r.background ? (parseHex(view.bg) ?? parseHex(r.background.default)) : null;
      gl.uniform1i(U("uHasBg"), bg ? 1 : 0);
      gl.uniform3f(U("uBg"), ...(bg ?? [1, 1, 1]));
      gl.uniform1i(U("uHasBgImg"), bg && backdrop && view.bgImage ? 1 : 0);
      gl.uniform2f(U("uBgImgSize"), backdropSize[0], backdropSize[1]);
      const tintRef = bg && r.tint ? parseHex(r.tint.ref) : null;
      const tint = tintRef ? parseHex(view.tint) : null;
      gl.uniform1i(U("uHasTint"), tint ? 1 : 0);
      gl.uniform3f(U("uTint"), ...(tint ?? [1, 1, 1]));
      gl.uniform1f(U("uTintRef"), tintRef ? Math.max(0.05, 0.2126 * tintRef[0] + 0.7152 * tintRef[1] + 0.0722 * tintRef[2]) : 1);
      const bezelRef = r.bezel ? parseHex(r.bezel.ref) : null;
      const bezel = bezelRef ? parseHex(view.bezel) : null;
      gl.uniform1i(U("uHasBezel"), bezel ? 1 : 0);
      gl.uniform3f(U("uBezel"), ...(bezel ?? [1, 1, 1]));
      gl.uniform3f(U("uBezelRef"), ...(bezelRef ?? [1, 1, 1]));
      gl.uniform4f(U("uBezelMargin"), ...(r.bezel?.margin ?? [0, 0, 0, 0]));
      // Scene px per screen px, from the screen's top edge.
      const perInner = Math.hypot(r.quad[2] - r.quad[0], r.quad[3] - r.quad[1]) / r.inner[0];
      gl.uniform1f(U("uBezelSnap"), 3 / Math.max(perInner, 1e-3));
      gl.uniform4f(U("uScreenBox"), ...r.screenBox);
      gl.uniform2f(U("uShotSize"), shotSize[0], shotSize[1]);
      gl.uniform2f(U("uInner"), r.inner[0], r.inner[1]);
      gl.uniform2f(U("uFocus"), view.focusX, view.focusY);
      // A level sharper than the default choice (which blends towards a blurrier mipmap).
      const sharpen = opts.sharpen ?? true;
      gl.uniform1f(U("uShotBias"), sharpen ? -0.6 : 0);
      gl.uniform1f(U("uSceneBias"), sharpen ? -0.4 : 0);
      gl.uniform1i(U("uFitWidth"), view.fit === "width" ? 1 : 0);
      gl.uniform3f(U("uFill"), fill[0], fill[1], fill[2]);
      gl.uniformMatrix3fv(U("uScreen"), false, sceneToInner(r.quad, r.inner));
      const spill = view.spill ? (r.spill ?? []).slice(0, 4) : [];
      gl.uniform1i(U("uSpillCount"), spill.length);
      spill.forEach((s, i) => {
        gl.uniformMatrix3fv(U(`uSpill[${i}]`), false, sceneToInner(s.quad, r.inner));
        gl.uniform1f(U(`uSpillOpacity[${i}]`), s.opacity * 0.85);
      });
      gl.viewport(0, 0, width, height);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    },
    /**
     * Frees the textures and program. The context itself stays usable: React
     * may attach the same canvas again (dev mode mounts twice), and a lost
     * context can't compile shaders.
     */
    dispose() {
      textures.forEach((t) => gl.deleteTexture(t));
      textures.clear();
      gl.deleteProgram(prog);
      gl.deleteBuffer(buf);
    },
    /** Hands the GPU memory back; only for a canvas that is thrown away. */
    release() {
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    },
  };
}

export type MockupRenderer = ReturnType<typeof createMockupRenderer>;

/**
 * Draws the mockup into `out` (a 2D canvas of the finished size): the scene
 * is rendered `supersample` times larger, then scaled down with the browser's
 * high-quality filter, so the page on the screen and the device's edges come
 * out sharp and clean. `glCanvas` is the renderer's own canvas.
 */
export function drawMockup(
  renderer: MockupRenderer,
  glCanvas: HTMLCanvasElement | OffscreenCanvas,
  out: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  width: number,
  height: number,
  view: MockupView,
  supersample = 2,
) {
  const k = Math.max(1, Math.min(supersample, renderer.maxSide / width, renderer.maxSide / height));
  const w = Math.round(width * k);
  const h = Math.round(height * k);
  renderer.render(w, h, view);
  out.imageSmoothingEnabled = true;
  out.imageSmoothingQuality = "high";
  out.drawImage(glCanvas, 0, 0, w, h, 0, 0, width, height);
}

/** The finished cover as a PNG file (the upload converts it to WebP). */
export async function renderMockupFile(
  layers: MockupLayers,
  shot: TexImageSource,
  view: MockupView,
  name: string,
  width = 2560,
  height = 1440,
): Promise<File> {
  const gl = document.createElement("canvas");
  const renderer = createMockupRenderer(gl);
  try {
    renderer.setScene(layers);
    renderer.setShot(shot);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const g = canvas.getContext("2d");
    if (!g) throw new Error("This browser can't finish the mockup.");
    drawMockup(renderer, gl, g, width, height, view);
    const blob = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Could not export the mockup."))), "image/png"),
    );
    return new File([blob], name, { type: "image/png" });
  } finally {
    renderer.dispose();
    renderer.release();
  }
}
