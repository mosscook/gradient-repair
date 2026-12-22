/** How many gel lenses and how many flying drops the shader can draw at once. */
export const MAX_LENSES = 4;
export const MAX_DROPS = 8;

export const vertexSource = /* glsl */ `#version 300 es
in vec2 corner;
void main() { gl_Position = vec4(corner, 0.0, 1.0); }
`;

/**
 * The whole picture in one pass. Positions are in cells: (0, 0) is the middle of the top left
 * tile and y grows downward. Each layer is a function of position, so the gel can bend what is
 * under it by simply asking for the board somewhere else.
 */
export const fragmentSource = /* glsl */ `#version 300 es
precision highp float;
precision highp sampler2D;

uniform vec2 uCenter;      // board position in the middle of the screen
uniform vec2 uScreen;      // size of the drawing in pixels
uniform float uCell;       // pixels per cell
uniform vec2 uSize;        // columns and rows
uniform sampler2D uInner;  // rgb: the color growing in or shrinking away. a: how far it reaches
uniform sampler2D uOuter;  // rgb: the color around it. a: 1 for a tile that is fixed
uniform float uMelt;       // 0: tiles, 1: one smooth gradient
uniform float uTime;
uniform vec3 uAim;         // cell under this player's lens, and how visible its outline is
uniform vec3 uHome;        // this player's empty spot, the same way
uniform vec4 uLens[${MAX_LENSES}];   // head xy, first follower xy
uniform vec4 uTail[${MAX_LENSES}];   // last follower xy, size, wobble
uniform vec4 uFill[${MAX_LENSES}];   // absorbed color, and how full the lens is
uniform vec4 uDrop[${MAX_DROPS}];    // xy, radius, height
uniform vec3 uDropColor[${MAX_DROPS}];
out vec4 color;

const float GOO = 10.0;

float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }

vec3 tileAt(vec2 cell) {
  ivec2 c = ivec2(clamp(cell, vec2(0.0), uSize - 1.0));
  vec4 inner = texelFetch(uInner, c, 0);
  return inner.rgb;
}

/** The finished board as one unbroken gradient. */
vec3 melted(vec2 p) {
  vec2 q = clamp((p + 0.5) * (uSize - 1.0) / uSize, vec2(0.0), uSize - 1.0);
  vec2 c = floor(q);
  vec2 f = q - c;
  return mix(mix(tileAt(c), tileAt(c + vec2(1, 0)), f.x), mix(tileAt(c + vec2(0, 1)), tileAt(c + vec2(1, 1)), f.x), f.y);
}

float roundedBox(vec2 p, vec2 half_, float r) {
  vec2 q = abs(p) - half_ + r;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}

vec3 floorColor(vec2 p) {
  float d = length((p - (uSize - 1.0) * 0.5) / uSize);
  return mix(vec3(0.0125, 0.0132, 0.0165), vec3(0.0052, 0.0055, 0.007), smoothstep(0.2, 1.2, d));
}

vec3 board(vec2 p, float px) {
  vec2 mid = (uSize - 1.0) * 0.5;
  float edge = roundedBox(p - mid, uSize * 0.5, 0.2);
  if (edge > px) return floorColor(p);

  vec2 cell = clamp(floor(p + 0.5), vec2(0.0), uSize - 1.0);
  vec2 q = p - cell;
  vec4 inner = texelFetch(uInner, ivec2(cell), 0);
  vec4 outer = texelFetch(uOuter, ivec2(cell), 0);
  vec3 c = inner.rgb;
  if (inner.a < 0.62) {
    // Color soaking away or pouring in, rounder the smaller it gets.
    float square = pow(dot(q * q, q * q), 0.25);
    float reach = mix(length(q), square, inner.a / 0.62);
    c = mix(inner.rgb, outer.rgb, smoothstep(inner.a - 0.03 - px, inner.a + px, reach));
  }
  if (uMelt > 0.0) c = mix(c, melted(p), uMelt);

  if (outer.a > 0.5) {
    float lum = dot(c, vec3(0.21, 0.72, 0.07));
    float dot_ = 1.0 - smoothstep(0.045 - px, 0.045 + px, length(q));
    c = mix(c, lum > 0.2 ? vec3(0.0) : vec3(1.0), dot_ * 0.45 * (1.0 - uMelt) * smoothstep(0.1, 0.5, inner.a));
  }

  float line = max(px * 1.6, 0.022);
  float home = abs(roundedBox(p - uHome.xy, vec2(0.36), 0.14)) - line * 0.5;
  c = mix(c, vec3(0.62), (1.0 - smoothstep(0.0, px * 1.5, home)) * uHome.z * 0.5);
  float aim = abs(roundedBox(p - uAim.xy, vec2(0.485), 0.1) + line * 0.5) - line * 0.5;
  float light = smoothstep(0.35, 0.6, dot(c, vec3(0.21, 0.72, 0.07)));
  c = mix(c, vec3(1.0 - light), (1.0 - smoothstep(0.0, px * 1.5, aim)) * uAim.z * mix(0.55, 0.3, light));
  return mix(c, floorColor(p), smoothstep(-px, px, edge));
}

/** Distance to the gel, which flows together wherever two lenses meet. xy is the way out, z the distance. */
vec3 gel(vec2 p) {
  float sum = 0.0;
  vec2 way = vec2(0.0);
  for (int i = 0; i < ${MAX_LENSES}; i++) {
    float size = uTail[i].z;
    if (size <= 0.001) continue;
    vec2 a = p - uLens[i].xy;
    if (dot(a, a) > 9.0) continue;
    vec2 b = p - uLens[i].zw;
    vec2 c = p - uTail[i].xy;
    float angle = atan(a.y, a.x);
    float seed = float(i) * 1.7;
    float wave = sin(angle * 2.0 + uTime * 0.9 + seed) * 0.012 + sin(angle * 3.0 - uTime * 0.7 + seed) * 0.010;
    wave += uTail[i].w * sin(angle * 2.0 + uTime * 17.0) * 0.5;
    float la = length(a), lb = length(b), lc = length(c);
    float wa = exp(-GOO * (la - (0.43 + wave) * size));
    float wb = exp(-GOO * (lb - 0.31 * size));
    float wc = exp(-GOO * (lc - 0.17 * size));
    sum += wa + wb + wc;
    way += wa * a / max(la, 1e-4) + wb * b / max(lb, 1e-4) + wc * c / max(lc, 1e-4);
  }
  if (sum <= 0.0) return vec3(0.0, 1.0, 9.0);
  return vec3(way / sum, -log(sum) / GOO);
}

/** A drop of color on its way home: a small bead with its own light and shadow. */
vec3 drops(vec3 under, vec2 p, float px) {
  vec3 c = under;
  for (int i = 0; i < ${MAX_DROPS}; i++) {
    float r = uDrop[i].z;
    if (r <= 0.001) continue;
    float h = uDrop[i].w;
    vec2 shade = p - uDrop[i].xy - vec2(0.05, 0.09) - vec2(0.10, 0.20) * h;
    c *= 1.0 - 0.38 * (1.0 - smoothstep(r * 0.55, r + 0.12 + h * 0.25, length(shade)));
  }
  for (int i = 0; i < ${MAX_DROPS}; i++) {
    float r = uDrop[i].z;
    if (r <= 0.001) continue;
    vec2 q = p - uDrop[i].xy;
    float d = length(q);
    float slope = clamp(d / r, 0.0, 1.0);
    vec3 bead = uDropColor[i] * (1.0 - 0.16 * slope * slope) + 0.10 * smoothstep(0.5, 1.0, slope) * max(0.0, dot(q / max(d, 1e-4), vec2(-0.5, -0.86)));
    bead += 0.55 * (1.0 - smoothstep(0.0, 0.16 * r, length((q - vec2(-0.32, -0.42) * r) * vec2(0.8, 1.3))));
    c = mix(c, bead, 1.0 - smoothstep(r - px, r + px, d));
  }
  return c;
}

void main() {
  vec2 screen = vec2(gl_FragCoord.x, uScreen.y - gl_FragCoord.y);
  vec2 p = (screen - uScreen * 0.5) / uCell + uCenter;
  float px = 0.75 / uCell;
  vec3 c = board(p, px);

  float near = 9.0;
  for (int i = 0; i < ${MAX_LENSES}; i++) if (uTail[i].z > 0.001) near = min(near, min(distance(p, uLens[i].xy), distance(p, uTail[i].xy)));
  if (near < 1.5) {
    // The shadow falls down and to the right, with the soft bright spot that light makes through a lens.
    float under = gel(p - vec2(0.10, 0.19)).z;
    c *= 1.0 - 0.46 * (1.0 - smoothstep(-0.20, 0.26, under));
    c *= 1.0 + 0.42 * (1.0 - smoothstep(-0.36, -0.12, under));
  }
  c = drops(c, p, px);

  if (near < 1.3) {
    vec3 g = gel(p);
    float d = g.z;
    if (d < px * 2.0) {
      vec2 way = g.xy;
      float depth = clamp(-d / 0.42, 0.0, 1.0);
      float rim = 1.0 - depth;
      vec3 n = normalize(vec3(way * (0.25 * rim + 2.6 * pow(rim, 4.0)), 1.0));

      // Look through the gel. The rim bends the most, and bends blue a little more than red.
      vec2 bend = way * (0.09 * rim + 0.12 * pow(rim, 3.0));
      vec3 seen = vec3(board(p - bend * 0.93, px).r, board(p - bend, px).g, board(p - bend * 1.08, px).b);
      seen = seen * 1.04 + 0.018;

      // The absorbed color sits in the middle, flat and exact, so it can be compared with the tiles.
      for (int i = 0; i < ${MAX_LENSES}; i++) {
        if (uFill[i].a <= 0.001 || uTail[i].z <= 0.001) continue;
        vec2 mid = mix(uLens[i].xy, uLens[i].zw, 0.35);
        vec2 q = p - mid;
        float angle = atan(q.y, q.x);
        float r = 0.40 * sqrt(uFill[i].a) * uTail[i].z * (1.0 + 0.02 * sin(angle * 3.0 + uTime * 1.1) + 0.5 * uTail[i].w * sin(angle * 2.0 + uTime * 17.0 + 1.0));
        // Around it, the gel itself takes on a tint.
        seen = mix(seen, uFill[i].rgb, 0.6 * uFill[i].a * (1.0 - smoothstep(0.40, 0.62, length(q))));
        seen = mix(seen, uFill[i].rgb, 1.0 - smoothstep(r - 0.045, r + 0.02, length(q)));
      }

      vec3 light = normalize(vec3(-0.45, -0.78, 0.75));
      float glow = pow(rim, 2.2) * max(0.0, dot(way, vec2(0.5, 0.86)));
      vec3 gelColor = seen * (1.0 - 0.20 * pow(rim, 3.0)) + seen * glow * 0.55 + 0.05 * glow;
      gelColor += 0.17 * pow(rim, 3.0) * (0.35 + 0.65 * max(0.0, dot(way, vec2(-0.5, -0.86))));
      gelColor += 0.85 * pow(max(0.0, dot(n, normalize(light + vec3(0.0, 0.0, 1.0)))), 90.0) * smoothstep(0.25, 0.6, rim);
      c = mix(c, gelColor, 1.0 - smoothstep(-px, px, d));
    }
  }

  c = clamp(c, 0.0, 1.0);
  vec3 srgb = mix(12.92 * c, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
  color = vec4(srgb + (hash(gl_FragCoord.xy) - 0.5) / 255.0, 1.0);
}
`;
