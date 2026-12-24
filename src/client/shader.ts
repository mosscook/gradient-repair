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
uniform sampler2D uTarget; // rgb: the color that belongs here. a: how far the tile has melted into the finished gradient
uniform float uZone;       // tiles across one zone
uniform vec4 uMine;        // middle of the zone the carried tile belongs to, half its size, and how visible its outline is
uniform vec3 uAim;         // cell under this player's lens, and how visible its outline is
uniform vec3 uHome;        // this player's empty spot, the same way
uniform vec4 uLens[${MAX_LENSES}];   // head xy, follower xy
uniform vec4 uShape[${MAX_LENSES}];  // stretch (as a direction at twice its angle), radius, and how square it is
uniform vec4 uMood[${MAX_LENSES}];   // turn, how uneven the outline is, how visible the rim is
uniform vec4 uFill[${MAX_LENSES}];   // carried color, and the radius it fills
uniform vec4 uDrop[${MAX_DROPS}];    // xy, radius, height
uniform vec3 uDropColor[${MAX_DROPS}];
out vec4 color;

const float GOO = 20.0;

float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }

vec3 target(vec2 cell) { return texelFetch(uTarget, ivec2(clamp(cell, vec2(0.0), uSize - 1.0)), 0).rgb; }

/** The finished board as one unbroken gradient. */
vec3 melted(vec2 p) {
  vec2 c = floor(p);
  vec2 f = p - c;
  return mix(mix(target(c), target(c + vec2(1, 0)), f.x), mix(target(c + vec2(0, 1)), target(c + vec2(1, 1)), f.x), f.y);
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
  float melt = texelFetch(uTarget, ivec2(cell), 0).a;
  if (melt > 0.0) c = mix(c, melted(p), melt);

  if (outer.a > 0.5) {
    float lum = dot(c, vec3(0.21, 0.72, 0.07));
    float dot_ = 1.0 - smoothstep(0.045 - px, 0.045 + px, length(q));
    c = mix(c, lum > 0.2 ? vec3(0.0) : vec3(1.0), dot_ * 0.45 * (1.0 - melt) * smoothstep(0.1, 0.5, inner.a));
  }

  // A hairline where two zones meet. It goes away with the tiles.
  vec2 seam = abs(fract((p + 0.5) / uZone + 0.5) - 0.5) * uZone;
  c = mix(c, vec3(0.0), 0.42 * (1.0 - melt) * (1.0 - smoothstep(px * 0.5, px * 2.2, min(seam.x, seam.y))));

  float line = max(px * 1.6, 0.022);
  float mine = abs(roundedBox(p - uMine.xy, vec2(uMine.z), 0.12)) - max(px * 1.3, 0.02);
  c = mix(c, vec3(1.0), (1.0 - smoothstep(0.0, px * 1.5, mine)) * uMine.w * 0.75);
  float home = abs(roundedBox(p - uHome.xy, vec2(0.36), 0.14)) - line * 0.5;
  c = mix(c, vec3(0.62), (1.0 - smoothstep(0.0, px * 1.5, home)) * uHome.z * 0.5);
  float aim = abs(roundedBox(p - uAim.xy, vec2(0.485), 0.1) + line * 0.5) - line * 0.5;
  float light = smoothstep(0.35, 0.6, dot(c, vec3(0.21, 0.72, 0.07)));
  c = mix(c, vec3(1.0 - light), (1.0 - smoothstep(0.0, px * 1.5, aim)) * uAim.z * mix(0.55, 0.3, light));
  return mix(c, floorColor(p), smoothstep(-px, px, edge));
}

/** How far a point is from the middle of a lens, measured in the lens's own stretched and squared shape. */
float reach(int i, vec2 a) {
  vec2 q = uShape[i].xy;
  float m = length(q);
  // Longer one way and thinner the other, so the amount of gel stays the same.
  if (m > 1e-4) a = cosh(m) * a - sinh(m) / m * vec2(q.x * a.x + q.y * a.y, q.y * a.x - q.x * a.y);
  vec2 s = a * a * a;
  return mix(length(a), pow(dot(s, s), 1.0 / 6.0), uShape[i].w);
}

/** Distance to the gel, which flows together wherever two lenses meet. xy is the way out, z the distance. */
vec3 gel(vec2 p) {
  float sum = 0.0;
  vec2 way = vec2(0.0);
  for (int i = 0; i < ${MAX_LENSES}; i++) {
    float size = uShape[i].z;
    if (size <= 0.001) continue;
    vec2 a = p - uLens[i].xy;
    if (dot(a, a) > 9.0 * max(1.0, size)) continue;
    vec2 b = p - uLens[i].zw;
    float angle = atan(a.y, a.x) - uMood[i].x;
    float uneven = uMood[i].y * (0.10 * cos(2.0 * angle) + 0.055 * cos(3.0 * angle + uMood[i].x * 1.6));
    float wa = exp(-GOO * (reach(i, a) - size * (1.0 + uneven)));
    float wb = exp(-GOO * (length(b) - size * 0.62));
    sum += wa + wb;
    way += wa * a / max(length(a), 1e-4) + wb * b / max(length(b), 1e-4);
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

  // The nearest lens decides how visible the rim is, and how thick.
  float near = 9.0;
  float seen = 0.0;
  float size = 0.25;
  for (int i = 0; i < ${MAX_LENSES}; i++) {
    if (uShape[i].z <= 0.001) continue;
    float d = min(distance(p, uLens[i].xy), distance(p, uLens[i].zw)) - uShape[i].z;
    if (d < near) { near = d; seen = uMood[i].z; size = uShape[i].z; }
  }
  if (near < 0.8 * max(1.0, size)) {
    float lift = clamp(size * 3.0, 0.5, 2.0);
    float under = gel(p - vec2(0.045, 0.085) * lift).z;
    c *= 1.0 - 0.42 * seen * (1.0 - smoothstep(-0.10 * lift, 0.12 * lift, under));
  }
  c = drops(c, p, px);

  if (near < 0.7 * max(1.0, size)) {
    vec3 g = gel(p);
    float d = g.z;
    if (d < px * 2.0) {
      vec2 way = g.xy;
      // Only the rim does anything to the light. The middle is as clear as air, so colors can be judged through it.
      float rim = 1.0 - clamp(-d / clamp(size * 0.5, 0.11, 0.4), 0.0, 1.0);
      vec2 bend = way * size * (0.30 * rim * rim);
      vec3 look = vec3(board(p - bend * 0.9, px).r, board(p - bend, px).g, board(p - bend * 1.1, px).b);

      for (int i = 0; i < ${MAX_LENSES}; i++) {
        if (uFill[i].a <= 0.001 || uShape[i].z <= 0.001) continue;
        float within = reach(i, p - uLens[i].xy);
        look = mix(look, uFill[i].rgb, 1.0 - smoothstep(uFill[i].a - px, uFill[i].a + px + 0.012, within));
      }

      float fresnel = pow(rim, 2.6);
      float lit = 0.62 + 0.38 * dot(way, normalize(vec2(-0.5, -0.86)));
      look = mix(look, vec3(1.0), 0.80 * seen * fresnel * lit);
      float glint = smoothstep(0.90, 0.99, dot(way, normalize(vec2(-0.55, -0.84)))) * smoothstep(0.35, 0.6, rim) * (1.0 - smoothstep(0.75, 0.95, rim));
      look = mix(look, vec3(1.0), 0.8 * seen * glint);
      c = mix(c, look, 1.0 - smoothstep(-px, px, d));
    }
  }

  c = clamp(c, 0.0, 1.0);
  vec3 srgb = mix(12.92 * c, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
  color = vec4(srgb + (hash(gl_FragCoord.xy) - 0.5) / 255.0, 1.0);
}
`;
