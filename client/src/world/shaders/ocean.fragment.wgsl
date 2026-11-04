uniform time : f32;
uniform eyePosition : vec3<f32>;
uniform sunDirection : vec3<f32>;
uniform moonDirection : vec3<f32>;
uniform nightFactor : f32;
uniform firePosition : vec3<f32>;
uniform fireColor : vec3<f32>;
uniform fireIntensity : f32;
uniform detailStrength : f32;
uniform reflectionStrength : f32;
var skySamplerSampler : sampler;
var skySampler : texture_cube<f32>;
var detailSamplerSampler : sampler;
var detailSampler : texture_2d<f32>;
uniform boatPosition : vec3<f32>;
uniform boatHeading : f32;
uniform boatSpeed : f32;
uniform boatYawRate : f32;
#ifndef WAKE_SURFACE
uniform escortPosition0 : vec3<f32>;
uniform escortPosition1 : vec3<f32>;
uniform escortPosition2 : vec3<f32>;
uniform escortPosition3 : vec3<f32>;
#endif
uniform islandCenter : vec3<f32>;
uniform islandRadii : vec3<f32>;
uniform lagoonShape : vec4<f32>;
varying vWorldPosition : vec3<f32>;
varying vWaveHeight : f32;
varying vSurfaceSlope : vec2<f32>;

fn hash(p: vec2<f32>) -> f32 {
  var h = fract(vec3<f32>(p.x, p.y, p.x) * 0.1031);
  h += vec3<f32>(dot(h, h.yzx + vec3<f32>(33.33)));
  return fract((h.x + h.y) * h.z);
}
fn noise(p: vec2<f32>) -> f32 {
  var cell = floor(p);
  var f = fract(p);
  var u = f * f * (vec2<f32>(3.0) - 2.0 * f);
  return mix(mix(hash(cell), hash(cell + vec2<f32>(1.0, 0.0)), u.x),
    mix(hash(cell + vec2<f32>(0.0, 1.0)), hash(cell + vec2<f32>(1.0)), u.x), u.y);
}
fn gaussian(value: f32) -> f32 {
  return exp(-value * value);
}

fn hullDistance(hullXZ: vec2<f32>) -> f32 {
  var bowTaper = pow(clamp((hullXZ.y - 25.0) / 49.0, 0.0, 1.0), 1.3);
  var halfBeam = mix(7.7, 0.15, bowTaper)
    - 1.7 * (1.0 - smoothstep(-77.0, -60.0, hullXZ.y));
  var edge = vec2<f32>(abs(hullXZ.x) - halfBeam, max(-77.0 - hullXZ.y, hullXZ.y - 74.0));
  return length(max(edge, vec2<f32>(0.0))) + min(max(edge.x, edge.y), 0.0);
}

fn singleShipFoam(p: vec2<f32>, posXZ: vec2<f32>) -> f32 {
  var shipDelta = p - posXZ;
  var speedFactor = smoothstep(0.4, 12.0, abs(uniforms.boatSpeed));
  if (speedFactor <= 0.001 || length(shipDelta) >= 580.0) {
    return 0.0;
  }
  var movementHeading = uniforms.boatHeading + select(0.0, 3.14159265, uniforms.boatSpeed < 0.0);
  var shipForward = vec2<f32>(sin(movementHeading), cos(movementHeading));
  var shipRight = vec2<f32>(cos(uniforms.boatHeading), -sin(uniforms.boatHeading));
  var shipAlong = dot(shipDelta, shipForward);
  var shipAcross = dot(shipDelta, shipRight);
  var foamWidth = max(64.0, 24.0 + max(-shipAlong, 0.0) * 0.24);
  if (shipAlong >= 110.0 || shipAlong <= -560.0 || abs(shipAcross) >= foamWidth) {
    return 0.0;
  }
  var shipHalfBeam = max(0.3, 8.5 * (1.0 - smoothstep(25.0, 78.0, shipAlong)));
  var hullFlow = vec2<f32>(abs(shipAcross) * 0.8, shipAlong * 0.35 + uniforms.time * abs(uniforms.boatSpeed) * 0.48);
  var froth = noise(hullFlow * 0.75);
#if WATER_DETAIL_LEVEL > 0
  froth = froth * 0.6 + noise(hullFlow * 2.4) * 0.4;
#endif
  var bubbles = smoothstep(0.25, 0.68, froth);
  var turnBias = clamp(1.0 + sign(shipAcross) * uniforms.boatYawRate * abs(uniforms.boatSpeed) * 0.8, 0.7, 1.35);
  var alongSquared = (shipAlong / 75.0) * (shipAlong / 75.0);
  var shoulderEnvelope = gaussian((abs(shipAcross) - shipHalfBeam) / 4.8)
    * exp(-alongSquared * alongSquared * alongSquared * alongSquared);
  var bowEnvelope = gaussian((shipAlong - 77.0) / 9.0) * gaussian(shipAcross / 10.0);
  var bowFoam = bowEnvelope * smoothstep(0.3, 0.74, noise(shipDelta * 0.62 + vec2<f32>(uniforms.time * 0.85, -uniforms.time * 0.47)));
  var sideFoam = shoulderEnvelope * (0.22 + bubbles * 0.78) * turnBias;
  var bowDistance = clamp(77.0 - shipAlong, 0.0, 120.0);
  var bowV = gaussian((abs(shipAcross) - (1.0 + bowDistance * 0.39)) / (1.5 + bowDistance * 0.028))
    * smoothstep(-35.0, 18.0, shipAlong) * (1.0 - smoothstep(74.0, 80.0, shipAlong)) * exp(-bowDistance / 100.0);
  var sternDistance = max(-shipAlong - 78.0, 0.0);
  var sternNoise = noise(vec2<f32>(shipAlong * 0.19 + uniforms.time * 0.35, shipAcross * 0.3 - uniforms.time * 0.12));
  var sternEnvelope = smoothstep(72.0, 82.0, -shipAlong) * exp(-sternDistance / 120.0)
    * gaussian(shipAcross / (9.0 + sternDistance * 0.22));
  var propDistance = abs(shipAcross) - (3.7 + sternDistance * 0.095);
  var propWash = smoothstep(72.0, 82.0, -shipAlong) * exp(-sternDistance / 105.0)
    * gaussian(propDistance / (2.4 + sternDistance * 0.035));
  var bowBreakup = smoothstep(0.28, 0.72, noise(p * 0.25 + vec2<f32>(uniforms.time * 0.5)));
  var shipFoam = clamp((bowFoam * 1.15 + bowV * 0.95 * bowBreakup + sideFoam * 1.05
    + sternEnvelope * (0.26 + 0.52 * sternNoise) + propWash * (0.35 + 0.60 * sternNoise)) * speedFactor, 0.0, 0.9);
  shipFoam *= (1.0 - smoothstep(foamWidth - 12.0, foamWidth, abs(shipAcross)))
    * smoothstep(-560.0, -510.0, shipAlong) * (1.0 - smoothstep(90.0, 110.0, shipAlong))
    * (1.0 - smoothstep(520.0, 580.0, length(shipDelta)));
  return shipFoam;
}

@fragment
fn main(input: FragmentInputs) -> FragmentOutputs {
  var p = fragmentInputs.vWorldPosition.xz;
  var range = length(uniforms.eyePosition - fragmentInputs.vWorldPosition);
  var rippleFade = 1.0 - smoothstep(180.0, 1700.0, range);
  var detail = textureSample(detailSampler, detailSamplerSampler, p / 32.0 - vec2<f32>(.019, .013) * uniforms.time).rgb;
  var ripples = (detail.rg * 2.0 - 1.0) * .35;
#if WATER_DETAIL_LEVEL > 0
  var crossUv = vec2<f32>(.8 * p.x - .6 * p.y, .6 * p.x + .8 * p.y) / 17.3 + vec2<f32>(.011, -.009) * uniforms.time;
  var crossRipple = (textureSample(detailSampler, detailSamplerSampler, crossUv).rg * 2.0 - 1.0) * .35;
  ripples = ripples * .72 + vec2<f32>(.8 * crossRipple.x + .6 * crossRipple.y, -.6 * crossRipple.x + .8 * crossRipple.y) * .48;
#endif
  ripples *= uniforms.detailStrength * rippleFade;
  var gradient = fragmentInputs.vSurfaceSlope + ripples;
  var hullDelta = p - uniforms.boatPosition.xz;
  var hullForward = vec2<f32>(sin(uniforms.boatHeading), cos(uniforms.boatHeading));
  var hullRight = vec2<f32>(cos(uniforms.boatHeading), -sin(uniforms.boatHeading));
  var hullXZ = vec2<f32>(dot(hullDelta, hullRight), dot(hullDelta, hullForward));
  var waterlineDistance = 1000.0;
  if (abs(hullXZ.x) < 28.0 && abs(hullXZ.y) < 95.0) {
    waterlineDistance = max(0.0, hullDistance(hullXZ));
  }
  var minHullDist = length(hullDelta);
#ifndef WAKE_SURFACE
  var e0Delta = p - uniforms.escortPosition0.xz;
  minHullDist = min(minHullDist, length(e0Delta));
  var e0XZ = vec2<f32>(dot(e0Delta, hullRight), dot(e0Delta, hullForward));
  if (abs(e0XZ.x) < 28.0 && abs(e0XZ.y) < 95.0) {
    waterlineDistance = min(waterlineDistance, max(0.0, hullDistance(e0XZ)));
  }

  var e1Delta = p - uniforms.escortPosition1.xz;
  minHullDist = min(minHullDist, length(e1Delta));
  var e1XZ = vec2<f32>(dot(e1Delta, hullRight), dot(e1Delta, hullForward));
  if (abs(e1XZ.x) < 28.0 && abs(e1XZ.y) < 95.0) {
    waterlineDistance = min(waterlineDistance, max(0.0, hullDistance(e1XZ)));
  }

  var e2Delta = p - uniforms.escortPosition2.xz;
  minHullDist = min(minHullDist, length(e2Delta));
  var e2XZ = vec2<f32>(dot(e2Delta, hullRight), dot(e2Delta, hullForward));
  if (abs(e2XZ.x) < 28.0 && abs(e2XZ.y) < 95.0) {
    waterlineDistance = min(waterlineDistance, max(0.0, hullDistance(e2XZ)));
  }

  var e3Delta = p - uniforms.escortPosition3.xz;
  minHullDist = min(minHullDist, length(e3Delta));
  var e3XZ = vec2<f32>(dot(e3Delta, hullRight), dot(e3Delta, hullForward));
  if (abs(e3XZ.x) < 28.0 && abs(e3XZ.y) < 95.0) {
    waterlineDistance = min(waterlineDistance, max(0.0, hullDistance(e3XZ)));
  }
#endif
  var restingHullBand = 1.0 - smoothstep(0.0, 9.0, waterlineDistance);

  var geometricNormal = normalize(cross(dpdy(fragmentInputs.vWorldPosition), dpdx(fragmentInputs.vWorldPosition)));
  if (geometricNormal.y < 0.0) { geometricNormal = -geometricNormal; }
  var geometricSlope = -geometricNormal.xz / max(geometricNormal.y, 0.2);
  var nearHull = 1.0 - smoothstep(110.0, 320.0, minHullDist);
  var displacementNormal = max(restingHullBand * 0.55,
    nearHull * smoothstep(0.4, 12.0, abs(uniforms.boatSpeed)) * 0.35);
  gradient = mix(gradient, geometricSlope + ripples, displacementNormal);
  var normal = normalize(vec3<f32>(-gradient.x, 1.0, -gradient.y));
  var view = normalize(uniforms.eyePosition - fragmentInputs.vWorldPosition);
  var reflected = reflect(-view, normal);
  var normalView = max(dot(normal, view), 0.001);
  var fresnel = 0.02037 + 0.97963 * pow(1.0 - min(normalView, 1.0), 5.0);
  let dayHorizon = vec3<f32>(0.69, 0.81, 0.87);
  let nightHorizon = vec3<f32>(0.015, 0.024, 0.042);
  var horizon = mix(dayHorizon, nightHorizon, uniforms.nightFactor);
  var sky = textureSample(skySampler, skySamplerSampler, vec3<f32>(reflected.x, abs(reflected.y), reflected.z)).rgb;
  var crest = smoothstep(-0.8, 1.15, fragmentInputs.vWaveHeight);
  let dayBody = mix(vec3<f32>(0.008, 0.055, 0.12), vec3<f32>(0.016, 0.19, 0.23), crest * 0.63);
  let nightBody = mix(vec3<f32>(0.0012, 0.005, 0.014), vec3<f32>(0.003, 0.012, 0.024), crest * 0.63);
  var body = mix(dayBody, nightBody, uniforms.nightFactor);
  var shallow = 0.0;
  var coastDistance = 1000.0;
  var lagoonRadius = 10.0;
  var lagoonUv = vec2<f32>(0.0);
  var coastalDelta = p - uniforms.islandCenter.xz;
  if (length(coastalDelta) < max(uniforms.islandRadii.x, uniforms.islandRadii.z) * 1.65 + 120.0) {
    var coastalUv = coastalDelta / uniforms.islandRadii.xz;
    var coastalAngle = atan2(coastalUv.y, coastalUv.x);
    var bayAngle = atan2(sin(coastalAngle + 1.57079633), cos(coastalAngle + 1.57079633));
    var capeAngle = atan2(sin(coastalAngle + 2.62), cos(coastalAngle + 2.62));
    var coastRadius = .94 + .055 * sin(3.0 * coastalAngle + .4)
      + .032 * sin(7.0 * coastalAngle - .8) + .020 * sin(15.0 * coastalAngle + 1.8)
      + .009 * sin(27.0 * coastalAngle + 1.2)
      - .67 * gaussian(bayAngle / .72) + .07 * gaussian(capeAngle / .30);
    coastDistance = (length(coastalUv) - coastRadius)
      * length(coastalDelta) / max(length(coastalUv), .001);
    lagoonUv = (p - uniforms.lagoonShape.xy) / uniforms.lagoonShape.zw;
    lagoonRadius = length(lagoonUv);
    var lagoon = 1.0 - smoothstep(.48, 1.32, lagoonRadius);
    shallow = max(1.0 - smoothstep(8.0, 82.0, max(0.0, coastDistance)), lagoon);
    var coral = noise(p * .055);
#if WATER_DETAIL_LEVEL > 0
    coral = coral * .65 + noise(p * .17) * .35;
#endif
    let dayCoastal = mix(vec3<f32>(.018, .35, .36), vec3<f32>(.065, .65, .57), coral * .7 + lagoon * .3);
    let nightCoastal = mix(vec3<f32>(.004, .045, .065), vec3<f32>(.008, .085, .11), coral * .7 + lagoon * .3);
    var coastalWater = mix(dayCoastal, nightCoastal, uniforms.nightFactor);
    body = mix(body, coastalWater, shallow * .94);
  }

  let mainLightDir = normalize(mix(uniforms.sunDirection, uniforms.moonDirection, uniforms.nightFactor));
  var scatter = pow(max(dot(view, -mainLightDir), 0.0), 4.0) * crest * (1.0 - fresnel);
  body += mix(vec3<f32>(0.015, 0.06, 0.045), vec3<f32>(0.002, 0.008, 0.015), uniforms.nightFactor) * scatter;
  var light = 0.65 + 0.35 * max(dot(normal, mainLightDir), 0.0);
  var color = mix(body * light, sky, fresnel * uniforms.reflectionStrength);
  var halfway = normalize(view + mainLightDir);
  var normalLight = max(dot(normal, mainLightDir), 0.0);
  var normalHalf = max(dot(normal, halfway), 0.0);
  var viewHalf = max(dot(view, halfway), 0.0);
  var slopeFootprint = fwidth(gradient);
  var roughness = clamp(0.095 + dot(slopeFootprint, slopeFootprint) * 1.5, 0.095, 0.38);
  var alpha = roughness * roughness;
  var alphaSquared = alpha * alpha;
  var distributionDenominator = normalHalf * normalHalf * (alphaSquared - 1.0) + 1.0;
  var distribution = alphaSquared / max(3.14159265 * distributionDenominator * distributionDenominator, 0.00001);
  var visibilityView = normalLight * sqrt(normalView * normalView * (1.0 - alphaSquared) + alphaSquared);
  var visibilityLight = normalView * sqrt(normalLight * normalLight * (1.0 - alphaSquared) + alphaSquared);
  var visibility = 0.5 / max(visibilityView + visibilityLight, 0.0001);
  var lightFresnel = 0.02037 + 0.97963 * pow(1.0 - viewHalf, 5.0);
  var glint = min(distribution * visibility * lightFresnel * normalLight * (1.2 - 0.4 * uniforms.nightFactor), 2.0);
  let glintColor = mix(vec3<f32>(1.0, 0.92, 0.76), vec3<f32>(0.38, 0.55, 0.78), uniforms.nightFactor);
  color += glintColor * glint * (1.0 - shallow * .55);

  if (uniforms.fireIntensity > 0.01) {
    let toFire = uniforms.firePosition - fragmentInputs.vWorldPosition;
    let fireDist = length(toFire);
    let maxFireReach = 75.0;
    if (fireDist < maxFireReach) {
      let fireDir = toFire / max(fireDist, 0.01);
      let fireReachFade = smoothstep(maxFireReach, maxFireReach * 0.25, fireDist);
      let fireAtten = (uniforms.fireIntensity * 0.55) / (1.0 + fireDist * fireDist * 0.005) * fireReachFade;
      let fireNorm = max(dot(normal, fireDir), 0.0);
      let fireHalf = normalize(view + fireDir);
      let fireNormHalf = max(dot(normal, fireHalf), 0.0);
      let fireSpec = pow(fireNormHalf, 22.0) * 1.6;
      color += uniforms.fireColor * (fireNorm * 0.4 + fireSpec) * fireAtten;
    }
  }

#if WATER_DETAIL_LEVEL > 0
  var steepness = length(gradient);
  var foamPatch = detail.b;
  var foam = smoothstep(.16, .29, steepness) * smoothstep(.45, .9, crest)
    * smoothstep(.60, .85, foamPatch) * rippleFade;
  let foamColor = mix(vec3<f32>(.85, .94, .93), vec3<f32>(.12, .18, .26), uniforms.nightFactor);
  color = mix(color, foamColor, foam * .46);
#endif
  if (shallow > .01) {
    var shoreBreak = (1.0 - smoothstep(1.5, 8.0, abs(coastDistance - 2.7)))
      * smoothstep(.18, .72, noise(p * .4 + vec2<f32>(uniforms.time * .18, -uniforms.time * .13)))
      * (.55 + .45 * sin(coastDistance * 1.15 - uniforms.time * 1.8));
    var reefBand = gaussian((lagoonRadius - 1.04) / .048)
      * smoothstep(-.10, .35, -lagoonUv.y) * smoothstep(.47, .77, noise(p * .037))
      * (.55 + .45 * sin(lagoonRadius * 32.0 - uniforms.time * 1.3));
    let shallowFoam = mix(vec3<f32>(.87, .96, .94), vec3<f32>(.14, .21, .30), uniforms.nightFactor);
    color = mix(color, shallowFoam, clamp(shoreBreak * .70 + reefBand * .72, 0.0, .85));
  }

  if (waterlineDistance < 3.0) {
    var lapping = 0.5 + 0.5 * sin(uniforms.time * 1.15 - hullXZ.y * 0.055);
    var contact = gaussian(waterlineDistance / 0.95)
      * smoothstep(0.28, 0.78, detail.b) * (0.055 + 0.045 * lapping);
    let contactColor = mix(vec3<f32>(0.72, 0.86, 0.87), vec3<f32>(0.10, 0.16, 0.22), uniforms.nightFactor);
    color = mix(color, contactColor, contact);
  }

  var totalShipFoam = singleShipFoam(p, uniforms.boatPosition.xz);
#ifndef WAKE_SURFACE
  totalShipFoam = max(totalShipFoam, singleShipFoam(p, uniforms.escortPosition0.xz));
  totalShipFoam = max(totalShipFoam, singleShipFoam(p, uniforms.escortPosition1.xz));
  totalShipFoam = max(totalShipFoam, singleShipFoam(p, uniforms.escortPosition2.xz));
  totalShipFoam = max(totalShipFoam, singleShipFoam(p, uniforms.escortPosition3.xz));
#endif
  if (totalShipFoam > 0.0) {
    let shipFoamColor = mix(vec3<f32>(.93, .98, 1.0), vec3<f32>(.15, .22, .32), uniforms.nightFactor);
    color = mix(color, shipFoamColor, min(totalShipFoam, 0.9));
  }
  var haze = smoothstep(800.0, 4800.0, range);
  color = mix(color, horizon, haze);
  fragmentOutputs.color = vec4<f32>(color, 1.0);
}
