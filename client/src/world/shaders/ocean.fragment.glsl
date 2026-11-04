precision highp float;
uniform float time;
uniform vec3 eyePosition;
uniform vec3 sunDirection;
uniform vec3 moonDirection;
uniform float nightFactor;
uniform vec3 firePosition;
uniform vec3 fireColor;
uniform float fireIntensity;
uniform float detailStrength;
uniform float reflectionStrength;
uniform samplerCube skySampler;
uniform sampler2D detailSampler;
uniform vec3 boatPosition;
uniform float boatHeading;
uniform float boatSpeed;
uniform float boatYawRate;
#ifndef WAKE_SURFACE
uniform vec3 escortPosition0;
uniform vec3 escortPosition1;
uniform vec3 escortPosition2;
uniform vec3 escortPosition3;
#endif
uniform vec3 islandCenter;
uniform vec3 islandRadii;
uniform vec4 lagoonShape;
varying vec3 vWorldPosition;
varying float vWaveHeight;
varying vec2 vSurfaceSlope;

float hash(vec2 p) {
  vec3 h = fract(vec3(p.x, p.y, p.x) * 0.1031);
  h += vec3(dot(h, h.yzx + vec3(33.33)));
  return fract((h.x + h.y) * h.z);
}
float noise(vec2 p) {
  vec2 cell = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (vec2(3.0) - 2.0 * f);
  return mix(mix(hash(cell), hash(cell + vec2(1.0, 0.0)), u.x),
    mix(hash(cell + vec2(0.0, 1.0)), hash(cell + vec2(1.0)), u.x), u.y);
}
float gaussian(float value) {
  return exp(-value * value);
}

float hullDistance(vec2 hullXZ) {
  float bowTaper = pow(clamp((hullXZ.y - 25.0) / 49.0, 0.0, 1.0), 1.3);
  float halfBeam = mix(7.7, 0.15, bowTaper)
    - 1.7 * (1.0 - smoothstep(-77.0, -60.0, hullXZ.y));
  vec2 edge = vec2(abs(hullXZ.x) - halfBeam, max(-77.0 - hullXZ.y, hullXZ.y - 74.0));
  return length(max(edge, vec2(0.0))) + min(max(edge.x, edge.y), 0.0);
}

float singleShipFoam(vec2 p, vec2 posXZ) {
  vec2 shipDelta = p - posXZ;
  float speedFactor = smoothstep(0.4, 12.0, abs(boatSpeed));
  if (speedFactor <= 0.001 || length(shipDelta) >= 580.0) {
    return 0.0;
  }
  float movementHeading = boatHeading + (boatSpeed < 0.0 ? 3.14159265 : 0.0);
  vec2 shipForward = vec2(sin(movementHeading), cos(movementHeading));
  vec2 shipRight = vec2(cos(boatHeading), -sin(boatHeading));
  float shipAlong = dot(shipDelta, shipForward);
  float shipAcross = dot(shipDelta, shipRight);
  float foamWidth = max(64.0, 24.0 + max(-shipAlong, 0.0) * 0.24);
  if (shipAlong >= 110.0 || shipAlong <= -560.0 || abs(shipAcross) >= foamWidth) {
    return 0.0;
  }
  float shipHalfBeam = max(0.3, 8.5 * (1.0 - smoothstep(25.0, 78.0, shipAlong)));
  vec2 hullFlow = vec2(abs(shipAcross) * 0.8, shipAlong * 0.35 + time * abs(boatSpeed) * 0.48);
  float froth = noise(hullFlow * 0.75);
#if WATER_DETAIL_LEVEL > 0
  froth = froth * 0.6 + noise(hullFlow * 2.4) * 0.4;
#endif
  float bubbles = smoothstep(0.25, 0.68, froth);
  float turnBias = clamp(1.0 + sign(shipAcross) * boatYawRate * abs(boatSpeed) * 0.8, 0.7, 1.35);
  float alongSquared = (shipAlong / 75.0) * (shipAlong / 75.0);
  float shoulderEnvelope = gaussian((abs(shipAcross) - shipHalfBeam) / 4.8)
    * exp(-alongSquared * alongSquared * alongSquared * alongSquared);
  float bowEnvelope = gaussian((shipAlong - 77.0) / 9.0) * gaussian(shipAcross / 10.0);
  float bowFoam = bowEnvelope * smoothstep(0.3, 0.74, noise(shipDelta * 0.62 + vec2(time * 0.85, -time * 0.47)));
  float sideFoam = shoulderEnvelope * (0.22 + bubbles * 0.78) * turnBias;
  float bowDistance = clamp(77.0 - shipAlong, 0.0, 120.0);
  float bowV = gaussian((abs(shipAcross) - (1.0 + bowDistance * 0.39)) / (1.5 + bowDistance * 0.028))
    * smoothstep(-35.0, 18.0, shipAlong) * (1.0 - smoothstep(74.0, 80.0, shipAlong)) * exp(-bowDistance / 100.0);
  float sternDistance = max(-shipAlong - 78.0, 0.0);
  float sternNoise = noise(vec2(shipAlong * 0.19 + time * 0.35, shipAcross * 0.3 - time * 0.12));
  float sternEnvelope = smoothstep(72.0, 82.0, -shipAlong) * exp(-sternDistance / 120.0)
    * gaussian(shipAcross / (9.0 + sternDistance * 0.22));
  float propDistance = abs(shipAcross) - (3.7 + sternDistance * 0.095);
  float propWash = smoothstep(72.0, 82.0, -shipAlong) * exp(-sternDistance / 105.0)
    * gaussian(propDistance / (2.4 + sternDistance * 0.035));
  float bowBreakup = smoothstep(0.28, 0.72, noise(p * 0.25 + vec2(time * 0.5)));
  float shipFoam = clamp((bowFoam * 1.15 + bowV * 0.95 * bowBreakup + sideFoam * 1.05
    + sternEnvelope * (0.26 + 0.52 * sternNoise) + propWash * (0.35 + 0.60 * sternNoise)) * speedFactor, 0.0, 0.9);
  shipFoam *= (1.0 - smoothstep(foamWidth - 12.0, foamWidth, abs(shipAcross)))
    * smoothstep(-560.0, -510.0, shipAlong) * (1.0 - smoothstep(90.0, 110.0, shipAlong))
    * (1.0 - smoothstep(520.0, 580.0, length(shipDelta)));
  return shipFoam;
}

void main(void) {
  vec2 p = vWorldPosition.xz;
  float range = length(eyePosition - vWorldPosition);
  float rippleFade = 1.0 - smoothstep(180.0, 1700.0, range);
  // A cached periodic wind spectrum carries irregular fine waves. Hardware
  // mipmaps filter frequencies smaller than a pixel without per-pixel trig.
  vec3 detail = texture2D(detailSampler, p / 32.0 - vec2(.019, .013) * time).rgb;
  vec2 ripples = (detail.rg * 2.0 - 1.0) * .35;
#if WATER_DETAIL_LEVEL > 0
  vec2 crossUv = vec2(.8 * p.x - .6 * p.y, .6 * p.x + .8 * p.y) / 17.3 + vec2(.011, -.009) * time;
  vec2 crossRipple = (texture2D(detailSampler, crossUv).rg * 2.0 - 1.0) * .35;
  ripples = ripples * .72 + vec2(.8 * crossRipple.x + .6 * crossRipple.y, -.6 * crossRipple.x + .8 * crossRipple.y) * .48;
#endif
  ripples *= detailStrength * rippleFade;
  vec2 gradient = vSurfaceSlope + ripples;
  vec2 hullForward = vec2(sin(boatHeading), cos(boatHeading));
  vec2 hullRight = vec2(cos(boatHeading), -sin(boatHeading));
  vec2 hullDelta = p - boatPosition.xz;
  vec2 hullXZ = vec2(dot(hullDelta, hullRight), dot(hullDelta, hullForward));
  float waterlineDistance = 1000.0;
  if (abs(hullXZ.x) < 28.0 && abs(hullXZ.y) < 95.0) {
    waterlineDistance = max(0.0, hullDistance(hullXZ));
  }
  float minHullDist = length(hullDelta);
#ifndef WAKE_SURFACE
  vec2 e0Delta = p - escortPosition0.xz;
  minHullDist = min(minHullDist, length(e0Delta));
  vec2 e0XZ = vec2(dot(e0Delta, hullRight), dot(e0Delta, hullForward));
  if (abs(e0XZ.x) < 28.0 && abs(e0XZ.y) < 95.0) {
    waterlineDistance = min(waterlineDistance, max(0.0, hullDistance(e0XZ)));
  }

  vec2 e1Delta = p - escortPosition1.xz;
  minHullDist = min(minHullDist, length(e1Delta));
  vec2 e1XZ = vec2(dot(e1Delta, hullRight), dot(e1Delta, hullForward));
  if (abs(e1XZ.x) < 28.0 && abs(e1XZ.y) < 95.0) {
    waterlineDistance = min(waterlineDistance, max(0.0, hullDistance(e1XZ)));
  }

  vec2 e2Delta = p - escortPosition2.xz;
  minHullDist = min(minHullDist, length(e2Delta));
  vec2 e2XZ = vec2(dot(e2Delta, hullRight), dot(e2Delta, hullForward));
  if (abs(e2XZ.x) < 28.0 && abs(e2XZ.y) < 95.0) {
    waterlineDistance = min(waterlineDistance, max(0.0, hullDistance(e2XZ)));
  }

  vec2 e3Delta = p - escortPosition3.xz;
  minHullDist = min(minHullDist, length(e3Delta));
  vec2 e3XZ = vec2(dot(e3Delta, hullRight), dot(e3Delta, hullForward));
  if (abs(e3XZ.x) < 28.0 && abs(e3XZ.y) < 95.0) {
    waterlineDistance = min(waterlineDistance, max(0.0, hullDistance(e3XZ)));
  }
#endif
  float restingHullBand = 1.0 - smoothstep(0.0, 9.0, waterlineDistance);

  // Catch the gentle waterline rise at rest as well as the moving bow and wake.
  vec3 geometricNormal = normalize(cross(dFdy(vWorldPosition), dFdx(vWorldPosition)));
  if (geometricNormal.y < 0.0) { geometricNormal = -geometricNormal; }
  vec2 geometricSlope = -geometricNormal.xz / max(geometricNormal.y, 0.2);
  float nearHull = 1.0 - smoothstep(110.0, 320.0, minHullDist);
  float displacementNormal = max(restingHullBand * 0.55,
    nearHull * smoothstep(0.4, 12.0, abs(boatSpeed)) * 0.35);
  gradient = mix(gradient, geometricSlope + ripples, displacementNormal);
  vec3 normal = normalize(vec3(-gradient.x, 1.0, -gradient.y));
  vec3 view = normalize(eyePosition - vWorldPosition);
  vec3 reflected = reflect(-view, normal);
  float normalView = max(dot(normal, view), 0.001);
  // Air/seawater Fresnel F0 = ((1.333 - 1) / (1.333 + 1))^2.
  float fresnel = 0.02037 + 0.97963 * pow(1.0 - min(normalView, 1.0), 5.0);
  vec3 dayHorizon = vec3(0.69, 0.81, 0.87);
  vec3 nightHorizon = vec3(0.015, 0.024, 0.042);
  vec3 horizon = mix(dayHorizon, nightHorizon, nightFactor);
  vec3 sky = textureCube(skySampler, vec3(reflected.x, abs(reflected.y), reflected.z)).rgb;
  float crest = smoothstep(-0.8, 1.15, vWaveHeight);
  vec3 dayBody = mix(vec3(0.008, 0.055, 0.12), vec3(0.016, 0.19, 0.23), crest * 0.63);
  vec3 nightBody = mix(vec3(0.0012, 0.005, 0.014), vec3(0.003, 0.012, 0.024), crest * 0.63);
  vec3 body = mix(dayBody, nightBody, nightFactor);
  float shallow = 0.0;
  float coastDistance = 1000.0;
  float lagoonRadius = 10.0;
  vec2 lagoonUv = vec2(0.0);
  vec2 coastalDelta = p - islandCenter.xz;
  // Avoid coastline trig/noise across open water; this branch covers the full island.
  if (length(coastalDelta) < max(islandRadii.x, islandRadii.z) * 1.65 + 120.0) {
    vec2 coastalUv = coastalDelta / islandRadii.xz;
    float coastalAngle = atan(coastalUv.y, coastalUv.x);
    float bayAngle = atan(sin(coastalAngle + 1.57079633), cos(coastalAngle + 1.57079633));
    float capeAngle = atan(sin(coastalAngle + 2.62), cos(coastalAngle + 2.62));
    float coastRadius = .94 + .055 * sin(3.0 * coastalAngle + .4)
      + .032 * sin(7.0 * coastalAngle - .8) + .020 * sin(15.0 * coastalAngle + 1.8)
      + .009 * sin(27.0 * coastalAngle + 1.2)
      - .67 * gaussian(bayAngle / .72) + .07 * gaussian(capeAngle / .30);
    coastDistance = (length(coastalUv) - coastRadius)
      * length(coastalDelta) / max(length(coastalUv), .001);
    lagoonUv = (p - lagoonShape.xy) / lagoonShape.zw;
    lagoonRadius = length(lagoonUv);
    float lagoon = 1.0 - smoothstep(.48, 1.32, lagoonRadius);
    shallow = max(1.0 - smoothstep(8.0, 82.0, max(0.0, coastDistance)), lagoon);
    float coral = noise(p * .055);
#if WATER_DETAIL_LEVEL > 0
    coral = coral * .65 + noise(p * .17) * .35;
#endif
    vec3 dayCoastal = mix(vec3(.018, .35, .36), vec3(.065, .65, .57), coral * .7 + lagoon * .3);
    vec3 nightCoastal = mix(vec3(.004, .045, .065), vec3(.008, .085, .11), coral * .7 + lagoon * .3);
    vec3 coastalWater = mix(dayCoastal, nightCoastal, nightFactor);
    body = mix(body, coastalWater, shallow * .94);
  }

  vec3 mainLightDir = normalize(mix(sunDirection, moonDirection, nightFactor));
  float scatter = pow(max(dot(view, -mainLightDir), 0.0), 4.0) * crest * (1.0 - fresnel);
  body += mix(vec3(0.015, 0.06, 0.045), vec3(0.002, 0.008, 0.015), nightFactor) * scatter;
  float light = 0.65 + 0.35 * max(dot(normal, mainLightDir), 0.0);
  vec3 color = mix(body * light, sky, fresnel * reflectionStrength);
  vec3 halfway = normalize(view + mainLightDir);
  float normalLight = max(dot(normal, mainLightDir), 0.0);
  float normalHalf = max(dot(normal, halfway), 0.0);
  float viewHalf = max(dot(view, halfway), 0.0);
  vec2 slopeFootprint = fwidth(gradient);
  float roughness = clamp(0.095 + dot(slopeFootprint, slopeFootprint) * 1.5, 0.095, 0.38);
  float alpha = roughness * roughness;
  float alphaSquared = alpha * alpha;
  float distributionDenominator = normalHalf * normalHalf * (alphaSquared - 1.0) + 1.0;
  float distribution = alphaSquared / max(3.14159265 * distributionDenominator * distributionDenominator, 0.00001);
  float visibilityView = normalLight * sqrt(normalView * normalView * (1.0 - alphaSquared) + alphaSquared);
  float visibilityLight = normalView * sqrt(normalLight * normalLight * (1.0 - alphaSquared) + alphaSquared);
  float visibility = 0.5 / max(visibilityView + visibilityLight, 0.0001);
  float lightFresnel = 0.02037 + 0.97963 * pow(1.0 - viewHalf, 5.0);
  float glint = min(distribution * visibility * lightFresnel * normalLight * (1.2 - 0.4 * nightFactor), 2.0);
  vec3 glintColor = mix(vec3(1.0, 0.92, 0.76), vec3(0.38, 0.55, 0.78), nightFactor);
  color += glintColor * glint * (1.0 - shallow * .55);

  // Dynamic firelight reflection on water surface (contained locally near vessel)
  if (fireIntensity > 0.01) {
    vec3 toFire = firePosition - vWorldPosition;
    float fireDist = length(toFire);
    float maxFireReach = 75.0;
    if (fireDist < maxFireReach) {
      vec3 fireDir = toFire / max(fireDist, 0.01);
      float fireReachFade = smoothstep(maxFireReach, maxFireReach * 0.25, fireDist);
      float fireAtten = (fireIntensity * 0.55) / (1.0 + fireDist * fireDist * 0.005) * fireReachFade;
      float fireNorm = max(dot(normal, fireDir), 0.0);
      vec3 fireHalf = normalize(view + fireDir);
      float fireNormHalf = max(dot(normal, fireHalf), 0.0);
      float fireSpec = pow(fireNormHalf, 22.0) * 1.6;
      color += fireColor * (fireNorm * 0.4 + fireSpec) * fireAtten;
    }
  }

#if WATER_DETAIL_LEVEL > 0
  // Sparse whitecaps follow local steepness and overlapping crests.
  float steepness = length(gradient);
  float foamPatch = detail.b;
  float foam = smoothstep(.16, .29, steepness) * smoothstep(.45, .9, crest)
    * smoothstep(.60, .85, foamPatch) * rippleFade;
  vec3 foamColor = mix(vec3(.85, .94, .93), vec3(.12, .18, .26), nightFactor);
  color = mix(color, foamColor, foam * .46);
#endif
  if (shallow > .01) {
    float shoreBreak = (1.0 - smoothstep(1.5, 8.0, abs(coastDistance - 2.7)))
      * smoothstep(.18, .72, noise(p * .4 + vec2(time * .18, -time * .13)))
      * (.55 + .45 * sin(coastDistance * 1.15 - time * 1.8));
    float reefBand = gaussian((lagoonRadius - 1.04) / .048)
      * smoothstep(-.10, .35, -lagoonUv.y) * smoothstep(.47, .77, noise(p * .037))
      * (.55 + .45 * sin(lagoonRadius * 32.0 - time * 1.3));
    vec3 shallowFoam = mix(vec3(.87, .96, .94), vec3(.14, .21, .30), nightFactor);
    color = mix(color, shallowFoam, clamp(shoreBreak * .70 + reefBand * .72, 0.0, .85));
  }

  // A faint broken contact line remains while swell laps a stationary hull.
  if (waterlineDistance < 3.0) {
    float lapping = 0.5 + 0.5 * sin(time * 1.15 - hullXZ.y * 0.055);
    float contact = gaussian(waterlineDistance / 0.95)
      * smoothstep(0.28, 0.78, detail.b) * (0.055 + 0.045 * lapping);
    vec3 contactColor = mix(vec3(0.72, 0.86, 0.87), vec3(0.10, 0.16, 0.22), nightFactor);
    color = mix(color, contactColor, contact);
  }

  // Strong bubbly hull shading builds with vessel speed for all 5 ships.
  float totalShipFoam = singleShipFoam(p, boatPosition.xz);
#ifndef WAKE_SURFACE
  totalShipFoam = max(totalShipFoam, singleShipFoam(p, escortPosition0.xz));
  totalShipFoam = max(totalShipFoam, singleShipFoam(p, escortPosition1.xz));
  totalShipFoam = max(totalShipFoam, singleShipFoam(p, escortPosition2.xz));
  totalShipFoam = max(totalShipFoam, singleShipFoam(p, escortPosition3.xz));
#endif
  if (totalShipFoam > 0.0) {
    vec3 shipFoamColor = mix(vec3(.93, .98, 1.0), vec3(.15, .22, .32), nightFactor);
    color = mix(color, shipFoamColor, min(totalShipFoam, 0.9));
  }
  float haze = smoothstep(800.0, 4800.0, range);
  color = mix(color, horizon, haze);
  gl_FragColor = vec4(color, 1.0);
}
