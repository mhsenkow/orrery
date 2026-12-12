/** GLSL shader chunks for Wave 2 (#2 & #4):
 *  - Analytic sun-offset cloud shadows sampled from uField0.a
 *  - Beer-Lambert spectral ocean extinction from heightF & sedF
 *  - GPU geodesic surface impulse ripples + feathered brush preview decals
 *
 *  @provenance fitted */

export const OPTICS_UNIFORMS_GLSL = `
uniform mat4 uModel;
uniform vec4 uImpulsePos[6];
uniform vec4 uImpulseCol[6];
uniform vec4 uBrushDecal;
uniform vec4 uBrushCol;
`;

export const CLOUD_SHADOW_AND_BEER_LAMBERT_GLSL = `
  // Wave 2 #2: Beer-Lambert spectral ocean extinction (red attenuates fastest, blue deepest)
  if (waterMask > 0.01) {
    float zDepth = max(0.0, (0.50 - heightF) * 14.0);
    vec3 sigmaA = vec3(0.42, 0.13, 0.048) + vec3(0.24, 0.42, 0.78) * sedF * 0.65;
    vec3 beerT = exp(-zDepth * sigmaA);
    vec3 shallowScat = vec3(0.11, 0.42, 0.48) * beerT * (0.28 + 0.72 * nl);
    float shelfW = waterMask * (1.0 - iceF) * smoothstep(0.06, 0.50, heightF);
    col = mix(col, col * (0.68 + 0.32 * beerT) + shallowScat * 0.46, shelfW * 0.65);
  }
  // Wave 2 #2: Analytic sun-offset cloud shadow projection in field-atlas space
  {
    float cloudAlt = 0.0085;
    vec3 sunObj = normalize(transpose(mat3(uModel)) * uSun);
    vec3 tSun = sunObj - vObj * dot(sunObj, vObj);
    vec2 tileOrigin = floor(vFUV * vec2(3.0, 2.0)) / vec2(3.0, 2.0);
    vec2 tileMax = tileOrigin + vec2(1.0 / 3.0, 0.5) - vec2(1.0 / max(uAtlasSize.x, 64.0), 1.0 / max(uAtlasSize.y, 64.0));
    vec2 tileMin = tileOrigin + vec2(1.0 / max(uAtlasSize.x, 64.0), 1.0 / max(uAtlasSize.y, 64.0));
    vec2 sunOff = vec2(tSun.x - tSun.z * 0.5, -tSun.y) * (cloudAlt / max(nl, 0.28));
    vec2 shadUV = clamp(vFUV + sunOff, tileMin, tileMax);
    float shadCloud = texture(uField0, shadUV).a * (1.0 - uCloudFree);
    float directMask = smoothstep(0.04, 0.35, nl);
    float shadowAmt = clamp(shadCloud * 0.52 * directMask, 0.0, 0.58);
    // Keep cool ambient sky fill inside cloud shadows rather than muddy grey
    col = mix(col, col * vec3(0.54, 0.60, 0.72), shadowAmt * (landMask * 0.95 + waterMask * 0.55));
  }
`;

export const BRUSH_IMPULSE_DECAL_GLSL = `
  // Wave 2 #4: GPU surface impulse shockwaves (up to 6 active geodesic ripples)
  {
    vec3 pUnit = normalize(vObj);
    for (int i = 0; i < 6; i++) {
      float age = uImpulsePos[i].w;
      float rad = uImpulseCol[i].w;
      if (age > 0.0 && age < 1.0 && rad > 0.001) {
        float ang = acos(clamp(dot(pUnit, normalize(uImpulsePos[i].xyz)), -1.0, 1.0));
        float waveR = rad * (0.25 + 1.85 * age);
        float ringW = max(0.008, rad * 0.16);
        float ring = exp(-pow((ang - waveR) / ringW, 2.0));
        float core = exp(-pow(ang / max(0.01, rad * 0.55), 2.0)) * (1.0 - age);
        float fade = (1.0 - age) * (1.0 - age);
        col += uImpulseCol[i].rgb * (ring * 0.75 + core * 0.32) * fade;
      }
    }
    // Live feathered geodesic brush preview decal (zero geometry rebuild)
    if (uBrushCol.a > 0.05 && uBrushDecal.w > 0.005) {
      float bAng = acos(clamp(dot(pUnit, normalize(uBrushDecal.xyz)), -1.0, 1.0));
      float bRad = uBrushDecal.w;
      float edgeW = max(0.004, bRad * 0.09);
      float rimMask = exp(-pow((bAng - bRad) / edgeW, 2.0));
      float fillMask = smoothstep(bRad, bRad * 0.72, bAng) * 0.12;
      col = mix(col, uBrushCol.rgb, clamp(rimMask * 0.65 + fillMask, 0.0, 0.72) * uBrushCol.a);
    }
  }
`;
