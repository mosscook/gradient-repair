import { Color, type IUniform, Matrix4, ShaderMaterial, type Texture, Vector2, Vector3, Vector4 } from "three";
import type { Polyhedron } from "./polyhedra";

/** What the crystals see through themselves: the tile colors, one pixel per cell. Shared by every crystal. */
export interface BoardLook {
  uBoard: IUniform<Texture | null>;
  uBoardSize: IUniform<Vector2>;
  uTray: IUniform<Color>;
  uFloor: IUniform<Color>;
  uTime: IUniform<number>;
}

const MAX_FACES = 30;

const vertexShader = /* glsl */ `
  attribute float edge;
  varying vec3 vLocal;
  varying vec3 vNormal;
  varying float vEdge;
  void main() {
    vLocal = position;
    vNormal = normal;
    vEdge = edge;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

/**
 * Light is really traced through the crystal: in through the face you see, off
 * the inner faces when it hits them at a shallow angle, and out onto the board.
 * Red, green and blue bend by different amounts, which gives the rainbow fringes.
 */
const fragmentShader = /* glsl */ `
  uniform vec4 uFaces[${MAX_FACES}];
  uniform int uFaceCount;
  uniform mat4 uToLocal;
  uniform mat4 uToWorld;
  uniform vec3 uTint;
  uniform float uTime;
  uniform float uSeed;
  uniform float uFade;
  uniform vec3 uLiquid;
  // Slope of the liquid's surface, and its height.
  uniform vec3 uFill;
  uniform sampler2D uBoard;
  uniform vec2 uBoardSize;
  uniform vec3 uTray;
  uniform vec3 uFloor;
  varying vec3 vLocal;
  varying vec3 vNormal;
  varying float vEdge;

  // A bright studio: soft sky, a big window, a strip light and a darker back wall for contrast.
  vec3 studio(vec3 d) {
    vec3 c = mix(vec3(0.50, 0.54, 0.62), vec3(0.93, 0.96, 1.0), smoothstep(-0.1, 0.9, d.y));
    c *= mix(0.45, 1.0, smoothstep(-0.9, 0.3, d.z + d.y * 0.5));
    c += vec3(2.6, 2.5, 2.3) * smoothstep(0.86, 0.93, dot(d, normalize(vec3(-0.55, 0.75, 0.35))));
    c += vec3(1.1, 1.3, 1.6) * smoothstep(0.05, 0.0, abs(d.x - 0.62)) * smoothstep(0.1, 0.4, d.y);
    return c;
  }

  vec3 board(vec3 p, vec3 d) {
    if (d.y > -0.02) return studio(d);
    vec2 cell = (p + d * (-p.y / d.y)).xz + uBoardSize * 0.5;
    if (cell.x < 0.0 || cell.y < 0.0 || cell.x >= uBoardSize.x || cell.y >= uBoardSize.y) {
      vec2 out2 = max(-cell, cell - uBoardSize);
      return max(out2.x, out2.y) < 0.5 ? uTray : uFloor;
    }
    vec2 f = abs(fract(cell) - 0.5);
    vec3 tile = texture2D(uBoard, cell / uBoardSize).rgb;
    return mix(tile, uTray, smoothstep(0.455, 0.475, max(f.x, f.y)));
  }

  float exitDistance(vec3 o, vec3 d, out vec3 n) {
    float best = 1e5;
    n = vec3(0.0, 1.0, 0.0);
    for (int i = 0; i < ${MAX_FACES}; i++) {
      if (i >= uFaceCount) break;
      float toward = dot(uFaces[i].xyz, d);
      if (toward > 1e-4) {
        float t = (uFaces[i].w - dot(uFaces[i].xyz, o)) / toward;
        if (t < best) { best = t; n = uFaces[i].xyz; }
      }
    }
    return max(best, 0.0);
  }

  vec3 trace(vec3 o, vec3 d, float ior, out float path) {
    path = 0.0;
    for (int bounce = 0; bounce < 4; bounce++) {
      vec3 n;
      float t = exitDistance(o, d, n);
      o += d * t;
      path += t;
      vec3 leaving = refract(d, -n, ior);
      if (dot(leaving, leaving) > 0.0) { d = leaving; break; }
      d = reflect(d, -n);
    }
    return board((uToWorld * vec4(o, 1.0)).xyz, normalize(mat3(uToWorld) * d));
  }

  void main() {
    vec3 eye = (uToLocal * vec4(cameraPosition, 1.0)).xyz;
    vec3 d = normalize(vLocal - eye);
    vec3 flatN = normalize(vNormal);
    float bevel = 1.0 - smoothstep(0.0, 0.035, vEdge);
    vec3 n = normalize(mix(flatN, normalize(vLocal), bevel * 0.7));
    float facing = clamp(dot(-d, n), 0.0, 1.0);
    float mirror = 0.05 + 0.95 * pow(1.0 - facing, 4.0);

    float pr, pg, pb;
    vec3 seen = vec3(
      trace(vLocal, refract(d, n, 1.0 / 1.36), 1.36, pr).r,
      trace(vLocal, refract(d, n, 1.0 / 1.45), 1.45, pg).g,
      trace(vLocal, refract(d, n, 1.0 / 1.55), 1.55, pb).b);
    seen *= exp(-(1.0 - uTint) * pg * 1.1);
    seen = seen * 0.92 + 0.07;

    // The liquid keeps the tile's exact color, so it can be compared with the board.
    float depth = uFill.z + dot(uFill.xy, vLocal.xz) - vLocal.y;
    float wet = smoothstep(-0.004, 0.004, depth);
    seen = mix(seen, uLiquid * (1.0 + 0.35 * (1.0 - smoothstep(0.0, 0.02, abs(depth)))), wet);
    mirror *= 1.0 - 0.6 * wet;

    vec3 col = mix(seen, studio(normalize(mat3(uToWorld) * reflect(d, n))), mirror);

    // Thin film, like a soap bubble. Each face starts from a different color.
    float face = dot(flatN, vec3(0.9, 0.55, 1.3));
    vec3 film = 0.5 + 0.5 * cos(6.28318 * (vec3(0.0, 0.33, 0.67) + facing * 1.15 + face * 0.55 + uSeed + uTime * 0.05));
    col += (film - 0.32) * (0.16 + 0.5 * pow(1.0 - facing, 1.5)) * (1.0 - 0.85 * wet);

    col += vec3(0.5) * (1.0 - smoothstep(0.003, 0.011, vEdge)) * (1.0 - 0.5 * wet);
    col = mix(col, vec3(dot(col, vec3(0.3, 0.6, 0.1))) * 0.35 + 0.55, uFade);
    gl_FragColor = vec4(max(col, 0.0), 1.0);
    #include <colorspace_fragment>
  }
`;

export function crystalMaterial(poly: Polyhedron, tint: Color, seed: number, look: BoardLook) {
  const planes = Array.from({ length: MAX_FACES }, (_, i) => {
    const f = poly.faces[i];
    return f ? new Vector4(f.normal.x, f.normal.y, f.normal.z, f.distance) : new Vector4();
  });
  const material = new ShaderMaterial({
    vertexShader,
    fragmentShader,
    uniforms: {
      ...look,
      uFaces: { value: planes },
      uFaceCount: { value: poly.faces.length },
      uToLocal: { value: new Matrix4() },
      uToWorld: { value: new Matrix4() },
      uTint: { value: tint },
      uSeed: { value: seed },
      uFade: { value: 0 },
      uLiquid: { value: new Color() },
      uFill: { value: new Vector3(0, 0, -9) },
    },
  });
  material.onBeforeRender = (_r, _s, _c, _g, object) => {
    material.uniforms.uToWorld!.value.copy(object.matrixWorld);
    material.uniforms.uToLocal!.value.copy(object.matrixWorld).invert();
    material.uniformsNeedUpdate = true;
  };
  return material;
}
