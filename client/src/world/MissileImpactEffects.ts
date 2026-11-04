import { Color3, Color4 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { CreateSphere } from "@babylonjs/core/Meshes/Builders/sphereBuilder";
import { CreateTorus } from "@babylonjs/core/Meshes/Builders/torusBuilder";
import { CreateCylinder } from "@babylonjs/core/Meshes/Builders/cylinderBuilder";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { CreateDisc } from "@babylonjs/core/Meshes/Builders/discBuilder";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { DynamicTexture } from "@babylonjs/core/Materials/Textures/dynamicTexture";
import { ParticleSystem } from "@babylonjs/core/Particles/particleSystem";
import { PointLight } from "@babylonjs/core/Lights/pointLight";
import { Constants } from "@babylonjs/core/Engines/constants";
import type { Scene } from "@babylonjs/core/scene";
import {
  ISLAND_CENTER,
  ISLAND_RADAR_SITE,
  ISLAND_BEREG_SITES,
  ISLAND_BASE,
  ISLAND_HILL_POSTS,
  ISLAND_HARBOR,
  getWorldSurfaceHeight,
} from "@naval/shared";
import { configureWeaponParticles, createWeaponSmokeTexture, createWeaponFireTexture } from "../ships/weaponParticles";
import { getSceneLighting } from "./nightLighting";

export type ImpactMedium = "water" | "land" | "building" | "radar";

export interface ImpactDetails {
  readonly medium: ImpactMedium;
  readonly position: Vector3;
  readonly targetName: string;
  readonly targetId?: string;
  readonly groundY: number;
}

interface PhysicalDebris {
  readonly mesh: Mesh;
  readonly velocity: Vector3;
  readonly rotationAxis: Vector3;
  readonly rotationSpeed: number;
  readonly groundY: number;
  bounces: number;
}

interface ActiveImpact {
  readonly medium: ImpactMedium;
  readonly position: Vector3;
  readonly targetName: string;
  readonly groundY: number;
  age: number;
  readonly maxAge: number;
  readonly meshes: Mesh[];
  readonly materials: StandardMaterial[];
  readonly particles: ParticleSystem[];
  readonly light?: PointLight;
  readonly debris: PhysicalDebris[];
  readonly fireball?: Mesh;
  readonly fireballMat?: StandardMaterial;
  readonly shockwave?: Mesh;
  readonly shockwaveMat?: StandardMaterial;
  readonly geyserSpout?: Mesh;
  readonly geyserMat?: StandardMaterial;
  readonly foamRing?: Mesh;
  readonly foamRingMat?: StandardMaterial;
  readonly secondaryFlare?: Mesh;
  readonly secondaryFlareMat?: StandardMaterial;
}

const WIND = new Vector3(2.4, 0.6, 0.7);

/**
 * Classifies an impact point into one of four distinct surfaces:
 * 1. "radar" - Coastal Radar, Bereg batteries, watchtowers, radomes, or military vehicles
 * 2. "building" - Command HQ, barracks, maintenance shed, power station, dock/pier, or summit bunkers
 * 3. "land" - Island hills, slopes, ridges, beaches, soil, and rock terrain
 * 4. "water" - Open sea, lagoon, or offshore water surface
 */
export function classifyMissileImpact(position: Vector3): ImpactDetails {
  const x = position.x;
  const z = position.z;
  const groundY = getWorldSurfaceHeight(x, z);

  // 1. Check Radar & Military Vehicles
  const coastalRadarWorld = {
    x: ISLAND_CENTER.x + ISLAND_RADAR_SITE.x,
    z: ISLAND_CENTER.z + ISLAND_RADAR_SITE.z,
  };
  if (Math.hypot(x - coastalRadarWorld.x, z - coastalRadarWorld.z) < 28) {
    return {
      medium: "radar",
      position: position.clone(),
      targetName: "Coastal Radar (Monolit-B)",
      targetId: "radar",
      groundY,
    };
  }

  for (const site of ISLAND_BEREG_SITES) {
    const beregWorld = {
      x: ISLAND_CENTER.x + site.x,
      z: ISLAND_CENTER.z + site.z,
    };
    if (Math.hypot(x - beregWorld.x, z - beregWorld.z) < 24) {
      const label = `Bereg ${site.id.toUpperCase()} Artillery Battery`;
      const id = site.id === "north" ? "bereg-n" : site.id === "south" ? "bereg-s" : `bereg-${site.id}`;
      return {
        medium: "radar",
        position: position.clone(),
        targetName: label,
        targetId: id,
        groundY,
      };
    }
  }

  const baseRadarWorld = {
    x: ISLAND_CENTER.x + ISLAND_BASE.x + 52,
    z: ISLAND_CENTER.z + ISLAND_BASE.z + 3,
  };
  if (Math.hypot(x - baseRadarWorld.x, z - baseRadarWorld.z) < 20) {
    return {
      medium: "radar",
      position: position.clone(),
      targetName: "Compound Radar Station",
      targetId: "base-radar",
      groundY,
    };
  }

  const watchtowerWorld = {
    x: ISLAND_CENTER.x + ISLAND_BASE.x - 63,
    z: ISLAND_CENTER.z + ISLAND_BASE.z - 43,
  };
  if (Math.hypot(x - watchtowerWorld.x, z - watchtowerWorld.z) < 18) {
    return {
      medium: "radar",
      position: position.clone(),
      targetName: "Outpost Watchtower",
      targetId: "watchtower",
      groundY,
    };
  }

  // 2. Check Buildings & Structures
  const baseCompoundWorld = {
    x: ISLAND_CENTER.x + ISLAND_BASE.x,
    z: ISLAND_CENTER.z + ISLAND_BASE.z,
  };

  const commandHqWorld = { x: baseCompoundWorld.x - 29, z: baseCompoundWorld.z + 28 };
  if (Math.hypot(x - commandHqWorld.x, z - commandHqWorld.z) < 26) {
    return {
      medium: "building",
      position: position.clone(),
      targetName: "Naval Command Headquarters",
      targetId: "base",
      groundY,
    };
  }

  const barracksWorld = { x: baseCompoundWorld.x + 24, z: baseCompoundWorld.z + 27 };
  if (Math.hypot(x - barracksWorld.x, z - barracksWorld.z) < 26) {
    return {
      medium: "building",
      position: position.clone(),
      targetName: "Island Barracks Complex",
      targetId: "barracks",
      groundY,
    };
  }

  const maintenanceWorld = { x: baseCompoundWorld.x - 28, z: baseCompoundWorld.z - 26 };
  if (Math.hypot(x - maintenanceWorld.x, z - maintenanceWorld.z) < 26) {
    return {
      medium: "building",
      position: position.clone(),
      targetName: "Maintenance Depot & Hangar",
      targetId: "maintenance",
      groundY,
    };
  }

  const powerRoomWorld = { x: baseCompoundWorld.x + 33, z: baseCompoundWorld.z - 29 };
  if (Math.hypot(x - powerRoomWorld.x, z - powerRoomWorld.z) < 22) {
    return {
      medium: "building",
      position: position.clone(),
      targetName: "Power Generation & Comms Hub",
      targetId: "power",
      groundY,
    };
  }

  if (Math.abs(x - baseCompoundWorld.x) < 82 && Math.abs(z - baseCompoundWorld.z) < 62) {
    return {
      medium: "building",
      position: position.clone(),
      targetName: "Base Compound Facility",
      targetId: "base",
      groundY,
    };
  }

  const harborWorld = {
    x: ISLAND_CENTER.x + ISLAND_HARBOR.x,
    z: ISLAND_CENTER.z + ISLAND_HARBOR.shoreZ - 44,
  };
  if (Math.hypot(x - harborWorld.x, z - harborWorld.z) < 48) {
    return {
      medium: "building",
      position: position.clone(),
      targetName: "Harbor Dock Pier & Quay",
      targetId: "harbor",
      groundY,
    };
  }

  for (const post of ISLAND_HILL_POSTS) {
    const postWorld = {
      x: ISLAND_CENTER.x + post.x,
      z: ISLAND_CENTER.z + post.z,
    };
    if (Math.hypot(x - postWorld.x, z - postWorld.z) < 36) {
      const name = post.id === "ridge" ? "Ridge Highland Post" : "Cape Summit Bunker";
      return {
        medium: "building",
        position: position.clone(),
        targetName: name,
        targetId: post.id,
        groundY,
      };
    }
  }

  // 3. Check Land vs Water
  if (groundY > 0.8) {
    return {
      medium: "land",
      position: position.clone(),
      targetName: `Island Terrain [Grid ${Math.round(x)}, ${Math.round(z)}]`,
      groundY,
    };
  }

  // 4. Default: Water
  return {
    medium: "water",
    position: position.clone(),
    targetName: `Ocean Sea Surface [Grid ${Math.round(x)}, ${Math.round(z)}]`,
    groundY: 0,
  };
}

function createWaterSprayTexture(scene: Scene, name: string): DynamicTexture {
  const size = 128;
  const texture = new DynamicTexture(name, { width: size, height: size }, scene, false);
  texture.hasAlpha = true;
  const context = texture.getContext();
  const pixels = context.getImageData(0, 0, size, size);
  const data = pixels.data;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const nx = (x + 0.5) / size * 2 - 1;
      const ny = (y + 0.5) / size * 2 - 1;
      const r = Math.hypot(nx, ny);
      const offset = (y * size + x) * 4;
      if (r >= 1.0) {
        data[offset] = 0;
        data[offset + 1] = 0;
        data[offset + 2] = 0;
        data[offset + 3] = 0;
        continue;
      }

      const angle = Math.atan2(ny, nx);
      const noise = Math.sin(angle * 7 + r * 15) * 0.18 + Math.cos(angle * 13 - r * 22) * 0.12;
      const falloff = Math.max(0, 1 - (r + noise));
      const core = Math.max(0, 1 - r * 1.6);

      data[offset] = Math.round(210 + 45 * core);
      data[offset + 1] = Math.round(235 + 20 * core);
      data[offset + 2] = 255;
      data[offset + 3] = Math.round(falloff * falloff * (0.7 + 0.3 * core) * 255);
    }
  }

  context.putImageData(pixels, 0, 0);
  texture.update();
  return texture;
}

/**
 * Manages realistic visual effects, physics debris, shockwaves, craters,
 * and persistent damage for cruise missile impacts on water, land, buildings, and radars.
 */
export class MissileImpactEffects {
  private readonly activeImpacts: ActiveImpact[] = [];
  private readonly persistentCraters: Mesh[] = [];
  private readonly persistentCraterMats: StandardMaterial[] = [];
  private readonly smokeTexture: DynamicTexture;
  private readonly fireTexture: DynamicTexture;
  private readonly waterTexture: DynamicTexture;
  private readonly debrisMatRock: StandardMaterial;
  private readonly debrisMatConcrete: StandardMaterial;
  private readonly debrisMatMetal: StandardMaterial;
  private readonly ownSmokeTexture: boolean;
  private readonly ownFireTexture: boolean;
  private readonly scene: Scene;
  private readonly destroyedTargets = new Set<string>();

  constructor(
    scene: Scene,
    sharedSmokeTexture?: DynamicTexture,
    sharedFireTexture?: DynamicTexture,
  ) {
    this.scene = scene;
    if (sharedSmokeTexture) {
      this.smokeTexture = sharedSmokeTexture;
      this.ownSmokeTexture = false;
    } else {
      this.smokeTexture = createWeaponSmokeTexture(scene, "impact-system-smoke-tex");
      this.ownSmokeTexture = true;
    }

    if (sharedFireTexture) {
      this.fireTexture = sharedFireTexture;
      this.ownFireTexture = false;
    } else {
      this.fireTexture = createWeaponFireTexture(scene, "impact-system-fire-tex");
      this.ownFireTexture = true;
    }

    this.waterTexture = createWaterSprayTexture(scene, "impact-system-water-tex");

    this.debrisMatRock = new StandardMaterial("debris-mat-rock", scene);
    this.debrisMatRock.diffuseColor = new Color3(0.38, 0.34, 0.28);
    this.debrisMatRock.specularColor = new Color3(0.04, 0.04, 0.03);

    this.debrisMatConcrete = new StandardMaterial("debris-mat-concrete", scene);
    this.debrisMatConcrete.diffuseColor = new Color3(0.68, 0.67, 0.64);
    this.debrisMatConcrete.specularColor = new Color3(0.08, 0.08, 0.08);

    this.debrisMatMetal = new StandardMaterial("debris-mat-metal", scene);
    this.debrisMatMetal.diffuseColor = new Color3(0.22, 0.24, 0.22);
    this.debrisMatMetal.specularColor = new Color3(0.65, 0.65, 0.65);
  }

  get destroyedTargetIds(): ReadonlySet<string> {
    return this.destroyedTargets;
  }

  triggerImpact(position: Vector3, onClassified?: (details: ImpactDetails) => void): ImpactDetails {
    const details = classifyMissileImpact(position);
    onClassified?.(details);

    if (details.targetId) {
      this.destroyedTargets.add(details.targetId);
      this.applyTargetDamage(details.targetId, position);
    }

    switch (details.medium) {
      case "water":
        this.createWaterImpact(details);
        break;
      case "land":
        this.createLandImpact(details);
        break;
      case "building":
        this.createBuildingImpact(details);
        break;
      case "radar":
        this.createRadarImpact(details);
        break;
    }

    return details;
  }

  update(deltaSeconds: number): void {
    const dt = Math.max(0, Math.min(0.1, deltaSeconds));
    const lighting = getSceneLighting(this.scene);
    const isNight = lighting.night > 0.05;

    for (let i = this.activeImpacts.length - 1; i >= 0; i--) {
      const impact = this.activeImpacts[i];
      impact.age += dt;
      const age = impact.age;

      for (const debris of impact.debris) {
        debris.velocity.y -= 18.0 * dt;
        debris.mesh.position.addInPlace(debris.velocity.scale(dt));
        debris.mesh.rotate(debris.rotationAxis, debris.rotationSpeed * dt);

        if (debris.mesh.position.y <= debris.groundY + 0.2) {
          if (debris.bounces < 2) {
            debris.bounces++;
            debris.velocity.y = Math.abs(debris.velocity.y) * 0.32;
            debris.velocity.x *= 0.55;
            debris.velocity.z *= 0.55;
            debris.mesh.position.y = debris.groundY + 0.2;
          } else {
            debris.velocity.set(0, 0, 0);
            debris.mesh.position.y = debris.groundY + 0.15;
          }
        }
      }

      if (impact.medium === "water") {
        this.updateWaterImpact(impact, dt, lighting, isNight);
      } else if (impact.medium === "land") {
        this.updateLandImpact(impact, dt, lighting, isNight);
      } else if (impact.medium === "building") {
        this.updateBuildingImpact(impact, dt, lighting, isNight);
      } else if (impact.medium === "radar") {
        this.updateRadarImpact(impact, dt, lighting, isNight);
      }

      if (age >= impact.maxAge) {
        this.disposeImpact(impact);
        this.activeImpacts.splice(i, 1);
      }
    }
  }

  dispose(): void {
    for (const impact of this.activeImpacts) {
      this.disposeImpact(impact);
    }
    this.activeImpacts.length = 0;

    for (const crater of this.persistentCraters) {
      crater.dispose();
    }
    this.persistentCraters.length = 0;

    for (const mat of this.persistentCraterMats) {
      mat.dispose();
    }
    this.persistentCraterMats.length = 0;

    if (this.ownSmokeTexture) this.smokeTexture.dispose();
    if (this.ownFireTexture) this.fireTexture.dispose();
    this.waterTexture.dispose();
    this.debrisMatRock.dispose();
    this.debrisMatConcrete.dispose();
    this.debrisMatMetal.dispose();
    this.destroyedTargets.clear();
  }

  private createWaterImpact(details: ImpactDetails): void {
    const pos = details.position;
    const meshes: Mesh[] = [];
    const materials: StandardMaterial[] = [];
    const particles: ParticleSystem[] = [];

    const geyserMat = new StandardMaterial("water-geyser-mat", this.scene);
    geyserMat.diffuseTexture = this.waterTexture;
    geyserMat.emissiveTexture = this.waterTexture;
    geyserMat.diffuseColor = new Color3(0.9, 0.98, 1.0);
    geyserMat.emissiveColor = new Color3(0.4, 0.8, 1.0);
    geyserMat.alpha = 0.92;
    geyserMat.alphaMode = Constants.ALPHA_ADD;
    geyserMat.disableDepthWrite = true;
    geyserMat.backFaceCulling = false;
    materials.push(geyserMat);

    const geyserSpout = CreateCylinder("missile-water-geyser-spire", {
      diameterTop: 1.5,
      diameterBottom: 16,
      height: 42,
      tessellation: 18,
    }, this.scene);
    geyserSpout.material = geyserMat;
    geyserSpout.position.copyFrom(pos).addInPlaceFromFloats(0, 21, 0);
    geyserSpout.scaling.set(0.1, 0.05, 0.1);
    geyserSpout.isPickable = false;
    meshes.push(geyserSpout);

    const foamRingMat = new StandardMaterial("water-foam-ring-mat", this.scene);
    foamRingMat.diffuseTexture = this.waterTexture;
    foamRingMat.emissiveColor = new Color3(0.65, 0.92, 1.0);
    foamRingMat.alpha = 0.85;
    foamRingMat.alphaMode = Constants.ALPHA_ADD;
    foamRingMat.disableDepthWrite = true;
    materials.push(foamRingMat);

    const foamRing = CreateDisc("missile-water-foam-ring", { radius: 6, tessellation: 36 }, this.scene);
    foamRing.material = foamRingMat;
    foamRing.position.copyFrom(pos).addInPlaceFromFloats(0, 0.25, 0);
    foamRing.rotation.x = Math.PI / 2;
    foamRing.isPickable = false;
    meshes.push(foamRing);

    const light = new PointLight("water-impact-flash", pos.add(new Vector3(0, 1.5, 0)), this.scene);
    light.diffuse = new Color3(0.35, 0.85, 1.0);
    light.specular = new Color3(0.6, 0.95, 1.0);
    light.range = 140;
    light.intensity = 32;

    const geyserParticles = new ParticleSystem("water-geyser-droplets", 350, this.scene);
    geyserParticles.particleTexture = this.waterTexture;
    geyserParticles.emitter = pos.clone();
    geyserParticles.minEmitBox = new Vector3(-3, 0, -3);
    geyserParticles.maxEmitBox = new Vector3(3, 1, 3);
    geyserParticles.color1 = new Color4(0.95, 0.98, 1.0, 0.95);
    geyserParticles.color2 = new Color4(0.75, 0.90, 0.98, 0.8);
    geyserParticles.colorDead = new Color4(0.85, 0.95, 1.0, 0.0);
    geyserParticles.minSize = 3.2;
    geyserParticles.maxSize = 8.5;
    geyserParticles.minLifeTime = 2.2;
    geyserParticles.maxLifeTime = 3.6;
    geyserParticles.emitRate = 450;
    geyserParticles.direction1 = new Vector3(-0.15, 1.0, -0.15);
    geyserParticles.direction2 = new Vector3(0.15, 1.0, 0.15);
    geyserParticles.minEmitPower = 34;
    geyserParticles.maxEmitPower = 48;
    geyserParticles.gravity = new Vector3(0, -22, 0);
    geyserParticles.targetStopDuration = 0.5;
    configureWeaponParticles(geyserParticles, this.scene, ParticleSystem.BLENDMODE_ADD);
    geyserParticles.start();
    particles.push(geyserParticles);

    const surgeParticles = new ParticleSystem("water-base-surge", 220, this.scene);
    surgeParticles.particleTexture = this.waterTexture;
    surgeParticles.emitter = pos.clone();
    surgeParticles.minEmitBox = new Vector3(-2, 0.2, -2);
    surgeParticles.maxEmitBox = new Vector3(2, 1.2, 2);
    surgeParticles.color1 = new Color4(0.92, 0.98, 1.0, 0.9);
    surgeParticles.color2 = new Color4(0.8, 0.94, 1.0, 0.7);
    surgeParticles.colorDead = new Color4(0.88, 0.96, 1.0, 0.0);
    surgeParticles.minSize = 4.0;
    surgeParticles.maxSize = 9.5;
    surgeParticles.minLifeTime = 1.4;
    surgeParticles.maxLifeTime = 2.4;
    surgeParticles.emitRate = 400;
    surgeParticles.minEmitPower = 18;
    surgeParticles.maxEmitPower = 28;
    surgeParticles.gravity = new Vector3(0, -3.5, 0);
    surgeParticles.targetStopDuration = 0.45;
    configureWeaponParticles(surgeParticles, this.scene, ParticleSystem.BLENDMODE_ADD);
    surgeParticles.start();
    particles.push(surgeParticles);

    this.activeImpacts.push({
      medium: "water",
      position: pos.clone(),
      targetName: details.targetName,
      groundY: details.groundY,
      age: 0,
      maxAge: 6.0,
      meshes,
      materials,
      particles,
      light,
      debris: [],
      geyserSpout,
      geyserMat,
      foamRing,
      foamRingMat,
    });
  }

  private updateWaterImpact(impact: ActiveImpact, _dt: number, lighting: ReturnType<typeof getSceneLighting>, _isNight: boolean): void {
    const age = impact.age;

    if (impact.geyserSpout && impact.geyserMat) {
      const riseProgress = Math.min(1.0, age / 0.38);
      const fadeProgress = Math.max(0, 1.0 - (age - 0.35) / 1.5);
      impact.geyserSpout.scaling.set(1.0 + riseProgress * 0.4, riseProgress, 1.0 + riseProgress * 0.4);
      impact.geyserMat.alpha = fadeProgress * 0.92;
    }

    if (impact.foamRing && impact.foamRingMat) {
      const ringProgress = Math.min(1.0, age / 5.2);
      const ringScale = 1.0 + ringProgress * 5.8;
      const ringFade = Math.max(0, 1.0 - ringProgress);
      impact.foamRing.scaling.set(ringScale, ringScale, 1.0);
      impact.foamRingMat.alpha = ringFade * 0.85;
    }

    if (impact.light) {
      if (age < 0.5) {
        const fade = 1.0 - age / 0.5;
        impact.light.intensity = 32 * fade;
        lighting.addGlow(impact.position, 0.4, 0.85, 1.0, 26 * fade, 130);
      } else {
        impact.light.intensity = 0;
      }
    }
  }

  private createLandImpact(details: ImpactDetails): void {
    const pos = details.position;
    const meshes: Mesh[] = [];
    const materials: StandardMaterial[] = [];
    const particles: ParticleSystem[] = [];
    const debris: PhysicalDebris[] = [];

    const fireballMat = new StandardMaterial("land-fireball-mat", this.scene);
    fireballMat.diffuseTexture = this.fireTexture;
    fireballMat.emissiveTexture = this.fireTexture;
    fireballMat.useAlphaFromDiffuseTexture = true;
    fireballMat.alphaMode = Constants.ALPHA_ADD;
    fireballMat.disableDepthWrite = true;
    fireballMat.emissiveColor = new Color3(11, 5.5, 1.0);
    fireballMat.alpha = 0.95;
    materials.push(fireballMat);

    const fireball = CreateSphere("missile-land-fireball", { diameter: 22, segments: 16 }, this.scene);
    fireball.material = fireballMat;
    fireball.position.copyFrom(pos).addInPlaceFromFloats(0, 2, 0);
    fireball.isPickable = false;
    meshes.push(fireball);

    const shockwaveMat = new StandardMaterial("land-shockwave-mat", this.scene);
    shockwaveMat.diffuseTexture = this.fireTexture;
    shockwaveMat.emissiveTexture = this.fireTexture;
    shockwaveMat.alphaMode = Constants.ALPHA_ADD;
    shockwaveMat.disableDepthWrite = true;
    shockwaveMat.emissiveColor = new Color3(7.5, 4.2, 1.5);
    shockwaveMat.alpha = 0.88;
    materials.push(shockwaveMat);

    const shockwave = CreateTorus("land-shockwave-ring", { diameter: 18, thickness: 1.8, tessellation: 32 }, this.scene);
    shockwave.material = shockwaveMat;
    shockwave.position.copyFrom(pos).addInPlaceFromFloats(0, 0.8, 0);
    shockwave.scaling.y = 0.45;
    shockwave.isPickable = false;
    meshes.push(shockwave);

    const light = new PointLight("land-impact-flash", pos.add(new Vector3(0, 3, 0)), this.scene);
    light.diffuse = new Color3(1.0, 0.62, 0.18);
    light.specular = new Color3(1.0, 0.78, 0.4);
    light.range = 160;
    light.intensity = 36;

    for (let i = 0; i < 14; i++) {
      const angle = Math.random() * Math.PI * 2;
      const horizSpeed = 16 + Math.random() * 26;
      const vertSpeed = 14 + Math.random() * 24;
      const size = 0.5 + Math.random() * 0.9;

      const rock = CreateBox(`ejecta-rock-${i}`, { width: size, height: size * 0.8, depth: size * 1.1 }, this.scene);
      rock.material = this.debrisMatRock;
      rock.position.copyFrom(pos).addInPlaceFromFloats(0, 1.2, 0);
      rock.isPickable = false;
      meshes.push(rock);

      debris.push({
        mesh: rock,
        velocity: new Vector3(Math.cos(angle) * horizSpeed, vertSpeed, Math.sin(angle) * horizSpeed),
        rotationAxis: new Vector3(Math.random(), Math.random(), Math.random()).normalize(),
        rotationSpeed: 3 + Math.random() * 8,
        groundY: details.groundY,
        bounces: 0,
      });
    }

    const dustParticles = new ParticleSystem("land-dust-mushroom", 320, this.scene);
    dustParticles.particleTexture = this.smokeTexture;
    dustParticles.emitter = pos.clone();
    dustParticles.minEmitBox = new Vector3(-3, 0.5, -3);
    dustParticles.maxEmitBox = new Vector3(3, 2.5, 3);
    dustParticles.color1 = new Color4(0.28, 0.23, 0.18, 0.95);
    dustParticles.color2 = new Color4(0.18, 0.16, 0.14, 0.85);
    dustParticles.colorDead = new Color4(0.24, 0.21, 0.18, 0.0);
    dustParticles.minSize = 4.5;
    dustParticles.maxSize = 12.0;
    dustParticles.minLifeTime = 5.0;
    dustParticles.maxLifeTime = 8.5;
    dustParticles.emitRate = 350;
    dustParticles.direction1 = new Vector3(-0.4, 1.0, -0.4);
    dustParticles.direction2 = new Vector3(0.4, 1.0, 0.4);
    dustParticles.minEmitPower = 12;
    dustParticles.maxEmitPower = 28;
    dustParticles.gravity = new Vector3(WIND.x * 0.4, 0.8, WIND.z * 0.4);
    dustParticles.targetStopDuration = 0.6;
    configureWeaponParticles(dustParticles, this.scene, ParticleSystem.BLENDMODE_STANDARD);
    dustParticles.start();
    particles.push(dustParticles);

    const emberParticles = new ParticleSystem("land-smolder-embers", 80, this.scene);
    emberParticles.particleTexture = this.fireTexture;
    emberParticles.emitter = pos.clone();
    emberParticles.minEmitBox = new Vector3(-4, 0.2, -4);
    emberParticles.maxEmitBox = new Vector3(4, 0.8, 4);
    emberParticles.color1 = new Color4(1.0, 0.55, 0.12, 1.0);
    emberParticles.color2 = new Color4(1.0, 0.25, 0.04, 0.8);
    emberParticles.colorDead = new Color4(0.4, 0.1, 0.0, 0.0);
    emberParticles.minSize = 0.4;
    emberParticles.maxSize = 1.2;
    emberParticles.minLifeTime = 1.8;
    emberParticles.maxLifeTime = 4.0;
    emberParticles.emitRate = 18;
    emberParticles.minEmitPower = 1.5;
    emberParticles.maxEmitPower = 5.0;
    emberParticles.gravity = new Vector3(0, 1.5, 0);
    emberParticles.targetStopDuration = 6.0;
    configureWeaponParticles(emberParticles, this.scene, ParticleSystem.BLENDMODE_ADD);
    emberParticles.start();
    particles.push(emberParticles);

    this.createPersistentCrater(pos, details.groundY, 14);

    this.activeImpacts.push({
      medium: "land",
      position: pos.clone(),
      targetName: details.targetName,
      groundY: details.groundY,
      age: 0,
      maxAge: 9.0,
      meshes,
      materials,
      particles,
      light,
      debris,
      fireball,
      fireballMat,
      shockwave,
      shockwaveMat,
    });
  }

  private updateLandImpact(impact: ActiveImpact, _dt: number, lighting: ReturnType<typeof getSceneLighting>, _isNight: boolean): void {
    const age = impact.age;

    if (impact.fireball && impact.fireballMat) {
      const fireProgress = Math.min(1.0, age / 0.28);
      const fireFade = Math.max(0, 1.0 - (age - 0.1) / 0.8);
      const fireScale = 1.0 + fireProgress * 3.5;
      impact.fireball.scaling.set(fireScale, fireScale * 1.15, fireScale);
      impact.fireballMat.alpha = fireFade * 0.95;
    }

    if (impact.shockwave && impact.shockwaveMat) {
      const shockProgress = Math.min(1.0, age / 0.72);
      const shockScale = 1.0 + shockProgress * 4.2;
      const shockFade = Math.max(0, 1.0 - shockProgress);
      impact.shockwave.scaling.set(shockScale, 0.4, shockScale);
      impact.shockwaveMat.alpha = shockFade * 0.85;
    }

    if (impact.light) {
      if (age < 0.45) {
        const fade = 1.0 - age / 0.45;
        impact.light.intensity = 36 * fade;
        lighting.addGlow(impact.position, 1.0, 0.62, 0.18, 30 * fade, 150);
      } else if (age < 6.0) {
        const flicker = 1.0 + 0.2 * Math.sin(age * 18);
        const smolderFade = (1.0 - age / 6.0) * 2.5 * flicker;
        impact.light.intensity = smolderFade;
        lighting.addGlow(impact.position, 1.0, 0.45, 0.1, smolderFade * 0.8, 45);
      } else {
        impact.light.intensity = 0;
      }
    }
  }

  private createBuildingImpact(details: ImpactDetails): void {
    const pos = details.position;
    const meshes: Mesh[] = [];
    const materials: StandardMaterial[] = [];
    const particles: ParticleSystem[] = [];
    const debris: PhysicalDebris[] = [];

    const fireballMat = new StandardMaterial("building-fireball-mat", this.scene);
    fireballMat.diffuseTexture = this.fireTexture;
    fireballMat.emissiveTexture = this.fireTexture;
    fireballMat.alphaMode = Constants.ALPHA_ADD;
    fireballMat.disableDepthWrite = true;
    fireballMat.emissiveColor = new Color3(12, 6.5, 1.8);
    fireballMat.alpha = 0.96;
    materials.push(fireballMat);

    const fireball = CreateSphere("missile-building-fireball", { diameter: 24, segments: 16 }, this.scene);
    fireball.material = fireballMat;
    fireball.position.copyFrom(pos).addInPlaceFromFloats(0, 4, 0);
    fireball.isPickable = false;
    meshes.push(fireball);

    const shockwaveMat = new StandardMaterial("building-shockwave-mat", this.scene);
    shockwaveMat.diffuseTexture = this.fireTexture;
    shockwaveMat.emissiveTexture = this.fireTexture;
    shockwaveMat.alphaMode = Constants.ALPHA_ADD;
    shockwaveMat.disableDepthWrite = true;
    shockwaveMat.emissiveColor = new Color3(8.5, 4.8, 1.6);
    shockwaveMat.alpha = 0.88;
    materials.push(shockwaveMat);

    const shockwave = CreateTorus("building-shockwave-ring", { diameter: 20, thickness: 2.0, tessellation: 32 }, this.scene);
    shockwave.material = shockwaveMat;
    shockwave.position.copyFrom(pos).addInPlaceFromFloats(0, 2, 0);
    shockwave.isPickable = false;
    meshes.push(shockwave);

    const light = new PointLight("building-impact-flash", pos.add(new Vector3(0, 5, 0)), this.scene);
    light.diffuse = new Color3(1.0, 0.72, 0.25);
    light.specular = new Color3(1.0, 0.85, 0.5);
    light.range = 160;
    light.intensity = 38;

    for (let i = 0; i < 18; i++) {
      const angle = Math.random() * Math.PI * 2;
      const horizSpeed = 14 + Math.random() * 24;
      const vertSpeed = 12 + Math.random() * 22;
      const width = 0.8 + Math.random() * 1.4;
      const height = 0.4 + Math.random() * 0.8;
      const depth = 0.6 + Math.random() * 1.2;

      const chunk = CreateBox(`building-rubble-${i}`, { width, height, depth }, this.scene);
      chunk.material = this.debrisMatConcrete;
      chunk.position.copyFrom(pos).addInPlaceFromFloats(0, 3, 0);
      chunk.isPickable = false;
      meshes.push(chunk);

      debris.push({
        mesh: chunk,
        velocity: new Vector3(Math.cos(angle) * horizSpeed, vertSpeed, Math.sin(angle) * horizSpeed),
        rotationAxis: new Vector3(Math.random(), Math.random(), Math.random()).normalize(),
        rotationSpeed: 2.5 + Math.random() * 7,
        groundY: details.groundY,
        bounces: 0,
      });
    }

    const concreteDust = new ParticleSystem("building-concrete-powder", 280, this.scene);
    concreteDust.particleTexture = this.smokeTexture;
    concreteDust.emitter = pos.clone();
    concreteDust.minEmitBox = new Vector3(-4, 1, -4);
    concreteDust.maxEmitBox = new Vector3(4, 5, 4);
    concreteDust.color1 = new Color4(0.72, 0.70, 0.66, 0.94);
    concreteDust.color2 = new Color4(0.55, 0.53, 0.49, 0.82);
    concreteDust.colorDead = new Color4(0.62, 0.60, 0.56, 0.0);
    concreteDust.minSize = 4.2;
    concreteDust.maxSize = 11.5;
    concreteDust.minLifeTime = 4.5;
    concreteDust.maxLifeTime = 8.0;
    concreteDust.emitRate = 320;
    concreteDust.minEmitPower = 14;
    concreteDust.maxEmitPower = 28;
    concreteDust.gravity = new Vector3(WIND.x * 0.35, 0.5, WIND.z * 0.35);
    concreteDust.targetStopDuration = 0.65;
    configureWeaponParticles(concreteDust, this.scene, ParticleSystem.BLENDMODE_STANDARD);
    concreteDust.start();
    particles.push(concreteDust);

    const structSmoke = new ParticleSystem("building-persistent-smoke", 260, this.scene);
    structSmoke.particleTexture = this.smokeTexture;
    structSmoke.emitter = pos.clone().addInPlaceFromFloats(0, 3, 0);
    structSmoke.minEmitBox = new Vector3(-2, 0, -2);
    structSmoke.maxEmitBox = new Vector3(2, 2, 2);
    structSmoke.color1 = new Color4(0.12, 0.12, 0.12, 0.95);
    structSmoke.color2 = new Color4(0.20, 0.19, 0.18, 0.85);
    structSmoke.colorDead = new Color4(0.18, 0.18, 0.18, 0.0);
    structSmoke.minSize = 5.0;
    structSmoke.maxSize = 14.0;
    structSmoke.minLifeTime = 5.5;
    structSmoke.maxLifeTime = 9.0;
    structSmoke.emitRate = 22;
    structSmoke.minEmitPower = 4.0;
    structSmoke.maxEmitPower = 9.0;
    structSmoke.gravity = new Vector3(WIND.x * 0.5, 3.2, WIND.z * 0.5);
    structSmoke.targetStopDuration = 22.0;
    configureWeaponParticles(structSmoke, this.scene, ParticleSystem.BLENDMODE_STANDARD);
    structSmoke.start();
    particles.push(structSmoke);

    const flameParticles = new ParticleSystem("building-breach-fire", 120, this.scene);
    flameParticles.particleTexture = this.fireTexture;
    flameParticles.emitter = pos.clone().addInPlaceFromFloats(0, 1.5, 0);
    flameParticles.minEmitBox = new Vector3(-3, 0, -3);
    flameParticles.maxEmitBox = new Vector3(3, 1.5, 3);
    flameParticles.color1 = new Color4(1.0, 0.65, 0.15, 1.0);
    flameParticles.color2 = new Color4(1.0, 0.32, 0.05, 0.85);
    flameParticles.colorDead = new Color4(0.5, 0.12, 0.0, 0.0);
    flameParticles.minSize = 2.0;
    flameParticles.maxSize = 5.0;
    flameParticles.minLifeTime = 0.8;
    flameParticles.maxLifeTime = 1.8;
    flameParticles.emitRate = 30;
    flameParticles.minEmitPower = 2.0;
    flameParticles.maxEmitPower = 6.0;
    flameParticles.gravity = new Vector3(0, 2.5, 0);
    flameParticles.targetStopDuration = 18.0;
    configureWeaponParticles(flameParticles, this.scene, ParticleSystem.BLENDMODE_ADD);
    flameParticles.start();
    particles.push(flameParticles);

    this.createPersistentCrater(pos, details.groundY, 18);

    this.activeImpacts.push({
      medium: "building",
      position: pos.clone(),
      targetName: details.targetName,
      groundY: details.groundY,
      age: 0,
      maxAge: 25.0,
      meshes,
      materials,
      particles,
      light,
      debris,
      fireball,
      fireballMat,
      shockwave,
      shockwaveMat,
    });
  }

  private updateBuildingImpact(impact: ActiveImpact, _dt: number, lighting: ReturnType<typeof getSceneLighting>, _isNight: boolean): void {
    const age = impact.age;

    if (impact.fireball && impact.fireballMat) {
      const fireProgress = Math.min(1.0, age / 0.32);
      const fireFade = Math.max(0, 1.0 - (age - 0.12) / 0.9);
      const fireScale = 1.0 + fireProgress * 3.8;
      impact.fireball.scaling.set(fireScale, fireScale * 1.25, fireScale);
      impact.fireballMat.alpha = fireFade * 0.96;
    }

    if (impact.shockwave && impact.shockwaveMat) {
      const shockProgress = Math.min(1.0, age / 0.75);
      const shockScale = 1.0 + shockProgress * 4.5;
      const shockFade = Math.max(0, 1.0 - shockProgress);
      impact.shockwave.scaling.set(shockScale, 0.5, shockScale);
      impact.shockwaveMat.alpha = shockFade * 0.88;
    }

    if (impact.light) {
      if (age < 0.5) {
        const fade = 1.0 - age / 0.5;
        impact.light.intensity = 38 * fade;
        lighting.addGlow(impact.position, 1.0, 0.72, 0.25, 34 * fade, 160);
      } else if (age < 18.0) {
        const flicker = 1.0 + 0.25 * Math.sin(age * 22) + 0.15 * Math.sin(age * 47);
        const fireFade = (1.0 - age / 18.0) * 4.2 * flicker;
        impact.light.intensity = fireFade;
        lighting.addGlow(impact.position, 1.0, 0.5, 0.12, fireFade * 1.1, 55);
      } else {
        impact.light.intensity = 0;
      }
    }
  }

  private createRadarImpact(details: ImpactDetails): void {
    const pos = details.position;
    const meshes: Mesh[] = [];
    const materials: StandardMaterial[] = [];
    const particles: ParticleSystem[] = [];
    const debris: PhysicalDebris[] = [];

    const fireballMat = new StandardMaterial("radar-fireball-mat", this.scene);
    fireballMat.diffuseTexture = this.fireTexture;
    fireballMat.emissiveTexture = this.fireTexture;
    fireballMat.alphaMode = Constants.ALPHA_ADD;
    fireballMat.disableDepthWrite = true;
    fireballMat.emissiveColor = new Color3(14, 7.5, 2.2);
    fireballMat.alpha = 0.98;
    materials.push(fireballMat);

    const fireball = CreateSphere("missile-radar-fireball", { diameter: 22, segments: 16 }, this.scene);
    fireball.material = fireballMat;
    fireball.position.copyFrom(pos).addInPlaceFromFloats(0, 3, 0);
    fireball.isPickable = false;
    meshes.push(fireball);

    const secondaryFlareMat = new StandardMaterial("radar-secondary-flare-mat", this.scene);
    secondaryFlareMat.diffuseTexture = this.fireTexture;
    secondaryFlareMat.emissiveTexture = this.fireTexture;
    secondaryFlareMat.alphaMode = Constants.ALPHA_ADD;
    secondaryFlareMat.disableDepthWrite = true;
    secondaryFlareMat.emissiveColor = new Color3(15, 9.0, 2.5);
    secondaryFlareMat.alpha = 0;
    materials.push(secondaryFlareMat);

    const secondaryFlare = CreateSphere("radar-fuel-flare", { diameter: 18, segments: 16 }, this.scene);
    secondaryFlare.material = secondaryFlareMat;
    secondaryFlare.position.copyFrom(pos).addInPlaceFromFloats(1.5, 3.5, 0.8);
    secondaryFlare.isPickable = false;
    meshes.push(secondaryFlare);

    const shockwaveMat = new StandardMaterial("radar-shockwave-mat", this.scene);
    shockwaveMat.diffuseTexture = this.fireTexture;
    shockwaveMat.emissiveTexture = this.fireTexture;
    shockwaveMat.alphaMode = Constants.ALPHA_ADD;
    shockwaveMat.disableDepthWrite = true;
    shockwaveMat.emissiveColor = new Color3(9, 5.5, 2.0);
    shockwaveMat.alpha = 0.9;
    materials.push(shockwaveMat);

    const shockwave = CreateTorus("radar-shockwave-ring", { diameter: 20, thickness: 2.2, tessellation: 32 }, this.scene);
    shockwave.material = shockwaveMat;
    shockwave.position.copyFrom(pos).addInPlaceFromFloats(0, 1.2, 0);
    shockwave.isPickable = false;
    meshes.push(shockwave);

    const light = new PointLight("radar-impact-flash", pos.add(new Vector3(0, 4, 0)), this.scene);
    light.diffuse = new Color3(1.0, 0.82, 0.35);
    light.specular = new Color3(1.0, 0.92, 0.6);
    light.range = 160;
    light.intensity = 42;

    for (let i = 0; i < 16; i++) {
      const angle = Math.random() * Math.PI * 2;
      const horizSpeed = 18 + Math.random() * 32;
      const vertSpeed = 15 + Math.random() * 26;
      const size = 0.4 + Math.random() * 0.7;

      const piece = CreateBox(`shrapnel-plate-${i}`, { width: size * 1.6, height: 0.12, depth: size }, this.scene);
      piece.material = this.debrisMatMetal;
      piece.position.copyFrom(pos).addInPlaceFromFloats(0, 2.5, 0);
      piece.isPickable = false;
      meshes.push(piece);

      debris.push({
        mesh: piece,
        velocity: new Vector3(Math.cos(angle) * horizSpeed, vertSpeed, Math.sin(angle) * horizSpeed),
        rotationAxis: new Vector3(Math.random(), Math.random(), Math.random()).normalize(),
        rotationSpeed: 6 + Math.random() * 14,
        groundY: details.groundY,
        bounces: 0,
      });
    }

    const sparks = new ParticleSystem("radar-metal-sparks", 220, this.scene);
    sparks.particleTexture = this.fireTexture;
    sparks.emitter = pos.clone().addInPlaceFromFloats(0, 2, 0);
    sparks.minEmitBox = new Vector3(-1, 0, -1);
    sparks.maxEmitBox = new Vector3(1, 1, 1);
    sparks.color1 = new Color4(1.0, 0.95, 0.75, 1.0);
    sparks.color2 = new Color4(1.0, 0.65, 0.15, 0.9);
    sparks.colorDead = new Color4(0.8, 0.2, 0.0, 0.0);
    sparks.minSize = 0.3;
    sparks.maxSize = 0.9;
    sparks.minLifeTime = 1.0;
    sparks.maxLifeTime = 2.4;
    sparks.emitRate = 400;
    sparks.minEmitPower = 22;
    sparks.maxEmitPower = 44;
    sparks.gravity = new Vector3(0, -14, 0);
    sparks.targetStopDuration = 0.4;
    configureWeaponParticles(sparks, this.scene, ParticleSystem.BLENDMODE_ADD);
    sparks.start();
    particles.push(sparks);

    const dieselSmoke = new ParticleSystem("radar-diesel-fire-smoke", 320, this.scene);
    dieselSmoke.particleTexture = this.smokeTexture;
    dieselSmoke.emitter = pos.clone().addInPlaceFromFloats(0, 2, 0);
    dieselSmoke.minEmitBox = new Vector3(-2, 0, -2);
    dieselSmoke.maxEmitBox = new Vector3(2, 2, 2);
    dieselSmoke.color1 = new Color4(0.08, 0.08, 0.08, 0.98);
    dieselSmoke.color2 = new Color4(0.16, 0.15, 0.14, 0.9);
    dieselSmoke.colorDead = new Color4(0.15, 0.15, 0.15, 0.0);
    dieselSmoke.minSize = 4.5;
    dieselSmoke.maxSize = 13.0;
    dieselSmoke.minLifeTime = 6.0;
    dieselSmoke.maxLifeTime = 10.0;
    dieselSmoke.emitRate = 24;
    dieselSmoke.minEmitPower = 5.0;
    dieselSmoke.maxEmitPower = 11.0;
    dieselSmoke.gravity = new Vector3(WIND.x * 0.55, 3.8, WIND.z * 0.55);
    dieselSmoke.targetStopDuration = 26.0;
    configureWeaponParticles(dieselSmoke, this.scene, ParticleSystem.BLENDMODE_STANDARD);
    dieselSmoke.start();
    particles.push(dieselSmoke);

    const vehicleFlames = new ParticleSystem("radar-vehicle-flames", 140, this.scene);
    vehicleFlames.particleTexture = this.fireTexture;
    vehicleFlames.emitter = pos.clone().addInPlaceFromFloats(0, 1.2, 0);
    vehicleFlames.minEmitBox = new Vector3(-2.5, 0, -2.5);
    vehicleFlames.maxEmitBox = new Vector3(2.5, 1.5, 2.5);
    vehicleFlames.color1 = new Color4(1.0, 0.82, 0.25, 1.0);
    vehicleFlames.color2 = new Color4(1.0, 0.42, 0.08, 0.85);
    vehicleFlames.colorDead = new Color4(0.6, 0.15, 0.0, 0.0);
    vehicleFlames.minSize = 2.2;
    vehicleFlames.maxSize = 5.5;
    vehicleFlames.minLifeTime = 0.9;
    vehicleFlames.maxLifeTime = 2.0;
    vehicleFlames.emitRate = 34;
    vehicleFlames.minEmitPower = 2.5;
    vehicleFlames.maxEmitPower = 6.5;
    vehicleFlames.gravity = new Vector3(0, 3.0, 0);
    vehicleFlames.targetStopDuration = 20.0;
    configureWeaponParticles(vehicleFlames, this.scene, ParticleSystem.BLENDMODE_ADD);
    vehicleFlames.start();
    particles.push(vehicleFlames);

    this.createPersistentCrater(pos, details.groundY, 16);

    this.activeImpacts.push({
      medium: "radar",
      position: pos.clone(),
      targetName: details.targetName,
      groundY: details.groundY,
      age: 0,
      maxAge: 30.0,
      meshes,
      materials,
      particles,
      light,
      debris,
      fireball,
      fireballMat,
      shockwave,
      shockwaveMat,
      secondaryFlare,
      secondaryFlareMat,
    });
  }

  private updateRadarImpact(impact: ActiveImpact, _dt: number, lighting: ReturnType<typeof getSceneLighting>, _isNight: boolean): void {
    const age = impact.age;

    if (impact.fireball && impact.fireballMat) {
      const fireProgress = Math.min(1.0, age / 0.3);
      const fireFade = Math.max(0, 1.0 - (age - 0.1) / 0.85);
      const fireScale = 1.0 + fireProgress * 3.6;
      impact.fireball.scaling.set(fireScale, fireScale * 1.2, fireScale);
      impact.fireballMat.alpha = fireFade * 0.98;
    }

    if (impact.secondaryFlare && impact.secondaryFlareMat) {
      if (age >= 0.10 && age <= 1.2) {
        const flareAge = age - 0.10;
        const flareProgress = Math.min(1.0, flareAge / 0.25);
        const flareFade = Math.max(0, 1.0 - (flareAge - 0.15) / 0.7);
        const flareScale = 1.0 + flareProgress * 3.2;
        impact.secondaryFlare.scaling.set(flareScale, flareScale * 1.3, flareScale);
        impact.secondaryFlareMat.alpha = flareFade * 0.95;
      } else {
        impact.secondaryFlareMat.alpha = 0;
      }
    }

    if (impact.shockwave && impact.shockwaveMat) {
      const shockProgress = Math.min(1.0, age / 0.78);
      const shockScale = 1.0 + shockProgress * 4.6;
      const shockFade = Math.max(0, 1.0 - shockProgress);
      impact.shockwave.scaling.set(shockScale, 0.45, shockScale);
      impact.shockwaveMat.alpha = shockFade * 0.9;
    }

    if (impact.light) {
      if (age < 0.45) {
        const fade = 1.0 - age / 0.45;
        impact.light.intensity = 42 * fade;
        lighting.addGlow(impact.position, 1.0, 0.82, 0.35, 36 * fade, 160);
      } else if (age < 20.0) {
        const flicker = 1.0 + 0.3 * Math.sin(age * 25) + 0.18 * Math.sin(age * 53);
        const fireFade = (1.0 - age / 20.0) * 4.8 * flicker;
        impact.light.intensity = fireFade;
        lighting.addGlow(impact.position, 1.0, 0.55, 0.15, fireFade * 1.2, 58);
      } else {
        impact.light.intensity = 0;
      }
    }
  }

  private createPersistentCrater(pos: Vector3, groundY: number, diameter: number): void {
    const craterMat = new StandardMaterial(`crater-scorch-${Date.now()}-${Math.random()}`, this.scene);
    craterMat.diffuseTexture = this.smokeTexture;
    craterMat.diffuseColor = new Color3(0.08, 0.07, 0.06);
    craterMat.specularColor = new Color3(0.02, 0.02, 0.02);
    craterMat.roughness = 0.98;
    this.persistentCraterMats.push(craterMat);

    const crater = CreateDisc(`missile-impact-crater-${this.persistentCraters.length}`, {
      radius: diameter / 2,
      tessellation: 28,
    }, this.scene);
    crater.material = craterMat;
    crater.position.copyFrom(pos);
    crater.position.y = groundY + 0.08;
    crater.rotation.x = Math.PI / 2;
    crater.isPickable = false;
    crater.receiveShadows = true;

    this.persistentCraters.push(crater);

    if (this.persistentCraters.length > 16) {
      const oldest = this.persistentCraters.shift();
      oldest?.dispose();
      const oldestMat = this.persistentCraterMats.shift();
      oldestMat?.dispose();
    }
  }

  private applyTargetDamage(targetId: string, _hitPos: Vector3): void {
    if (targetId.startsWith("bereg")) {
      const parts = targetId.split("-");
      const beregId = parts[1] || targetId.replace("bereg", "");
      const fullId = beregId === "n" ? "north" : beregId === "s" ? "south" : beregId === "e" ? "east" : beregId === "w" ? "west" : beregId;
      const placement = this.scene.getTransformNodeByName(`bereg-${fullId}-placement`);
      if (placement) {
        placement.unfreezeWorldMatrix();
        placement.rotation.z += 0.16;
        placement.rotation.x -= 0.10;
        placement.position.y -= 0.25;
        placement.computeWorldMatrix(true);
      }
    }

    if (targetId === "radar") {
      const radarDish = this.scene.getMeshByName("coastal-radar-antenna-dish");
      if (radarDish) {
        radarDish.unfreezeWorldMatrix();
        radarDish.rotation.x += 0.75;
        radarDish.rotation.z += 0.25;
        radarDish.computeWorldMatrix(true);
      }
    }
  }

  private disposeImpact(impact: ActiveImpact): void {
    for (const mesh of impact.meshes) {
      mesh.dispose();
    }
    impact.meshes.length = 0;

    for (const mat of impact.materials) {
      mat.dispose();
    }
    impact.materials.length = 0;

    for (const sys of impact.particles) {
      sys.dispose();
    }
    impact.particles.length = 0;

    if (impact.light) {
      impact.light.dispose();
    }

    impact.debris.length = 0;
  }
}
