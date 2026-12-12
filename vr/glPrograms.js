/** WebGL2 shader programs for ORRERY planetary rendering.
 *  Extracted from vr/render.js (#18). */

import { showErr } from './math.js';
import {
  OPTICS_UNIFORMS_GLSL,
  CLOUD_SHADOW_AND_BEER_LAMBERT_GLSL,
  BRUSH_IMPULSE_DECAL_GLSL,
} from './glOptics.js';

const V_HEAD = '#version 300 es\nprecision highp float;\n';
const F_HEAD = '#version 300 es\nprecision highp float;\nprecision highp int;\n';

export function compilePrograms(gl) {
  function sh(type, src) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
      const m = gl.getShaderInfoLog(s);
      showErr('Shader: ' + m);
      throw new Error(m);
    }
    return s;
  }
  function prog(vs, fs) {
    const p = gl.createProgram();
    gl.attachShader(p, sh(gl.VERTEX_SHADER, vs));
    gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
      const m = gl.getProgramInfoLog(p);
      showErr('Link: ' + m);
      throw new Error(m);
    }
    p.u = {};
    const nu = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < nu; i++) {
      const info = gl.getActiveUniform(p, i);
      p.u[info.name] = gl.getUniformLocation(p, info.name);
    }
    p.a = {};
    const na = gl.getProgramParameter(p, gl.ACTIVE_ATTRIBUTES);
    for (let i = 0; i < na; i++) {
      const info = gl.getActiveAttrib(p, i);
      p.a[info.name] = gl.getAttribLocation(p, info.name);
    }
    return p;
  }

  let planetProg, atmoProg, cloudProg, entProg, meshProg, starProg, flatProg, healthProg, bodyProg;
  planetProg = prog(V_HEAD + `
in vec3 aPos; in vec3 aNrm; in vec4 aDat; in vec2 aFieldUV;
uniform mat4 uMVP, uModel; uniform mat3 uNrmMat;
out vec3 vN; out vec4 vD; out vec3 vW; out vec2 vFUV; out vec3 vObj;
void main(){
  vN = normalize(uNrmMat*aNrm);
  vD = aDat; vW = (uModel*vec4(aPos,1.0)).xyz; vFUV = aFieldUV;
  vObj = normalize(aPos);
  gl_Position = uMVP*vec4(aPos,1.0);
}`, F_HEAD + `
in vec3 vN; in vec4 vD; in vec3 vW; in vec2 vFUV; in vec3 vObj;
uniform vec3 uSun, uCam, uAtmo; uniform float uDetail, uAtmoK, uNight, uDaisy, uOpacity, uXRay, uEarth;
uniform float uOzone, uAerosol, uMag, uTime, uHaze, uExposure, uMoon;
uniform float uStorm, uCloudShadow, uMagTilt; uniform float uGrain;
uniform float uCalm;
uniform float uLook, uCloudFree;
uniform sampler2D uField0; uniform sampler2D uField1; uniform sampler2D uField2;
uniform vec2 uAtlasSize;
uniform sampler2D uScatter; uniform sampler2D uScatterMs;
` + OPTICS_UNIFORMS_GLSL + `
out vec4 o;
vec3 climate(float t){
  vec3 a=vec3(0.12,0.18,0.48), b=vec3(0.18,0.48,0.68), c=vec3(0.26,0.58,0.36);
  vec3 d=vec3(0.78,0.68,0.30), e=vec3(0.72,0.32,0.20);
  if(t<0.25) return mix(a,b,t/0.25);
  if(t<0.50) return mix(b,c,(t-0.25)/0.25);
  if(t<0.75) return mix(c,d,(t-0.50)/0.25);
  return mix(d,e,clamp((t-0.75)/0.25,0.0,1.0));
}
vec3 tonemap(vec3 x){
  const float a=2.51,b=0.03,c=2.43,d=0.59,e=0.14;
  return clamp((x*(a*x+b))/(x*(c*x+d)+e),0.0,1.0);
}
/* --- sub-cell surface detail -------------------------------------------
   A sim cell is ~250 km across. Between orbital distance and standing on a
   coast there are four decades of scale with nothing in them, so the surface
   reads as a smooth gradient rather than ground. These give it texture that
   is stable under rotation (object space) and fades out before it aliases. */
float h31(vec3 p){ return fract(sin(dot(p, vec3(127.1,311.7,74.7)))*43758.5453123); }
float vnoise(vec3 p){
  vec3 i=floor(p), f=fract(p);
  f=f*f*(3.0-2.0*f);
  float n00=mix(h31(i+vec3(0,0,0)),h31(i+vec3(1,0,0)),f.x);
  float n10=mix(h31(i+vec3(0,1,0)),h31(i+vec3(1,1,0)),f.x);
  float n01=mix(h31(i+vec3(0,0,1)),h31(i+vec3(1,0,1)),f.x);
  float n11=mix(h31(i+vec3(0,1,1)),h31(i+vec3(1,1,1)),f.x);
  return mix(mix(n00,n10,f.y), mix(n01,n11,f.y), f.z);
}
float fbm3(vec3 p){
  float s=0.0, a=0.5, w=0.0;
  for(int i=0;i<3;i++){ s+=a*vnoise(p); w+=a; p=p*2.07+vec3(11.3,7.7,3.1); a*=0.42; }
  return s/w;
}
/* Directional relief without a normal map. Screen-space derivatives of a value
   noise are the obvious way to bump a normal and they are the wrong way here:
   the step is a pixel, the height is unitless, and the resulting perturbation
   scales with zoom — which turns ground texture into per-pixel speckle. Sample
   the same field once more, one half-period along the sun's tangential
   direction, and use the finite difference as a slope. One extra fbm call,
   stable at every distance, and it swings correctly as the terminator moves. */
float sunRelief(vec3 obj, vec3 N, vec3 L, float freq, float h0){
  vec3 t = L - N * dot(L, N);
  float tl = length(t);
  if (tl < 1e-4) return 0.0;
  t /= tl;
  float eps = 0.5 / freq;
  float h1 = fbm3(normalize(obj + t * eps) * freq);
  return clamp((h1 - h0) * 3.0, -1.0, 1.0) * tl;
}
void main(){
  vec3 N=normalize(vN); vec3 V=normalize(uCam-vW);
  float facing = max(dot(N, V), 0.0);
  if(uXRay > 0.01 && facing > (1.0 - uXRay)) discard;
  // Field textures — life/ice/moist/(sed+cloud packed) + npp/guild/height/wind
  vec4 F0 = texture(uField0, vFUV);
  vec4 F1 = texture(uField1, vFUV);
  vec4 F2 = texture(uField2, vFUV);
  float lifeF = F0.r;
  float iceF = F0.g;
  float moistF = F0.b;
  /* Cloud and sediment used to share one byte, four bits each, in a texture
     sampled LINEAR — so hardware interpolation across a cloud step carried into
     the sediment nibble and painted a tan contour line on the open ocean at
     every 1/16 of cloud cover. They are separate channels now, at full depth. */
  float cloudF = F0.a;
  float sedF = F2.r;
  float interF = F2.g;
  float precipF = F2.b;
  float flowF = F2.a;
  float nppF = F1.r;
  /* Guild is a category. Snap to the texel so LINEAR never invents a metabolism. */
  vec2 guildUV = (floor(vFUV * uAtlasSize) + 0.5) / uAtlasSize;
  float guildF = texture(uField1, guildUV).g;
  float heightF = F1.b; // 0 deep ocean → 1 high land
  float windF = F1.a;
  /* Detail level of service: one object-space unit is one planet radius, so
     px below is how much of the planet a screen pixel covers. Detail is faded out
     before its period drops under ~2 px, which is what stops the noise from
     boiling when the globe is held at arm's length. */
  const float MID_F = 26.0, FINE_F = 130.0;
  float px = max(length(fwidth(vObj)), 1e-6);
  /* Fade a layer out well before one of its periods drops to a pixel — a noise
     octave near the Nyquist limit is speckle, not ground. Orbit stays clean:
     mid/fine die earlier so hold-distance does not shimmer. */
  float midFade  = uGrain * (1.0 - smoothstep(0.045, 0.16, px * MID_F));
  float fineFade = uGrain * (1.0 - smoothstep(0.04, 0.14, px * FINE_F));
  float detFine = 0.5, detMid = 0.5;
  if (midFade > 0.004) detMid = fbm3(vObj * MID_F);
  if (fineFade > 0.004) detFine = fbm3(vObj * FINE_F + vec3(19.0, 4.0, 31.0));
  float grain = (detMid - 0.5) * midFade * 0.8 + (detFine - 0.5) * fineFade * 0.45;
  /* Fractal coast: a cell is ~250 km, so the shoreline is a step unless we
     nick the heightfield with object-space noise at the waterline only. */
  float hCoast = heightF + (detMid - 0.5) * 0.055 * midFade
    + (detFine - 0.5) * 0.018 * fineFade;
  float hw = max(fwidth(hCoast) * 1.25, 0.006);
  float waterMask = 1.0 - smoothstep(0.5 - hw, 0.5 + hw, hCoast);
  float landMask = 1.0 - waterMask;
  // Intertidal coast band — real field + soft shoreline
  float interBand = smoothstep(0.35, 0.55, hCoast) * smoothstep(0.62, 0.48, hCoast);
  interBand = max(interBand * (0.35 + moistF), interF * landMask * 1.2);
  /* Ground is rough, canopy is soft-lumpy, ice is ridged, open water is not
     bumped at all — the wave normal is the specular lobe's job, not this. */
  float reliefAmt = (landMask * 0.30 + iceF * 0.18) * midFade;
  float slopeLit = reliefAmt > 0.004
    ? sunRelief(vObj, N, normalize(uSun), MID_F, detMid) * reliefAmt : 0.0;
  vec3 biome=vD.rgb;
  float greenDom = biome.g - max(biome.r, biome.b);
  float vegFallback = smoothstep(0.08, 0.35, greenDom) * smoothstep(0.35, 0.7, biome.g);
  float lifeGreen = mix(vegFallback, lifeF, smoothstep(0.02, 0.12, lifeF))
    * landMask * (1.0 - uDaisy) * (1.0 - iceF * 0.85);
  // Phenology / green wave from NPP pulse
  lifeGreen *= 0.75 + 0.35 * nppF;
  float lum = (biome.r+biome.g+biome.b)/3.0;
  float daisyBW = max(smoothstep(0.72, 0.9, lum), smoothstep(0.32, 0.12, lum));
  float lifeShow = max(lifeGreen, daisyBW * uDaisy + daisyBW * (1.0 - uDaisy) * 0.5);
  float show = max(uDetail, max(lifeShow, uDaisy * 0.92));
  show = max(show, uEarth * 0.82);
  show *= 1.0 - uLook * 0.62;
  vec3 base=mix(climate(vD.a), biome, show);
  grain *= 1.0 - uLook;
  /* Mottle the albedo, not just the shading: bare ground gets the most, canopy
     gets a hue break rather than a value break, water gets almost none. */
  float bare = landMask * (1.0 - lifeGreen * 0.8) * (1.0 - iceF);
  base *= 1.0 + grain * (0.10 * bare + 0.05 * landMask * lifeGreen + 0.02 * iceF);
  base *= mix(vec3(1.0), vec3(1.030, 0.995, 0.955), clamp(grain * 2.2, 0.0, 1.0) * bare);
  base *= mix(vec3(1.0), vec3(0.970, 1.015, 0.980), clamp(-grain * 2.2, 0.0, 1.0) * landMask);
  // Guild pigment bias — retinal / cyanobacteria / sulfur diverge
  vec3 guildTint = mix(vec3(0.2, 0.55, 0.25), vec3(0.45, 0.15, 0.55), smoothstep(0.2, 0.8, guildF));
  guildTint = mix(guildTint, vec3(0.55, 0.45, 0.12), smoothstep(0.55, 0.95, guildF));
  base = mix(base, guildTint, lifeGreen * landMask * mix(0.28, 0.06, uEarth) * (1.0 - uDaisy));
  float nl=max(dot(N,uSun),0.0);
  float wrap=max(dot(N,uSun)*0.5+0.5,0.0);
  float ambient = 0.14 + 0.10*wrap*wrap;
  float key = pow(nl, 1.15) * 1.05;
  float fill = pow(wrap, 2.0) * 0.22;
  // Slopes facing the sun brighten, slopes facing away fall into their own
  // shadow — strongest at low sun, exactly like real relief.
  key *= 1.0 + slopeLit * 0.30 * (1.0 - nl * 0.55);
  ambient *= 1.0 - max(0.0, -slopeLit) * 0.10;
  // PBR-ish roughness by surface type (land / ice / desert, not water-only)
  float bareLand = landMask * (1.0 - lifeGreen) * (1.0 - iceF);
  float desertish = bareLand * smoothstep(0.55, 0.82, (biome.r + biome.g) * 0.5 - biome.b);
  float rough = mix(0.85, 0.08, waterMask * (1.0 - iceF));
  rough = mix(rough, 0.55, landMask * lifeGreen); // canopy softer
  rough = mix(rough, 0.72, bareLand * 0.85); // soil / rock
  rough = mix(rough, 0.48, desertish); // arid specular kiss
  rough = mix(rough, 0.22, iceF * landMask); // glacier facets
  rough = mix(rough, 0.95, iceF * waterMask * 0.7); // snow pack diffuse
  rough = mix(rough, 1.0, uLook); // diagram: kill specular
  // Day-side snow line: ice edge brightens so cryosphere reads from orbit without Lab.
  float snowLine = iceF * landMask * smoothstep(0.08, 0.45, iceF) * (0.35 + 0.65 * nl);
  base = mix(base, vec3(0.92, 0.95, 0.99), snowLine * 0.55);
  // Ice shelf: colder Fresnel edge + darker water contrast at the pack margin
  float shelfEdge = iceF * waterMask * smoothstep(0.15, 0.55, iceF) * (1.0 - uLook);
  base = mix(base, vec3(0.06, 0.14, 0.22), shelfEdge * 0.22 * (1.0 - nl));
  float waterish = waterMask * (1.0 - iceF * 0.9) * (1.0 - lifeGreen * 0.5);
  float gloss = mix(8.0, 96.0, 1.0 - rough) * mix(1.0, 0.35, clamp(windF * 1.4, 0.0, 1.0));
  gloss = max(6.0, gloss);
  vec3 H = normalize(uSun + V);
  /* Sun glint as a GGX lobe whose roughness is the mean square wave slope.
     A Blinn-Phong lobe wide enough to survive a calm sea blew out to a white
     blob at every sun angle; this is narrow when the water is glassy and opens
     into a real glitter path as the wind picks up. */
  float wr = clamp(0.055 + windF * 0.34, 0.035, 0.55);
  float aa = wr * wr;
  float ndh = max(dot(N, H), 0.0);
  float dGGX = (aa * aa) / max(3.14159 * pow(ndh * ndh * (aa * aa - 1.0) + 1.0, 2.0), 1e-5);
  float ndv = max(dot(N, V), 1e-3);
  float ndl = max(dot(N, uSun), 0.0);
  float kg = aa * 0.5;
  float vis = (ndv / (ndv * (1.0 - kg) + kg)) * (ndl / (ndl * (1.0 - kg) + kg));
  float fres = 0.02 + 0.98 * pow(1.0 - max(dot(H, V), 0.0), 5.0);
  float glint = clamp(dGGX * vis * fres / (4.0 * ndv * max(ndl, 1e-3)) * ndl, 0.0, 4.5);
  glint *= 1.0 - uLook; // diagram: no glitter
  /* Broad sheen off wind-roughened water — the part you see away from the
     glitter path itself, kept an order of magnitude below the lobe. */
  float sheen = pow(max(dot(N, H), 0.0), max(6.0, gloss * 0.2)) * (0.06 + windF * 0.16);
  sheen *= 1.0 - uLook;
  /* Land / ice Fresnel kiss + wet-ground specular after rain (no new textures). */
  float landFres = pow(1.0 - ndv, 4.0) * bareLand * (0.04 + desertish * 0.06) * (1.0 - uLook);
  float iceFres = pow(1.0 - ndv, 3.2) * iceF * landMask * 0.12 * (1.0 - uLook);
  float wetSpec = pow(max(dot(N, H), 0.0), 28.0) * precipF * landMask * (1.0 - iceF)
    * (0.08 + moistF * 0.12) * (1.0 - uLook) * ndl;
  vec3 col = base * (ambient + key + fill);
  col += vec3(0.98, 0.98, 1.0) * (glint * 0.85 + sheen) * waterish;
  col += uAtmo * landFres * (0.35 + 0.45 * ndl);
  col += vec3(0.78, 0.88, 1.0) * iceFres * (0.4 + 0.5 * ndl);
  col += vec3(0.55, 0.62, 0.72) * wetSpec;
  /* Fresnel sky reflection: water gets brighter and bluer at grazing angles,
     which is most of why a real ocean is not a flat tinted disc. */
  float wFres = 0.02 + 0.98 * pow(1.0 - ndv, 5.0);
  col = mix(col, col * 0.72 + uAtmo * (0.30 + 0.45 * ndl), waterish * wFres * 0.75 * (1.0 - uLook * 0.85));
  col += vec3(0.02,0.04,0.08)*(1.0-nl);
  // Sea-ice mosaic — floes + dark leads. Object space: the pack does not swim
  // across the ocean when the planet spins.
  float floe = fbm3(vObj * 90.0 + vec3(5.0, 2.0, 8.0));
  float lead = smoothstep(0.545, 0.60, floe) * iceF * waterMask;
  float ridge = smoothstep(0.60, 0.78, floe) * iceF;
  col = mix(col, vec3(0.82, 0.88, 0.95), iceF * (1.0 - lead * 0.85));
  col = mix(col, vec3(0.08, 0.18, 0.28), lead * 0.7);
  col += vec3(0.10, 0.11, 0.13) * ridge * (0.3 + 0.7 * nl); // pressure ridges catch the light
  // Intertidal ochre / wet sand
  col = mix(col, vec3(0.58, 0.44, 0.28), interBand * 0.55);
  // Whitecaps from wind field
  col = mix(col, vec3(0.92, 0.94, 0.98), waterish * pow(clamp(windF, 0.0, 1.0), 3.0) * 0.45);
  cloudF = clamp(cloudF + (fbm3(vObj * 34.0 + vec3(2.0, 9.0, 4.0)) - 0.5) * 0.14 * midFade, 0.0, 1.0);
  cloudF *= 1.0 - uCloudFree;
` + CLOUD_SHADOW_AND_BEER_LAMBERT_GLSL + `
  col *= 1.0 - (1.0 - heightF) * landMask * pow(1.0 - nl, 1.4) * 0.14;
  /* Suspended sediment is visible in shallow water and nowhere else — you do
     not see the abyssal plain from orbit. Gate the plume on depth so a shelf
     turbidity field stops painting contours across four kilometres of water. */
  float shallow = smoothstep(0.30, 0.48, heightF);
  col = mix(col, vec3(0.72, 0.55, 0.28), sedF * waterMask * shallow * 0.55);
  col = mix(col, vec3(0.12, 0.45, 0.22), nppF * waterMask * 0.4 * (1.0 - iceF));
  /* Rain darkens and desaturates the ground it is falling on. */
  float wet = precipF * landMask * (1.0 - iceF);
  col *= 1.0 - wet * 0.22;
  col = mix(col, vec3(dot(col, vec3(0.299, 0.587, 0.114))), wet * 0.18);
  /* Rivers: discharge drives opacity, not coverage. Far from the camera only
     the Amazon-class trunks remain; closer in, tributaries fade in. Groundwater
     never reaches this channel. */
  float riverFar = smoothstep(0.78, 0.97, flowF);
  float riverNear = smoothstep(0.66, 0.92, flowF);
  float river = mix(riverFar, riverNear, fineFade) * landMask * (1.0 - iceF);
  float riverAmt = river * (0.4 + 0.6 * flowF);
  col = mix(col, vec3(0.20, 0.34, 0.46), riverAmt * 0.30);
  col += vec3(0.28, 0.38, 0.46) * riverAmt * pow(max(dot(N, H), 0.0), 48.0) * 0.35;
  float pop = lifeGreen;
  col += vec3(0.04,0.14,0.06)*pop*(0.12+0.45*nl)*(1.0 - uEarth * 0.75);
  col = mix(col, biome * (0.38 + 0.62*nl), lifeGreen * mix(0.48, 0.78, uEarth));
  col = mix(col, biome * (0.22 + 1.1*nl), daisyBW * max(uDaisy, 0.35));
  float night = pow(1.0-nl, 3.2);
  col += vec3(0.05, 0.65, 0.42) * uNight * night * max(lifeGreen, lifeF * waterMask) * 0.7;
  col += vec3(1.0,0.72,0.35)*uNight*night*vD.b*0.14*(1.0-uDaisy);
  col += vec3(1.0,0.35,0.08)*uNight*night*smoothstep(0.7,1.0,vD.a)*0.08;
  // Moonlight on the night side — same opposition as a full moon, same cool wash as the map
  float ml = max(dot(N, -uSun), 0.0);
  col += vec3(0.14, 0.19, 0.34) * uMoon * night * (0.22 + ml * 0.7);
  vec3 Hm = normalize(-uSun + V);
  col += vec3(0.55, 0.64, 0.9) * pow(max(dot(N, Hm), 0.0), gloss) * waterish * uMoon * night * 0.55;
  float termBand = exp(-pow(nl - 0.05, 2.0) * 40.0);
  // Lightning gated by local storm (cloud × precip) — flashes where storms are
  float stormLocal = cloudF * max(precipF, 0.12) * max(uStorm, 0.15);
  // Slow storm glow, not a per-frame hash: two sines at about 0.1 Hz and 0.06 Hz
  // with a spatial drift. Peak 0.25; off under Calm lights (uCalm = 1).
  float stormPulse = clamp(0.5 + 0.25 * sin(uTime * 0.6 + vObj.x * 9.0) + 0.25 * sin(uTime * 0.37 + vObj.y * 7.0 + cloudF * 4.0), 0.0, 1.0);
  col += vec3(0.8, 0.88, 1.0) * stormPulse * 0.25 * stormLocal * (1.0 - uCalm) * (night + termBand*0.55);
  float rim=pow(1.0-max(dot(N,V),0.0), 4.2);
  float rim2=pow(1.0-max(dot(N,V),0.0), 7.0);
  // Bruneton-ish transmittance + multiple scatter
  float muV = max(dot(N,V), 0.0);
  float muS = max(dot(N,uSun), 0.0);
  vec3 T = texture(uScatter, vec2(muV, muS)).rgb;
  vec3 MS = texture(uScatterMs, vec2(muV, muS)).rgb;
  vec3 atmoCol = mix(uAtmo, vec3(0.06, 0.14, 0.62), uOzone * 0.65);
  atmoCol = mix(atmoCol, vec3(0.9, 0.42, 0.18), uAerosol * 0.55);
  atmoCol = mix(atmoCol, vec3(0.55, 0.35, 0.15), uHaze * 0.7);
  atmoCol *= mix(vec3(1.0), T, 0.7);
  // Multiple scatter fills limb + twilight; stronger opposite the sun
  float msW = uAtmoK * (0.45 + 0.55 * (1.0 - muS) * (0.5 + 0.5 * rim));
  atmoCol += MS * msW;
  float sunEdge = pow(max(dot(V,-uSun),0.0), 5.0);
  vec3 ray = atmoCol * rim * uAtmoK * (0.12+0.78*nl) * 0.85;
  // Ozone Chappuis along long slant — deepen blue at twilight
  ray = mix(ray, vec3(0.05, 0.12, 0.55) * rim2, uOzone * (1.0 - muS) * 0.5);
  vec3 mie = vec3(1.0,0.82,0.55) * sunEdge * rim * (0.28 + uAerosol * 1.0) * uAtmoK;
  vec3 crep = vec3(1.0, 0.55, 0.25) * termBand * rim2 * uAtmoK * 0.35;
  // Inscatter wash from MS on the surface itself (soft sky light)
  col += MS * uAtmoK * (0.08 + 0.12 * wrap) * (1.0 - waterish * 0.3);
  col += ray + mie + crep;
  float airglow = night * rim2 * (0.3 + uOzone * 0.5) * uAtmoK * 0.35;
  col += vec3(0.15, 0.55, 0.35) * airglow;
  // Aurora — dipole tilted from spin axis
  float ct = cos(uMagTilt), st = sin(uMagTilt);
  vec3 Nm = normalize(vec3(N.x*ct + N.y*st, -N.x*st + N.y*ct, N.z));
  float magLat = abs(Nm.y);
  float oval = exp(-pow(magLat - 0.72, 2.0) * 80.0) * uMag;
  float aurPulse = mix(0.65 + 0.35 * sin(uTime * 2.1 + N.x * 12.0), 0.85, uCalm);
  col += vec3(0.2, 0.95, 0.55) * oval * night * aurPulse * 0.55 * mix(1.0, 0.45, uCalm);
  col += vec3(0.55, 0.25, 0.95) * oval * night * (1.0-aurPulse) * 0.25 * uMag * (1.0 - uCalm);
  float dusk = exp(-pow(nl - 0.03, 2.0) * 85.0);
  col = mix(col, col * vec3(1.45, 0.70, 0.32), dusk * landMask * (1.0 - iceF) * 0.5);
  float term = smoothstep(-0.18 - uAerosol * 0.25, 0.22 + uAtmoK * 0.12, nl);
  col *= 0.42 + 0.58 * term;
  /* Diagram look: flatter albedo, instrument-honest (less photo contrast). */
  col *= 1.0 + uLook * 0.08;
  col = mix(col, base * (0.55 + 0.45 * wrap), uLook * 0.42);
` + BRUSH_IMPULSE_DECAL_GLSL + `
  col = tonemap(col * uExposure);
  o=vec4(col, uOpacity);
}`);

  atmoProg = prog(V_HEAD + `
in vec3 aPos; uniform mat4 uMVP, uModel; uniform mat3 uNrmMat;
out vec3 vN; out vec3 vW;
void main(){ vN=normalize(uNrmMat*aPos); vW=(uModel*vec4(aPos,1.0)).xyz; gl_Position=uMVP*vec4(aPos,1.0); }
`, F_HEAD + `
in vec3 vN; in vec3 vW;
uniform vec3 uSun, uCam, uAtmo; uniform float uAtmoK, uOzone, uAerosol, uMag, uTime, uCalm;
uniform float uExposure;
out vec4 o;
vec3 tonemap(vec3 x){
  const float a=2.51,b=0.03,c=2.43,d=0.59,e=0.14;
  return clamp((x*(a*x+b))/(x*(c*x+d)+e),0.0,1.0);
}
void main(){
  vec3 N=normalize(vN), V=normalize(uCam-vW);
  /* The limb term is the optical depth through the shell. A high exponent
     keeps Earth a thin blue line; a hazy world (Venus, Titan) keeps a fat
     cream crescent. The hairline term is the last pixel of the disc. */
  float graze = 1.0 - abs(dot(N,V));
  float tight = mix(5.8, 2.5, smoothstep(1.05, 1.75, uAtmoK));
  float f=pow(graze, tight);
  float f2=pow(graze, tight + 3.0);
  float hair=pow(graze, 11.0);
  float lit=clamp(dot(N,uSun)*0.55+0.45,0.0,1.0);
  float mie=pow(max(dot(V,-uSun),0.0),5.5);
  vec3 atmo = mix(uAtmo, vec3(0.05,0.12,0.55), uOzone*0.5);
  atmo = mix(atmo, vec3(0.9,0.4,0.15), uAerosol*0.45);
  vec3 col=atmo*f*lit*uAtmoK*0.7 + vec3(1.0,0.72,0.42)*mie*f*0.38*uAtmoK;
  col += atmo * hair * (1.5 + 0.8 * (1.0 - lit)) * uAtmoK;
  // Outer glow / limb airglow
  col += vec3(0.2,0.55,0.4)*f2*(1.0-lit)*uAtmoK*0.4;
  // Sunset band — long-path Rayleigh at the terminator warms to deep orange
  float termGraze = exp(-pow(dot(N,uSun) - 0.02, 2.0) * 60.0);
  col += vec3(1.0, 0.42, 0.12) * termGraze * f * uAtmoK * 0.28;
  col += vec3(0.9, 0.25, 0.08) * termGraze * hair * uAtmoK * 0.55;
  // Aurora contribution on shell
  float magLat=abs(N.y);
  float oval=exp(-pow(magLat-0.72,2.0)*70.0)*uMag;
  float pulse=mix(0.6+0.4*sin(uTime*2.0+N.x*10.0), 0.85, uCalm);
  col += vec3(0.25,1.0,0.55)*oval*(1.0-lit)*pulse*0.7*mix(1.0, 0.4, uCalm);
  /* The shell used to be added, raw and unbounded, on top of a surface that had
     already been tonemapped — which is why the sunward limb clipped to white.
     Run it through the same curve and the same exposure, then premultiply so the
     additive blend carries a real coverage rather than a constant alpha of 1. */
  vec3 mapped = tonemap(col * uExposure);
  float a = clamp(max(mapped.r, max(mapped.g, mapped.b)), 0.0, 1.0);
  o=vec4(mapped * a, a);
}`);

  cloudProg = prog(V_HEAD + `
in vec3 aPos; in float aCov;
uniform mat4 uMVP, uModel; uniform float uTime;
out float vC; out float vType; out vec3 vN; out vec3 vW;
void main(){
  float typ = smoothstep(0.15, 0.45, aCov) + smoothstep(0.55, 0.85, aCov);
  /* A large coverage-driven lift turns every band edge into a visible ledge on
     the limb. Keep the deck shallow and let the towers come from convection
     depth (typ), which varies smoothly, rather than from coverage itself. */
  float lift = 0.014 + 0.016 * smoothstep(0.35, 1.6, typ);
  float boil = typ > 1.1 ? 0.005*sin(uTime*0.7 + aPos.x*18.0 + aPos.z*14.0) : 0.0;
  vec3 p=normalize(aPos)*(1.0+lift+boil);
  vN=normalize(aPos); vW=(uModel*vec4(p,1.0)).xyz; vC=aCov; vType=typ;
  gl_Position=uMVP*vec4(p,1.0);
}`, F_HEAD + `
in float vC; in float vType; in vec3 vN; in vec3 vW;
uniform vec3 uSun, uCam; uniform float uTime;
out vec4 o;
/* Soft value noise — raw hash made cloud decks look like salt pixels. */
float h31(vec3 p){ return fract(sin(dot(p, vec3(127.1,311.7,74.7)))*43758.5453123); }
float vnoise(vec3 p){
  vec3 i=floor(p), f=fract(p);
  f=f*f*(3.0-2.0*f);
  float n00=mix(h31(i+vec3(0,0,0)),h31(i+vec3(1,0,0)),f.x);
  float n10=mix(h31(i+vec3(0,1,0)),h31(i+vec3(1,1,0)),f.x);
  float n01=mix(h31(i+vec3(0,0,1)),h31(i+vec3(1,0,1)),f.x);
  float n11=mix(h31(i+vec3(0,1,1)),h31(i+vec3(1,1,1)),f.x);
  return mix(mix(n00,n10,f.y), mix(n01,n11,f.y), f.z);
}
float densAt(vec3 sp, float cov, float t){
  float n = vnoise(sp * 3.2 + t * 0.06);
  float n2 = vnoise(sp * 7.5 - t * 0.04 + vec3(3.1, 1.7, 9.2));
  float clump = smoothstep(0.28, 0.72, n * 0.65 + n2 * 0.35);
  return cov * (0.32 + 0.55 * clump + 0.13 * n2);
}
void main(){
  if(vC<0.06) discard;
  vec3 N=normalize(vN);
  vec3 V=normalize(uCam-vW);
  vec3 L=normalize(uSun);
  // Volumetric raymarch through cloud shell (10 steps)
  float dens = 0.0;
  float light = 0.0;
  vec3 p = normalize(vW);
  float g = 0.6; // Mie-ish forward scatter
  for (int i = 0; i < 10; i++) {
    float t = float(i) * 0.0045;
    vec3 sp = normalize(p + V * (-t));
    float d = densAt(sp, vC, uTime) * (1.0 - float(i) * 0.07);
    dens += d;
    float mu = max(0.0, dot(sp, L));
    float phase = (1.0 - g*g) / pow(1.0 + g*g - 2.0*g*mu, 1.5);
    light += d * (0.2 + 0.8 * mu) * (0.55 + 0.45 * phase);
  }
  dens = clamp(dens * 0.22, 0.0, 1.0);
  float nl=max(dot(N,L),0.0);
  /* Opacity from coverage, not saturation.
     A smoothstep from 0.03 to 0.48 on the marched density reaches one at about a
     third of a sky, so every cell above that painted a solid deck — invisible while the cloud field
     was empty, and an opaque white shell over the whole planet once the water
     cycle started producing Earth's ~60% cover. Beer–Lambert on the marched
     density, scaled by how much of the patch is cloudy at all, means 40% cover
     looks like 40% cover: broken, with the sea showing through the gaps. */
  float cover = smoothstep(0.02, 0.92, vC);
  float a=(1.0-exp(-2.8*dens))*cover*mix(0.45,0.95,smoothstep(0.0,2.0,vType));
  float rim=pow(1.0-max(dot(N,V),0.0), 2.6);
  vec3 cold=vec3(0.58,0.66,0.80);
  vec3 warm=vec3(0.92,0.90,0.86);
  vec3 body=mix(cold, warm, clamp(vType*0.5,0.0,1.0));
  vec3 shade = body * (0.28 + light * 0.5 + nl * 0.22);
  shade += vec3(1.0,0.9,0.75) * rim * nl * 0.4;
  // Silver lining toward sun
  shade += vec3(1.0,0.95,0.88) * pow(max(dot(V,-L),0.0), 8.0) * dens * 0.55;
  shade *= 1.0 - dens * 0.2 * (1.0 - nl);
  // Terminator glow — clouds at the day/night edge catch long-path sunset light
  float termW = exp(-pow(nl - 0.04, 2.0) * 55.0);
  shade = mix(shade, vec3(1.0, 0.52, 0.22) * (0.55 + 0.45 * dens), termW * 0.45);
  // Night-side clouds dimly lit by earthshine
  float nightF = pow(clamp(1.0 - nl, 0.0, 1.0), 2.5);
  shade = mix(shade, vec3(0.06, 0.08, 0.14), nightF * 0.65);
  o=vec4(shade,a);
}`);

  // Extruded vector entities: two quads (front+back) with thickness along normal
  entProg = prog(V_HEAD + `
in vec3 aCorner; in vec3 iPos; in float iScale; in float iTile; in vec3 iTint;
uniform mat4 uMVP; uniform vec3 uCamLocal; uniform float uCols; uniform float uXRay;
/* Apparent-size gain. A sprite is ~0.011 planet radii, so from orbit it is two
   or three pixels and the entire animal layer reads as noise or as nothing.
   Growing it with distance keeps beings legible at every scale instead of
   throwing them away at the one where the planet is most watchable. */
uniform float uEntGain;
out vec2 vUV; out vec3 vTint; out vec3 vUp; out float vHide;
void main(){
  vec3 up=normalize(iPos);
  vec3 toCam=normalize(uCamLocal-iPos);
  // Hide far-side sprites — they must not show through the globe
  float hemi=dot(up, normalize(uCamLocal));
  vHide = hemi < 0.02 ? 1.0 : 0.0;
  // Match planet X-ray cutaway (N·V) so trees don't float in the hole
  float facing=max(dot(up, toCam), 0.0);
  if(uXRay > 0.01 && facing > (1.0 - uXRay)) vHide = 1.0;
  // Blend toward camera-facing when looking nearly along radial (nadir fix)
  float along=abs(dot(up,toCam));
  vec3 faceDir=mix(toCam, up*0.001+toCam, smoothstep(0.85,0.98,along));
  faceDir=normalize(faceDir);
  vec3 r=cross(up,faceDir);
  if(dot(r,r)<1e-7) r=cross(up,vec3(0.0,0.0,1.0));
  r=normalize(r);
  vec3 f=cross(r,up);
  // aCorner: x=side, y=up, z=extrusion (-0.5..0.5)
  float sc=iScale*uEntGain;
  float thick=sc*0.18;
  vec3 p=iPos + r*aCorner.x*sc + up*aCorner.y*sc + f*aCorner.z*thick;
  gl_Position=uMVP*vec4(p,1.0);
  float tx=mod(iTile,uCols), ty=floor(iTile/uCols);
  vUV=(vec2(aCorner.x+0.5, 1.0-aCorner.y)+vec2(tx,ty))/uCols;
  vTint=iTint; vUp=up;
}`, F_HEAD + `
in vec2 vUV; in vec3 vTint; in vec3 vUp; in float vHide;
uniform sampler2D uTex; uniform vec3 uSun; uniform float uFade;
out vec4 o;
void main(){
  if(vHide > 0.5) discard;
  vec4 t=texture(uTex,vUV);
  if(t.a<0.45 || uFade<0.01) discard;
  float wrap=clamp(dot(normalize(vUp),uSun)*0.5+0.5,0.0,1.0);
  float lit=0.42+0.58*wrap;
  /* Soft rim toward sun so orbit sprites match planet wrap lighting. */
  float rim=pow(1.0-wrap, 2.2)*0.22;
  vec3 rgb=t.rgb*vTint*lit + vec3(0.55,0.72,1.0)*rim;
  o=vec4(rgb, t.a*uFade);
}`);

  meshProg = prog(V_HEAD + `
in vec3 aPos; uniform mat4 uMVP; uniform vec3 uOrigin; uniform float uScale;
uniform vec3 uUp; uniform vec3 uRight; uniform vec3 uFwd;
void main(){
  vec3 p = uOrigin + (uRight*aPos.x + uUp*aPos.y + uFwd*aPos.z) * uScale;
  gl_Position = uMVP * vec4(p, 1.0);
}
`, F_HEAD + `
uniform vec3 uTint; uniform vec3 uSun; uniform vec3 uUp; out vec4 o;
void main(){
  float lit = 0.4 + 0.6 * clamp(dot(normalize(uUp), uSun) * 0.5 + 0.5, 0.0, 1.0);
  o = vec4(uTint * lit, 0.95);
}`);

  starProg = prog(V_HEAD + `
in vec3 aPos; in float aMag; uniform mat4 uVP; out float vM;
void main(){ gl_Position=uVP*vec4(aPos,1.0); gl_PointSize=aMag*2.6; vM=aMag; }
`, F_HEAD + `
in float vM; out vec4 o;
uniform float uTime;
uniform float uCalm;
void main(){
  vec2 d=gl_PointCoord-0.5;
  float a=smoothstep(0.5,0.05,length(d));
  // Color temperature variation — bright stars tend warm, dim stars cool
  float warm = fract(vM * 7.31) * 0.4;
  vec3 tint = mix(vec3(0.72, 0.82, 1.0), vec3(1.0, 0.88, 0.72), warm);
  // Subtle scintillation — off under Calm lights
  float twinkle = mix(0.88 + 0.12 * sin(uTime * (2.8 + vM * 1.7) + vM * 43.0), 1.0, uCalm);
  o=vec4(tint * vM * a * twinkle, a);
}`);

  flatProg = prog(V_HEAD + `
in vec3 aPos; uniform mat4 uMVP;
void main(){ gl_Position=uMVP*vec4(aPos,1.0); gl_PointSize=5.5; }
`, F_HEAD + `
uniform vec4 uCol; out vec4 o; void main(){ o=uCol; }`);

  healthProg = prog(V_HEAD + `
in vec3 aPos; uniform mat4 uMVP; uniform float uScale;
void main(){ gl_Position=uMVP*vec4(aPos*uScale,1.0); }
`, F_HEAD + `
uniform vec3 uCol; out vec4 o; void main(){ o=vec4(uCol,0.85); }`);

  /* Small airless bodies — the moon was drawn with the flat health shader, so
     it read as a beige sticker pinned to the sky. This is the same sphere with
     a terminator, limb darkening, maria and craters. */
  bodyProg = prog(V_HEAD + `
in vec3 aPos; uniform mat4 uMVP; uniform mat4 uModel;
out vec3 vN; out vec3 vW; out vec3 vObj;
void main(){
  vN = normalize(aPos); vObj = normalize(aPos);
  vW = (uModel*vec4(aPos,1.0)).xyz;
  gl_Position = uMVP*vec4(aPos,1.0);
}
`, F_HEAD + `
in vec3 vN; in vec3 vW; in vec3 vObj;
uniform vec3 uCol; uniform vec3 uSun; uniform vec3 uCam;
uniform float uShine; uniform float uRough; uniform float uSeed; uniform float uExposure;
out vec4 o;
float bh(vec3 p){ return fract(sin(dot(p, vec3(127.1,311.7,74.7)))*43758.5453123); }
float bn(vec3 p){
  vec3 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
  float n00=mix(bh(i+vec3(0,0,0)),bh(i+vec3(1,0,0)),f.x);
  float n10=mix(bh(i+vec3(0,1,0)),bh(i+vec3(1,1,0)),f.x);
  float n01=mix(bh(i+vec3(0,0,1)),bh(i+vec3(1,0,1)),f.x);
  float n11=mix(bh(i+vec3(0,1,1)),bh(i+vec3(1,1,1)),f.x);
  return mix(mix(n00,n10,f.y), mix(n01,n11,f.y), f.z);
}
float bfbm(vec3 p){ float a=0.5,s=0.0; for(int i=0;i<4;i++){ s+=a*bn(p); p=p*2.11+vec3(3.7,1.9,8.3); a*=0.5; } return s; }
vec3 tonemap(vec3 x){
  const float a=2.51,b=0.03,c=2.43,d=0.59,e=0.14;
  return clamp((x*(a*x+b))/(x*(c*x+d)+e),0.0,1.0);
}
void main(){
  vec3 N=normalize(vN), V=normalize(uCam-vW), L=normalize(uSun);
  vec3 q = vObj*4.0 + uSeed;
  float maria = smoothstep(0.46, 0.62, bfbm(q));            // dark basaltic plains
  float regolith = bfbm(q*9.0);                              // broad brightness mottle
  float craters = bfbm(q*34.0);
  vec3 alb = mix(uCol, uCol*0.56, maria*0.85);
  alb *= 0.86 + regolith*0.30;
  // Crater relief via surface-gradient bump — rims catch the low sun.
  vec3 tg = L - N*dot(L, N);
  float tl = length(tg);
  float slope = 0.0;
  if (tl > 1e-4) {
    tg /= tl;
    float e = 0.5/34.0;
    slope = clamp((bfbm(normalize(vObj + tg*e)*4.0*34.0 + uSeed) - craters) * 3.0, -1.0, 1.0) * tl;
  }
  float nl = max(dot(N, L), 0.0) * (1.0 + slope * 0.9);
  nl = max(nl, 0.0);
  // Airless regolith backscatters: nearly flat across the disc, then a hard
  // terminator. Lommel-Seeliger rather than Lambert.
  float nv = max(dot(N, V), 1e-3);
  float ls = nl / max(nl + nv, 1e-3);
  float lit = mix(nl, ls*1.55, 1.0 - uRough);
  // Opposition surge — the full moon is disproportionately bright.
  float opp = pow(max(dot(V, L), 0.0), 24.0) * 0.35;
  vec3 col = alb * (lit + opp) * uShine;
  col += alb * 0.055 * uShine;                                // earthshine floor
  col *= 1.0 - pow(1.0 - nv, 3.0) * 0.28;                     // limb darkening
  o = vec4(tonemap(col*uExposure), 1.0);
}`);

  return { planetProg, atmoProg, cloudProg, entProg, meshProg, starProg, flatProg, healthProg, bodyProg };
}
