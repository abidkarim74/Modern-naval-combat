import { useCallback, useEffect, useRef, useState } from "react";
import type { CameraView, GameTelemetry } from "../game/GameSession";
import { DEFAULT_GRAPHICS_QUALITY, GRAPHICS_QUALITY_SETTINGS } from "../game/graphicsQuality";
import type { GraphicsQuality } from "../game/graphicsQuality";
import type { SoundStatus } from "../world/MaritimeAudio";

const cameraOptions = [
  { view: "chase", label: "Chase" },
  { view: "forward", label: "Forward gun" },
  { view: "island", label: "Island" },
  { view: "missile", label: "Track launch" },
] as const;

const controlBindings = [
  { label: "Ahead / astern", keys: ["W", "S", "↑", "↓"] },
  { label: "Steer", keys: ["A", "D", "←", "→"] },
  { label: "Orbit / zoom", keys: ["Drag", "Scroll"] },
  { label: "Pan island view", keys: ["WASD", "Arrow keys", "Right-drag"] },
  { label: "Aim forward gun", keys: ["Arrow keys"] },
  { label: "Fire forward gun", keys: ["Space"] },
  { label: "Forward / aft launch", keys: ["R", "T"] },
  { label: "Horn", keys: ["H"] },
  { label: "Toggle night mode", keys: ["N"] },
  { label: "Toggle radar", keys: ["M"] },
] as const;

const soundActions: Record<SoundStatus, string> = {
  off: "Enable sound",
  on: "Mute sound",
  muted: "Unmute sound",
  blocked: "Resume sound",
  unavailable: "Retry sound",
};

interface GameMenuProps {
  readonly ready: boolean;
  readonly telemetry: GameTelemetry;
  readonly onPauseChange: (paused: boolean) => void;
  readonly onCameraChange: (view: CameraView) => void;
  readonly onResetIslandView: () => void;
  readonly onQualityChange: (quality: GraphicsQuality) => void;
  readonly onNightModeChange: (enabled: boolean) => void;
  readonly onSoundChange: (enabled: boolean) => Promise<void>;
  readonly onVolumeChange: (volume: number) => void;
}

export function GameMenu({
  ready, telemetry, onPauseChange, onCameraChange, onResetIslandView,
  onQualityChange, onNightModeChange, onSoundChange, onVolumeChange,
}: GameMenuProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [section, setSection] = useState<"controls" | "settings">("controls");
  const [quality, setQuality] = useState<GraphicsQuality>(DEFAULT_GRAPHICS_QUALITY);
  const [volume, setVolume] = useState(75);
  const [soundPending, setSoundPending] = useState(false);
  const { cameraView, missiles, nightMode, soundStatus } = telemetry;

  const openMenu = useCallback(() => {
    const dialog = dialogRef.current;
    if (!ready || !dialog || dialog.open) return;
    dialog.showModal();
    onPauseChange(true);
  }, [ready, onPauseChange]);

  const closeMenu = () => {
    dialogRef.current?.close();
    onPauseChange(false);
  };

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (!ready || event.key !== "Escape" || event.repeat || event.defaultPrevented || dialogRef.current?.open) return;
      event.preventDefault();
      openMenu();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [openMenu, ready]);

  return (
    <>
      <button className="game-menu-trigger hud-panel" type="button" aria-haspopup="dialog" aria-keyshortcuts="Escape" disabled={!ready}
        onClick={openMenu} onKeyDown={event => event.stopPropagation()} onKeyUp={event => event.stopPropagation()}>
        Menu <kbd aria-hidden="true">Esc</kbd>
      </button>

      <dialog ref={dialogRef} aria-labelledby="game-menu-title" className="game-menu"
        onCancel={event => { event.preventDefault(); closeMenu(); }}
        onKeyDown={event => {
          event.stopPropagation();
          if (event.key === "Escape" && event.repeat) event.preventDefault();
        }}
        onKeyUp={event => event.stopPropagation()}>
        <header className="game-menu-header">
          <h1 id="game-menu-title">Game paused</h1>
        </header>
        <div className="game-menu-sections" role="group" aria-label="Menu sections">
          <button type="button" aria-pressed={section === "controls"} onClick={() => setSection("controls")}>
            Controls
          </button>
          <button type="button" aria-pressed={section === "settings"} onClick={() => setSection("settings")}>
            Settings
          </button>
        </div>

        {section === "controls" ? (
          <div className="game-menu-content">
            <h2 id="game-camera-title">Camera</h2>
            <div className="game-camera-options" role="group" aria-labelledby="game-camera-title">
              {cameraOptions.map(({ view, label }) => (
                <button key={view} type="button" aria-pressed={cameraView === view}
                  disabled={view === "missile" && cameraView !== "missile" && missiles.activeMissiles === 0}
                  onClick={() => onCameraChange(view)}>
                  {label}
                </button>
              ))}
            </div>
            {cameraView === "island" && (
              <button type="button" className="game-camera-reset" onClick={onResetIslandView}>
                Reset island view
              </button>
            )}

            <h2>Keyboard and mouse</h2>
            <dl className="game-key-bindings">
              {controlBindings.map(({ label, keys }) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{keys.map(key => <kbd key={key}>{key}</kbd>)}</dd>
                </div>
              ))}
            </dl>
          </div>
        ) : (
          <div className="game-menu-content game-settings">
            <label className="game-setting-row">
              <span>Graphics quality</span>
              <select value={quality} onChange={event => {
                const next = event.currentTarget.value as GraphicsQuality;
                onQualityChange(next);
                setQuality(next);
              }}>
                {Object.keys(GRAPHICS_QUALITY_SETTINGS).map(preset => <option key={preset}>{preset}</option>)}
              </select>
            </label>
            <label className="game-setting-row">
              <span>Lighting</span>
              <select value={nightMode ? "night" : "day"}
                onChange={event => onNightModeChange(event.currentTarget.value === "night")}>
                <option value="day">Daylight</option>
                <option value="night">Night</option>
              </select>
            </label>
            <div className="game-setting-row">
              <span>Sound</span>
              <button type="button" disabled={soundPending} onClick={async () => {
                setSoundPending(true);
                try {
                  await onSoundChange(soundStatus !== "on");
                } finally {
                  setSoundPending(false);
                }
              }}>
                {soundActions[soundStatus]}
              </button>
            </div>
            <label className="game-setting-row">
              <span>Master volume</span>
              <span className="game-volume-control">
                <input type="range" min="0" max="100" value={volume} aria-label="Master volume"
                  onChange={event => {
                    const next = Number(event.currentTarget.value);
                    onVolumeChange(next / 100);
                    setVolume(next);
                  }} />
                <span aria-hidden="true">{volume}%</span>
              </span>
            </label>
          </div>
        )}

        <footer className="game-menu-footer">
          <button className="game-resume-button" type="button" onClick={closeMenu}>Resume game</button>
        </footer>
      </dialog>
    </>
  );
}
