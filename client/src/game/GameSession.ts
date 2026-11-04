import "../engine/sceneShaders";
import { ImageProcessingConfiguration } from "@babylonjs/core/Materials/imageProcessingConfiguration";
import { FollowCamera } from "@babylonjs/core/Cameras/followCamera";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Scene } from "@babylonjs/core/scene";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Axis } from "@babylonjs/core/Maths/math.axis";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { CreateTorus } from "@babylonjs/core/Meshes/Builders/torusBuilder";
import { CreateCylinder } from "@babylonjs/core/Meshes/Builders/cylinderBuilder";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import { BoatSimulation, FIXED_SIMULATION_STEP, getWorldSurfaceHeight } from "@naval/shared";
import type { ControlInput, CruiseMissileState } from "@naval/shared";
import type { RendererBackend } from "../engine/createRenderer";
import type { DestroyerVisual } from "../ships/createDestroyer";
import type { MaritimeSky } from "../world/createMaritimeSky";
import { BoatKeyboardInput } from "./BoatKeyboardInput";
import {
  DEFAULT_GRAPHICS_QUALITY,
  GRAPHICS_QUALITY_SETTINGS,
} from "./graphicsQuality";
import type { GraphicsQuality } from "./graphicsQuality";
import { createDestroyer } from "../ships/createDestroyer";
import { AmbientSprites } from "../world/createAmbientSprites";
import { OceanRenderer } from "../world/createOcean";
import { BoatWake } from "../world/BoatWake";
import { createMaritimeSky } from "../world/createMaritimeSky";
import { createIsland } from "../world/createIsland";
import type { IslandVisual } from "../world/createIsland";
import { MaritimeAudio } from "../world/MaritimeAudio";
import type { SoundStatus } from "../world/MaritimeAudio";
import { MissileVls } from "../ships/MissileVls";
import type { MissileTelemetry } from "../ships/MissileVls";
import type { MissileLaunchBank } from "../ships/destroyerVls";
import { IslandCamera } from "./IslandCamera";
import { getSceneLighting } from "../world/nightLighting";
import type { ImpactMedium } from "../world/MissileImpactEffects";

const MAX_FRAME_SECONDS = 0.1;
const MAX_SIMULATION_STEPS_PER_FRAME = 6;
const HUD_UPDATE_INTERVAL_SECONDS = 0.2;
const METERS_PER_SECOND_TO_KNOTS = 1.943844;

export interface RadarTarget {
  readonly x: number;
  readonly z: number;
  readonly y?: number;
  readonly label?: string;
  readonly lockedAtTime?: number;
}

export interface ImpactAssessment {
  readonly message: string;
  readonly medium: ImpactMedium;
  readonly targetName: string;
  readonly timestamp: number;
}

export interface FormationShipTelemetry {
  readonly id: string;
  readonly name: string;
  readonly position: { x: number; y: number; z: number };
  readonly headingDegrees: number;
}

export interface FormationEscort {
  readonly id: string;
  readonly name: string;
  readonly lateralOffset: number; // Starboard (+), Port (-)
  readonly longitudinalOffset: number; // Ahead (+), Astern (-)
  readonly boat: DestroyerVisual;
  readonly simulation: BoatSimulation;
  readonly wake: BoatWake;
}

export const DESTROYER_V_FORMATION = [
  { id: "escort-port-inner", name: "DDG Escort 1 (Port Inner)", lateralOffset: -80, longitudinalOffset: -110 },
  { id: "escort-port-outer", name: "DDG Escort 2 (Port Outer)", lateralOffset: -160, longitudinalOffset: -220 },
  { id: "escort-starboard-inner", name: "DDG Escort 3 (Starboard Inner)", lateralOffset: 80, longitudinalOffset: -110 },
  { id: "escort-starboard-outer", name: "DDG Escort 4 (Starboard Outer)", lateralOffset: 160, longitudinalOffset: -220 },
] as const;

export interface GameTelemetry {
  readonly cameraView: CameraView;
  readonly nightMode: boolean;
  readonly speedKnots: number;
  readonly throttlePercent: number;
  readonly distanceMeters: number;
  readonly rudderDegrees: number;
  readonly headingDegrees: number;
  readonly fps: number;
  readonly frameTimeMs: number;
  readonly activeMeshes: number;
  readonly activeParticles: number;
  readonly simulationTimeMs: number;
  readonly soundStatus: SoundStatus;
  readonly activeBirds: number;
  readonly missiles: MissileTelemetry;
  readonly shipPosition: { x: number; y: number; z: number };
  readonly radarTarget: RadarTarget | null;
  readonly activeMissiles: readonly { position: { x: number; y: number; z: number }; phase: string }[];
  readonly destroyedTargets?: readonly string[];
  readonly lastImpact?: ImpactAssessment | null;
  readonly formationShips?: readonly FormationShipTelemetry[];
}

export type TelemetryListener = (telemetry: GameTelemetry) => void;
export type CameraView = "chase" | "forward" | "missile" | "island";

export class GameSession {
  readonly scene: Scene;
  readonly simulation = new BoatSimulation();
  readonly audio = new MaritimeAudio();

  private readonly input = new BoatKeyboardInput();
  private readonly inputScratch = { throttle: 0, steering: 0 };
  private readonly gunAimScratch = { traverse: 0, elevation: 0 };
  private readonly audioListenerForward = new Vector3(0, 0, 1);
  private readonly islandInputScratch: ControlInput = { throttle: 0, steering: 0 };
  private readonly boat: DestroyerVisual;
  private readonly escorts: readonly FormationEscort[];
  private readonly island: IslandVisual;
  private readonly sky: MaritimeSky;
  private readonly ocean: OceanRenderer;
  private readonly ambientSprites: AmbientSprites;
  private readonly wake: BoatWake;
  private readonly missiles: MissileVls;
  private readonly camera: FollowCamera;
  private readonly forwardCamera: FreeCamera;
  private readonly missileCamera: FreeCamera;
  private readonly islandCamera: IslandCamera;
  private readonly cameraAnchor: Mesh;
  private previousCameraRadius = 190;
  private qualityValue: GraphicsQuality = DEFAULT_GRAPHICS_QUALITY;
  private accumulator = 0;
  private telemetryAccumulator = 0;
  private simulationMilliseconds = 0;
  private simulationStepCount = 0;
  private lastSimulationTimeMs = 0;
  private cameraView: CameraView = "chase";
  private trackedMissileState: CruiseMissileState | null = null;
  private nightMode = false;
  private radarTarget: RadarTarget | null = null;
  private impactDwellTime = 0;
  private impactDwellTarget: Vector3 | null = null;
  private latestImpactAssessment: ImpactAssessment | null = null;
  private readonly targetBeacon: TransformNode;
  private readonly targetBeaconRing: Mesh;
  private readonly targetBeaconInner: Mesh;

  constructor(
    private readonly engine: AbstractEngine,
    backend: RendererBackend,
    private readonly onTelemetry: TelemetryListener,
  ) {
    const settings = GRAPHICS_QUALITY_SETTINGS[this.qualityValue];
    this.scene = new Scene(engine);
    this.scene.imageProcessingConfiguration.toneMappingEnabled = true;
    this.scene.imageProcessingConfiguration.toneMappingType = ImageProcessingConfiguration.TONEMAPPING_ACES;
    this.scene.imageProcessingConfiguration.exposure = 1.04;
    this.scene.imageProcessingConfiguration.contrast = 1.08;
    this.boat = createDestroyer(this.scene);
    this.escorts = DESTROYER_V_FORMATION.map(config => {
      const escortBoat = createDestroyer(this.scene);
      const escortSim = new BoatSimulation();
      const escortWake = new BoatWake(this.scene, backend);
      escortSim.setInitialPose(config.lateralOffset, config.longitudinalOffset, 0);
      escortBoat.update(escortSim.state, 1);
      escortBoat.root.computeWorldMatrix(true);
      return {
        ...config,
        boat: escortBoat,
        simulation: escortSim,
        wake: escortWake,
      };
    });
    this.island = createIsland(this.scene);
    this.missiles = new MissileVls(
      this.scene,
      this.boat.root,
      this.boat.missileLaunchCells,
      () => this.audio.soundMissileLaunch(),
      (position, medium, targetName, targetId) => {
        this.handleMissileDetonation(position, medium, targetName, targetId);
      },
    );
    const allShipShadowCasters = [
      ...this.boat.shadowCasters,
      ...this.escorts.flatMap(e => e.boat.shadowCasters),
    ];
    this.sky = createMaritimeSky(this.scene, settings, [...allShipShadowCasters, ...this.island.shadowCasters]);
    this.ocean = new OceanRenderer(this.scene, backend, settings, this.sky.sunDirection, this.sky.moonDirection);
    this.ambientSprites = new AmbientSprites(this.scene, settings);
    this.wake = new BoatWake(this.scene, backend);
    this.cameraAnchor = new Mesh("chase-camera-anchor", this.scene);
    this.cameraAnchor.position.y = 0;

    const beaconRoot = new TransformNode("radar-target-beacon", this.scene);
    const beaconMat = new StandardMaterial("target-beacon-mat", this.scene);
    beaconMat.emissiveColor = new Color3(1.0, 0.45, 0.1);
    beaconMat.diffuseColor = new Color3(1.0, 0.65, 0.2);
    beaconMat.disableLighting = true;
    beaconMat.alpha = 0.85;

    const ring = CreateTorus("target-beacon-ring", { diameter: 28, thickness: 1.2, tessellation: 32 }, this.scene);
    ring.parent = beaconRoot;
    ring.material = beaconMat;
    ring.isPickable = false;

    const innerRing = CreateTorus("target-beacon-inner-ring", { diameter: 14, thickness: 0.8, tessellation: 24 }, this.scene);
    innerRing.parent = beaconRoot;
    innerRing.material = beaconMat;
    innerRing.isPickable = false;

    const beamMat = new StandardMaterial("target-beacon-beam-mat", this.scene);
    beamMat.emissiveColor = new Color3(1.0, 0.5, 0.12);
    beamMat.disableLighting = true;
    beamMat.alpha = 0.35;
    const beam = CreateCylinder("target-beacon-laser-column", { diameter: 2.2, height: 400, tessellation: 16 }, this.scene);
    beam.parent = beaconRoot;
    beam.position.y = 200;
    beam.material = beamMat;
    beam.isPickable = false;

    beaconRoot.setEnabled(false);
    this.targetBeacon = beaconRoot;
    this.targetBeaconRing = ring;
    this.targetBeaconInner = innerRing;

    this.camera = new FollowCamera(
      "destroyer-chase-camera",
      new Vector3(-150, 55, -175),
      this.scene,
      this.cameraAnchor,
    );
    this.camera.radius = 210;
    // Keep some sky and the horizon in the default frame, alongside the hull.
    this.camera.heightOffset = 60;
    this.camera.rotationOffset = 320;
    this.camera.cameraAcceleration = 0.016;
    this.camera.lowerRadiusLimit = 30;
    this.camera.upperRadiusLimit = 650;
    this.camera.lowerHeightOffsetLimit = 12;
    this.camera.upperHeightOffsetLimit = 220;
    this.camera.maxCameraSpeed = 80;
    this.camera.minZ = 0.2;
    this.camera.maxZ = settings.viewDistanceMeters;
    this.camera.fov = 0.82;
    this.previousCameraRadius = this.camera.radius;
    this.camera.onAfterCheckInputsObservable.add(() => {
      // Zoom along the current viewing angle while preserving drag-adjusted height.
      if (this.camera.radius !== this.previousCameraRadius) {
        this.camera.heightOffset = Math.min(
          this.camera.upperHeightOffsetLimit!,
          Math.max(
            this.camera.lowerHeightOffsetLimit!,
            this.camera.heightOffset * this.camera.radius / this.previousCameraRadius,
          ),
        );
        this.previousCameraRadius = this.camera.radius;
      }
    });
    this.camera.inputs.removeByType("FollowCameraKeyboardMoveInput");
    this.camera.attachControl(true);
    this.forwardCamera = new FreeCamera("forward-gun-camera", Vector3.Zero(), this.scene);
    this.forwardCamera.fov = 1.25;
    this.forwardCamera.minZ = 0.2;
    this.forwardCamera.maxZ = settings.viewDistanceMeters;
    this.forwardCamera.parent = this.boat.gunCameraMount;
    this.forwardCamera.position.set(0, 4.12, -8.25);
    this.forwardCamera.rotation.set(-0.18, 0, 0);
    this.missileCamera = new FreeCamera("missile-tracking-camera", Vector3.Zero(), this.scene);
    this.missileCamera.minZ = .2;
    this.missileCamera.maxZ = settings.viewDistanceMeters;
    this.missileCamera.fov = .95;
    this.islandCamera = new IslandCamera(this.scene, settings.viewDistanceMeters);
    this.scene.activeCamera = this.camera;
    this.boat.root.computeWorldMatrix(true);
    this.applyQuality(this.qualityValue);
  }

  update(frameDeltaSeconds: number): void {
    const frameDelta = Math.min(Math.max(frameDeltaSeconds, 0), MAX_FRAME_SECONDS);
    if (this.input.consumeNightTogglePress()) {
      this.toggleNightMode();
    }
    const sceneLighting = getSceneLighting(this.scene);
    sceneLighting.beginFrame();
    sceneLighting.night = this.sky.nightFactor;
    const firePressed = this.input.consumeGunFirePress();
    const launchBank = this.input.consumeMissileLaunchPress();
    if (this.cameraView === "island") {
      this.input.readInto(this.islandInputScratch);
      this.islandCamera.update(this.islandInputScratch, frameDelta);
    }
    this.accumulator = Math.min(
      this.accumulator + frameDelta,
      FIXED_SIMULATION_STEP * MAX_SIMULATION_STEPS_PER_FRAME,
    );

    let stepsThisFrame = 0;
    while (this.accumulator >= FIXED_SIMULATION_STEP && stepsThisFrame < MAX_SIMULATION_STEPS_PER_FRAME) {
      this.readShipControls();
      const simulationStart = performance.now();
      this.simulation.update(this.inputScratch, FIXED_SIMULATION_STEP);
      this.simulationMilliseconds += performance.now() - simulationStart;
      this.simulationStepCount += 1;
      this.updateEscortsSimulation(FIXED_SIMULATION_STEP);
      this.accumulator -= FIXED_SIMULATION_STEP;
      stepsThisFrame += 1;
    }

    if (stepsThisFrame === MAX_SIMULATION_STEPS_PER_FRAME && this.accumulator >= FIXED_SIMULATION_STEP) {
      this.accumulator = 0;
    }

    if (this.cameraView === "forward") {
      this.input.readGunAimInto(this.gunAimScratch);
      this.boat.updateGunAim(this.gunAimScratch.traverse, this.gunAimScratch.elevation, frameDelta);
    }

    const state = this.simulation.state;
    const interpolation = this.accumulator / FIXED_SIMULATION_STEP;
    this.boat.update(state, interpolation);
    this.boat.root.computeWorldMatrix(true);

    const leadRootPos = this.boat.root.position;
    const leadHeading = this.boat.root.rotation.y;
    const forwardX = Math.sin(leadHeading);
    const forwardZ = Math.cos(leadHeading);
    const rightX = forwardZ;
    const rightZ = -forwardX;

    for (const escort of this.escorts) {
      escort.boat.update(escort.simulation.state, interpolation);
      // Strictly anchor the escort's rendered position and heading to the lead ship
      // so all 5 ships move at the exact same speed and stop at the exact same instant
      const renderX = leadRootPos.x + rightX * escort.lateralOffset + forwardX * escort.longitudinalOffset;
      const renderZ = leadRootPos.z + rightZ * escort.lateralOffset + forwardZ * escort.longitudinalOffset;
      escort.boat.root.position.x = renderX;
      escort.boat.root.position.z = renderZ;
      escort.boat.root.rotation.y = leadHeading;
      escort.boat.root.computeWorldMatrix(true);
    }
    if (launchBank && this.cameraView !== "island") this.launchMissile(launchBank);
    this.missiles.update(frameDelta, state);
    if (this.cameraView === "missile") this.updateMissileCamera(frameDelta);
    this.boat.updateGunEffects(frameDelta, state.elapsedTime);
    if (this.cameraView === "forward" && firePressed && this.boat.fireGun(state.elapsedTime)) {
      this.audio.soundGunfire();
    }
    if (this.radarTarget) {
      this.targetBeacon.setEnabled(true);
      const targetY = this.radarTarget.y ?? getWorldSurfaceHeight(this.radarTarget.x, this.radarTarget.z);
      this.targetBeacon.position.set(this.radarTarget.x, targetY + 0.6, this.radarTarget.z);
      this.targetBeaconRing.rotation.y += frameDelta * 0.9;
      this.targetBeaconInner.rotation.y -= frameDelta * 1.4;
      const pulse = 1 + 0.15 * Math.sin(state.elapsedTime * 6);
      this.targetBeaconRing.scaling.set(pulse, 1, pulse);
    } else {
      this.targetBeacon.setEnabled(false);
    }
    this.cameraAnchor.position.x = this.boat.root.position.x;
    this.cameraAnchor.position.z = this.boat.root.position.z;
    this.cameraAnchor.position.y += (this.boat.root.position.y - this.cameraAnchor.position.y) *
      (1 - Math.exp(-frameDelta * 2));
    // A damped camera follows the vessel's travelled path. Heading lag lets
    // the hull turn within the frame before the viewpoint catches up.
    const headingDelta=Math.atan2(Math.sin(this.boat.root.rotation.y-this.cameraAnchor.rotation.y),Math.cos(this.boat.root.rotation.y-this.cameraAnchor.rotation.y));
    this.cameraAnchor.rotation.y += headingDelta * (1-Math.exp(-frameDelta*1.1));
    const targetFov=.82+Math.min(.035,state.speed*.0022);
    this.camera.fov += (targetFov-this.camera.fov)*(1-Math.exp(-frameDelta*1.5));
    // The hull is drawn between the two most recent fixed steps. Use that same
    // smooth clock for the water instead of advancing it in visible 60 Hz jumps.
    const renderTime = Math.max(0, state.elapsedTime - FIXED_SIMULATION_STEP + interpolation * FIXED_SIMULATION_STEP);
    const escortPositions = this.escorts.map(e => ({
      x: e.boat.root.position.x,
      z: e.boat.root.position.z,
    }));
    this.ocean.update(
      renderTime,
      this.boat.root.position.x,
      this.boat.root.position.z,
      this.scene.activeCamera?.globalPosition ?? this.camera.position,
      this.boat.root.rotation.y,
      state.forwardSpeed,
      state.yawRate,
      undefined,
      escortPositions,
    );
    const environmentFocus = this.cameraView === "island" ? this.islandCamera.camera.target : this.boat.root.position;
    this.sky.update(environmentFocus, this.cameraView === "island", renderTime, frameDelta);
    sceneLighting.night = this.sky.nightFactor;
    this.ocean.setNight(this.sky.nightFactor, this.sky.moonDirection);
    this.wake.setNight(this.sky.nightFactor);
    for (const escort of this.escorts) {
      escort.wake.setNight(this.sky.nightFactor);
    }

    const strongestGlow = sceneLighting.strongestGlowNear(this.boat.root.position);
    if (
      strongestGlow &&
      strongestGlow.intensity > 0.05 &&
      strongestGlow.position.y < 42 &&
      Vector3.DistanceSquared(strongestGlow.position, this.boat.root.position) < 75 * 75
    ) {
      this.ocean.setFireGlow(strongestGlow.position, strongestGlow.r, strongestGlow.g, strongestGlow.b, Math.min(strongestGlow.intensity, 12.0));
    } else {
      this.ocean.setFireGlow(Vector3.Zero(), 0, 0, 0, 0);
    }

    const activeCamera = this.scene.activeCamera ?? this.camera;
    activeCamera.getDirectionToRef(Axis.Z, this.audioListenerForward);
    this.audioListenerForward.normalize();
    const listenerPosition = activeCamera.globalPosition;
    this.island.update(listenerPosition, renderTime);
    const birdFocusHeight = listenerPosition.y + this.audioListenerForward.y * 32;
    this.ambientSprites.update(renderTime, listenerPosition.x, listenerPosition.z,
      Math.atan2(this.audioListenerForward.x, this.audioListenerForward.z), birdFocusHeight);
    const activeCameraPos = this.scene.activeCamera?.globalPosition ?? this.camera.position;
    this.wake.update(state, renderTime, activeCameraPos,
      this.boat.root.position, this.boat.root.rotation.y);
    for (const escort of this.escorts) {
      escort.wake.update(
        escort.simulation.state,
        renderTime,
        activeCameraPos,
        escort.boat.root.position,
        escort.boat.root.rotation.y,
      );
    }
    this.audio.update(state, this.ambientSprites.birdAudioSnapshots, listenerPosition, this.audioListenerForward);

    this.telemetryAccumulator += frameDelta;
    if (this.telemetryAccumulator >= HUD_UPDATE_INTERVAL_SECONDS) {
      this.publishTelemetry();
      this.telemetryAccumulator %= HUD_UPDATE_INTERVAL_SECONDS;
    }
  }

  setQuality(quality: GraphicsQuality): void {
    if (quality === this.qualityValue) return;
    this.applyQuality(quality);
  }

  setCameraView(view: CameraView): void {
    if (view === "missile" && !this.missiles.trackingState) view = "chase";
    this.input.clear();
    this.camera.detachControl();
    this.islandCamera.camera.detachControl();
    this.cameraView = view;
    this.audio.shipControlsEnabled = view !== "island";
    this.scene.activeCamera = view === "island" ? this.islandCamera.camera
      : view === "forward" ? this.forwardCamera : view === "missile" ? this.missileCamera : this.camera;
    if (view === "island") this.islandCamera.camera.attachControl(false, false, 2);
    else if (view === "chase") this.camera.attachControl(true);
    if (view === "missile") this.updateMissileCamera(0, true);
    this.sky.setQuality(GRAPHICS_QUALITY_SETTINGS[this.qualityValue],
      view === "island" ? this.island.shadowCasters : this.boat.shadowCasters);
    this.publishTelemetry();
  }

  launchMissile(bank: MissileLaunchBank): boolean {
    if (this.cameraView === "island") return false;
    const target = this.radarTarget ? {
      x: this.radarTarget.x,
      y: this.radarTarget.y ?? getWorldSurfaceHeight(this.radarTarget.x, this.radarTarget.z),
      z: this.radarTarget.z,
    } : undefined;
    const launched = this.missiles.launch(bank, target);
    if (launched) this.publishTelemetry();
    return launched;
  }

  setRadarTarget(target: RadarTarget | null): void {
    this.radarTarget = target;
    if (target) {
      this.audio.soundTargetLock();
    }
    this.publishTelemetry();
  }

  getRadarTarget(): RadarTarget | null {
    return this.radarTarget;
  }

  viewIsland(): void {
    this.setCameraView("island");
  }

  resetIslandView(): void {
    this.islandCamera.reset();
  }

  get currentQuality(): GraphicsQuality {
    return this.qualityValue;
  }

  get isNight(): boolean {
    return this.nightMode;
  }

  setNightMode(enabled: boolean): void {
    if (this.nightMode === enabled) return;
    this.nightMode = enabled;
    this.sky.setNight(enabled);
    this.publishTelemetry();
  }

  toggleNightMode(): boolean {
    this.setNightMode(!this.nightMode);
    return this.nightMode;
  }

  dispose(): void {
    this.audio.dispose();
    this.input.dispose();
    this.camera.detachControl();
    this.forwardCamera.detachControl();
    this.missileCamera.detachControl();
    this.islandCamera.camera.detachControl();
    this.missiles.dispose();
    this.scene.dispose();
  }

  private applyQuality(quality: GraphicsQuality): void {
    this.qualityValue = quality;
    const settings = GRAPHICS_QUALITY_SETTINGS[quality];
    this.engine.setHardwareScalingLevel(settings.hardwareScaling);
    this.engine.resize();
    this.ocean.setQuality(settings);
    this.wake.setQuality(settings);
    for (const escort of this.escorts) {
      escort.wake.setQuality(settings);
    }
    this.ambientSprites.setQuality(settings);
    this.sky.setQuality(settings, this.cameraView === "island" ? this.island.shadowCasters : this.boat.shadowCasters);
    this.missiles.setQuality(quality);
    this.island.setQuality(quality);
    this.camera.maxZ = settings.viewDistanceMeters;
    this.forwardCamera.maxZ = settings.viewDistanceMeters;
    this.missileCamera.maxZ = settings.viewDistanceMeters;
    this.islandCamera.camera.maxZ = settings.viewDistanceMeters;
    this.scene.fogDensity = 0.00011 * (6_800 / settings.viewDistanceMeters);
  }

  private handleMissileDetonation(
    position: Vector3,
    medium?: ImpactMedium,
    targetName?: string,
    _targetId?: string,
  ): void {
    const med = medium ?? "land";
    const name = targetName ?? "Surface Target";
    const dist = Vector3.Distance(this.cameraAnchor.position, position);

    switch (med) {
      case "water":
        this.audio.soundWaterImpact(dist);
        break;
      case "land":
        this.audio.soundLandImpact(dist);
        break;
      case "building":
        this.audio.soundBuildingImpact(dist);
        break;
      case "radar":
        this.audio.soundRadarImpact(dist);
        break;
      default:
        this.audio.soundMissileDetonation(dist);
        break;
    }

    const bdaMessage = med === "radar" || med === "building"
      ? `TARGET DESTROYED: ${name}`
      : med === "water"
      ? `OCEAN STRIKE: Water Geyser Plume`
      : `TERRAIN IMPACT: ${name}`;

    this.latestImpactAssessment = {
      message: bdaMessage,
      medium: med,
      targetName: name,
      timestamp: Date.now(),
    };

    if (this.cameraView === "missile") {
      this.impactDwellTime = 3.8;
      this.impactDwellTarget = position.clone();
    }

    this.publishTelemetry();
  }

  private updateMissileCamera(delta: number, snap = false): void {
    const state = this.missiles.trackingState;
    if (!state) {
      if (this.impactDwellTime > 0 && this.impactDwellTarget) {
        this.impactDwellTime -= delta;
        const targetFocus = this.impactDwellTarget.add(new Vector3(0, 10, 0));
        this.missileCamera.setTarget(targetFocus);
        this.missileCamera.position.y = Math.max(this.missileCamera.position.y, this.impactDwellTarget.y + 16);
        return;
      }
      this.setCameraView("chase");
      return;
    }
    this.impactDwellTime = 0;
    snap ||= state !== this.trackedMissileState;
    this.trackedMissileState = state;
    const position = new Vector3(state.position.x, state.position.y, state.position.z);
    const direction = new Vector3(state.direction.x, state.direction.y, state.direction.z);
    const heading = Math.hypot(state.velocity.x, state.velocity.z) > 5
      ? Math.atan2(state.velocity.x, state.velocity.z) : this.simulation.state.heading;
    const right = new Vector3(Math.cos(heading), 0, -Math.sin(heading));
    const desiredPosition = position.subtract(direction.scale(22)).add(right.scale(31)).add(new Vector3(0, 14, 0));
    desiredPosition.y = Math.max(12, desiredPosition.y);
    Vector3.LerpToRef(this.missileCamera.position, desiredPosition, snap ? 1 : 1 - Math.exp(-delta * 8), this.missileCamera.position);
    this.missileCamera.setTarget(position.add(direction.scale(3)));
  }

  private updateEscortsSimulation(dt: number): void {
    const lead = this.simulation.state;
    const forwardX = Math.sin(lead.heading);
    const forwardZ = Math.cos(lead.heading);
    const rightX = forwardZ;
    const rightZ = -forwardX;

    for (const escort of this.escorts) {
      const targetX = lead.positionX + rightX * escort.lateralOffset + forwardX * escort.longitudinalOffset;
      const targetZ = lead.positionZ + rightZ * escort.lateralOffset + forwardZ * escort.longitudinalOffset;

      escort.simulation.updateStation(
        targetX,
        targetZ,
        lead.heading,
        lead.forwardSpeed,
        lead.yawRate,
        lead.throttle,
        lead.steering,
        lead.rudderAngleRadians,
        dt,
        lead.speed,
      );
    }
  }

  private readShipControls(): void {
    if (this.cameraView === "island") {
      this.inputScratch.throttle = 0;
      this.inputScratch.steering = 0;
    } else {
      this.input.readInto(this.inputScratch, this.cameraView !== "forward");
    }
  }

  private publishTelemetry(): void {
    const state = this.simulation.state;
    const fps = Math.round(this.engine.getFps());
    let activeParticles = 0;
    for (const particleSystem of this.scene.particleSystems) {
      activeParticles += particleSystem.getActiveCount();
    }

    this.lastSimulationTimeMs =
      this.simulationStepCount > 0
        ? this.simulationMilliseconds / this.simulationStepCount
        : this.lastSimulationTimeMs;
    this.onTelemetry({
      cameraView: this.cameraView,
      nightMode: this.nightMode,
      speedKnots: state.speed * METERS_PER_SECOND_TO_KNOTS,
      throttlePercent: state.throttle * 100,
      distanceMeters: state.distanceTraveledMeters,
      rudderDegrees: state.rudderAngleRadians * 180 / Math.PI,
      headingDegrees: normalizeHeading(state.heading),
      fps,
      frameTimeMs: fps > 0 ? 1_000 / fps : 0,
      activeMeshes: this.scene.getActiveMeshes().length,
      activeParticles,
      simulationTimeMs: this.lastSimulationTimeMs,
      soundStatus: this.audio.status,
      activeBirds: this.ambientSprites.activeBirdCount,
      missiles: this.missiles.telemetry,
      shipPosition: { x: state.positionX, y: state.positionY, z: state.positionZ },
      radarTarget: this.radarTarget,
      destroyedTargets: Array.from(this.missiles.destroyedTargetIds),
      lastImpact: this.latestImpactAssessment,
      activeMissiles: this.missiles.activeMissilesData.map(m => ({
        position: { x: m.position.x, y: m.position.y, z: m.position.z },
        phase: m.phase,
      })),
      formationShips: this.escorts.map(escort => ({
        id: escort.id,
        name: escort.name,
        position: {
          x: escort.simulation.state.positionX,
          y: escort.simulation.state.positionY,
          z: escort.simulation.state.positionZ,
        },
        headingDegrees: normalizeHeading(escort.simulation.state.heading),
      })),
    });
    this.simulationMilliseconds = 0;
    this.simulationStepCount = 0;
  }
}

function normalizeHeading(headingRadians: number): number {
  const degrees = (headingRadians * 180) / Math.PI;
  return (degrees % 360 + 360) % 360;
}
