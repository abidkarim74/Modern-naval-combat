import { useCallback, useEffect, useRef, useState } from "react";
import { createRenderer } from "../engine/createRenderer";
import type { Renderer, RendererBackend } from "../engine/createRenderer";
import { GameSession } from "../game/GameSession";
import type { GameTelemetry } from "../game/GameSession";
import { GameMenu } from "./GameMenu";
import { TacticalRadar } from "./TacticalRadar";

type GameStatus =
  | { readonly state: "loading" }
  | { readonly state: "ready"; readonly backend: RendererBackend }
  | { readonly state: "error"; readonly message: string };

const EMPTY_TELEMETRY: GameTelemetry = {
  speedKnots: 0,
  throttlePercent: 0,
  distanceMeters: 0,
  rudderDegrees: 0,
  headingDegrees: 0,
  fps: 0,
  frameTimeMs: 0,
  activeMeshes: 0,
  activeParticles: 0,
  simulationTimeMs: 0,
  soundStatus: "off",
  activeBirds: 0,
  cameraView: "chase",
  nightMode: false,
  missiles: {
    forwardRemaining: 32,
    aftRemaining: 64,
    cooldownSeconds: 0,
    activeMissiles: 0,
    lastLaunchBank: null,
    phase: null,
  },
  shipPosition: { x: 0, y: 0, z: 0 },
  radarTarget: null,
  activeMissiles: [],
};

export function App() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sessionRef = useRef<GameSession | undefined>(undefined);
  const [status, setStatus] = useState<GameStatus>({ state: "loading" });
  const [telemetry, setTelemetry] = useState<GameTelemetry>(EMPTY_TELEMETRY);
  const setPaused = useCallback((paused: boolean) => {
    sessionRef.current?.setPaused(paused);
    if (!paused) canvasRef.current?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    let disposed = false;
    let renderer: Renderer | undefined;
    let session: GameSession | undefined;
    let handleResize: (() => void) | undefined;

    const initialize = async () => {
      try {
        renderer = await createRenderer(canvas);
        if (disposed) {
          renderer.engine.dispose();
          return;
        }

        session = new GameSession(renderer.engine, renderer.backend, setTelemetry);
        sessionRef.current = session;
        const activeRenderer = renderer;
        const activeSession = session;
        activeRenderer.engine.runRenderLoop(() => {
          if (activeSession.isPaused) return;
          activeSession.update(activeRenderer.engine.getDeltaTime() / 1_000);
          activeSession.scene.render();
        });
        handleResize = () => activeRenderer.engine.resize();
        window.addEventListener("resize", handleResize);
        setStatus({ state: "ready", backend: renderer.backend });
      } catch (error) {
        console.error("Game initialization failed:", error);
        session?.dispose();
        renderer?.engine.dispose();
        if (disposed) return;
        const message = error instanceof Error ? error.message : String(error);
        setStatus({ state: "error", message });
      }
    };

    void initialize();

    return () => {
      disposed = true;
      if (handleResize) window.removeEventListener("resize", handleResize);
      if (sessionRef.current === session) sessionRef.current = undefined;
      session?.dispose();
      renderer?.engine.dispose();
    };
  }, []);

  return (
    <main className="game-shell">
      <canvas
        ref={canvasRef}
        className="render-canvas"
        tabIndex={0}
        aria-label="Third-person naval sea trial"
      />

      <GameMenu
        ready={status.state === "ready"}
        telemetry={telemetry}
        onPauseChange={setPaused}
        onCameraChange={view => sessionRef.current?.setCameraView(view)}
        onResetIslandView={() => sessionRef.current?.resetIslandView()}
        onQualityChange={quality => sessionRef.current?.setQuality(quality)}
        onNightModeChange={enabled => sessionRef.current?.setNightMode(enabled)}
        onSoundChange={async enabled => { await sessionRef.current?.setSoundEnabled(enabled); }}
        onVolumeChange={volume => sessionRef.current?.audio.setVolume(volume)}
      />

      <TacticalRadar
        telemetry={telemetry}
        onLockTarget={(t) => sessionRef.current?.setRadarTarget(t)}
        onLaunchMissile={(b) => sessionRef.current?.launchMissile(b)}
      />

      {status.state === "error" && (
        <div className="error-message" role="alert">
          {status.message}
        </div>
      )}
    </main>
  );
}
