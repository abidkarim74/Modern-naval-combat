import { useState, useId, useMemo, useRef, useEffect } from "react";
import {
  ISLAND_CENTER,
  ISLAND_RADIUS_X,
  ISLAND_RADIUS_Z,
  islandShoreRadius,
  getWorldSurfaceHeight,
} from "@naval/shared";
import type { RadarTarget, GameTelemetry } from "../game/GameSession";
import type { MissileLaunchBank } from "../ships/destroyerVls";

export interface TacticalRadarProps {
  readonly telemetry: GameTelemetry;
  readonly onLockTarget: (target: RadarTarget | null) => void;
  readonly onLaunchMissile: (bank: MissileLaunchBank) => void;
}

export const RADAR_PRESETS = [
  { id: "base", name: "Base HQ", x: 390, z: 2090, label: "Base Command" },
  { id: "harbor", name: "Harbor", x: 360, z: 1860, label: "Dock Pier" },
  { id: "radar", name: "Radar Site", x: 298, z: 2074, label: "Coastal Radar" },
  { id: "bereg-n", name: "Bereg N", x: 340, z: 2190, label: "North Battery" },
  { id: "bereg-s", name: "Bereg S", x: 416, z: 1984, label: "South Battery" },
  { id: "ridge", name: "Ridge Post", x: 910, z: 2178, label: "Highland Post" },
] as const;

const RADAR_RANGES = [2500, 5000, 8000] as const;

export function TacticalRadar({
  telemetry,
  onLockTarget,
  onLaunchMissile,
}: TacticalRadarProps) {
  const radarSweepGradId = useId();
  const [rangeIndex, setRangeIndex] = useState(1); // 5000m default
  const [headingUp, setHeadingUp] = useState(false);
  const [isMinimized, setIsMinimized] = useState(false);
  const svgRef = useRef<SVGSVGElement>(null);

  const range = RADAR_RANGES[rangeIndex];
  const { shipPosition, headingDegrees, radarTarget, activeMissiles, missiles } = telemetry;
  const shipHeadingRad = (headingDegrees * Math.PI) / 180;

  // Precomputed shoreline world coordinates
  const islandShorePoints = useMemo(() => {
    const points: { x: number; z: number }[] = [];
    const segments = 64;
    for (let i = 0; i < segments; i++) {
      const angle = (i / segments) * Math.PI * 2;
      const r = islandShoreRadius(angle);
      points.push({
        x: ISLAND_CENTER.x + Math.cos(angle) * ISLAND_RADIUS_X * r,
        z: ISLAND_CENTER.z + Math.sin(angle) * ISLAND_RADIUS_Z * r,
      });
    }
    return points;
  }, []);

  const cx = 110;
  const cy = 110;
  const R = 96;

  // Transform world (wx, wz) to SVG (sx, sy)
  const worldToSvg = (wx: number, wz: number): { x: number; y: number; inScope: boolean } => {
    const dx = wx - shipPosition.x;
    const dz = wz - shipPosition.z;

    let rx = dx;
    let rz = dz;
    if (headingUp) {
      rx = dx * Math.cos(-shipHeadingRad) - dz * Math.sin(-shipHeadingRad);
      rz = dx * Math.sin(-shipHeadingRad) + dz * Math.cos(-shipHeadingRad);
    }

    const sx = cx + (rx / range) * R;
    const sy = cy - (rz / range) * R;
    const dist = Math.hypot(sx - cx, sy - cy);
    return { x: sx, y: sy, inScope: dist <= R };
  };

  // Convert click on SVG to world (wx, wz)
  const handleSvgClick = (e: React.MouseEvent<SVGSVGElement>) => {
    const svg = svgRef.current;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    const clickX = ((e.clientX - rect.left) / rect.width) * 220;
    const clickY = ((e.clientY - rect.top) / rect.height) * 220;

    const relX = clickX - cx;
    const relY = clickY - cy;
    const dist = Math.hypot(relX, relY);
    if (dist > R) return;

    const normX = (relX / R) * range;
    const normZ = (-relY / R) * range;

    let worldX: number;
    let worldZ: number;
    if (!headingUp) {
      worldX = shipPosition.x + normX;
      worldZ = shipPosition.z + normZ;
    } else {
      worldX = shipPosition.x + normX * Math.cos(shipHeadingRad) - normZ * Math.sin(shipHeadingRad);
      worldZ = shipPosition.z + normX * Math.sin(shipHeadingRad) + normZ * Math.cos(shipHeadingRad);
    }

    const worldY = getWorldSurfaceHeight(worldX, worldZ);
    onLockTarget({
      x: Math.round(worldX),
      z: Math.round(worldZ),
      y: Math.round(worldY),
      label: `Grid [${Math.round(worldX)}, ${Math.round(worldZ)}]`,
      lockedAtTime: Date.now(),
    });
  };

  // Island polygon SVG points string
  const islandSvgPolygon = useMemo(() => {
    return islandShorePoints
      .map(p => {
        const pt = worldToSvg(p.x, p.z);
        return `${pt.x.toFixed(1)},${pt.y.toFixed(1)}`;
      })
      .join(" ");
  }, [islandShorePoints, shipPosition, headingUp, shipHeadingRad, range]);

  // Target metrics
  const targetDistanceM = radarTarget ? Math.hypot(radarTarget.x - shipPosition.x, radarTarget.z - shipPosition.z) : 0;
  const targetBearingTrue = radarTarget
    ? (Math.atan2(radarTarget.x - shipPosition.x, radarTarget.z - shipPosition.z) * 180 / Math.PI + 360) % 360
    : 0;
  const targetBearingRel = (targetBearingTrue - headingDegrees + 360) % 360;
  const missileEtaSeconds = radarTarget ? 4.5 + targetDistanceM / 235 : 0;

  // Target SVG position
  const targetSvg = radarTarget ? worldToSvg(radarTarget.x, radarTarget.z) : null;
  const shipHeadingLineAngle = headingUp ? 0 : headingDegrees;

  // Toggle radar with key 'm'
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() === "m" && !e.repeat) {
        setIsMinimized(prev => !prev);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <section
      className={`tactical-radar-panel hud-panel${isMinimized ? " is-minimized" : ""}`}
      aria-label="Destroyer Aegis Tactical Radar & Strike Targeting Console"
    >
      <div className="radar-header">
        <div className="radar-title">
          <span className="radar-antenna-blip" aria-hidden="true" />
          <span className="eyebrow">AN/SPY-1D · Tactical Strike Radar</span>
        </div>
        <div className="radar-header-actions">
          <span className={`radar-status-pill ${radarTarget ? "is-locked" : ""}`}>
            {radarTarget ? "LOCKED" : "STANDBY"}
          </span>
          <button
            type="button"
            className="radar-minimize-btn"
            onClick={() => setIsMinimized(prev => !prev)}
            title={isMinimized ? "Expand radar [M]" : "Minimize radar [M]"}
          >
            {isMinimized ? "▲" : "▼"}
          </button>
        </div>
      </div>

      {!isMinimized && (
        <div className="radar-content">
          <div className="radar-scope-wrapper">
            <svg
              ref={svgRef}
              viewBox="0 0 220 220"
              className="radar-scope-svg"
              onClick={handleSvgClick}
              role="img"
              aria-label="Interactive Plan Position Indicator Radar Scope: click to lock cruise missile coordinates"
            >
              <defs>
                <radialGradient id={radarSweepGradId} cx="50%" cy="50%" r="50%">
                  <stop offset="0%" stopColor="#25ffe0" stopOpacity="0.45" />
                  <stop offset="85%" stopColor="#15b590" stopOpacity="0.12" />
                  <stop offset="100%" stopColor="#08382d" stopOpacity="0" />
                </radialGradient>
                <clipPath id="scope-clip">
                  <circle cx={cx} cy={cy} r={R} />
                </clipPath>
              </defs>

              {/* Scope background */}
              <circle cx={cx} cy={cy} r={R} className="radar-bezel-back" />

              {/* Range rings */}
              <g className="radar-grid" clipPath="url(#scope-clip)">
                <circle cx={cx} cy={cy} r={R * 0.25} className="radar-ring" />
                <circle cx={cx} cy={cy} r={R * 0.50} className="radar-ring" />
                <circle cx={cx} cy={cy} r={R * 0.75} className="radar-ring" />
                <circle cx={cx} cy={cy} r={R} className="radar-outer-ring" />

                {/* Crosshairs */}
                <line x1={cx - R} y1={cy} x2={cx + R} y2={cy} className="radar-crosshair" />
                <line x1={cx} y1={cy - R} x2={cx} y2={cy + R} className="radar-crosshair" />
                <line x1={cx - R * 0.707} y1={cy - R * 0.707} x2={cx + R * 0.707} y2={cy + R * 0.707} className="radar-subgrid" />
                <line x1={cx - R * 0.707} y1={cy + R * 0.707} x2={cx + R * 0.707} y2={cy - R * 0.707} className="radar-subgrid" />

                {/* Island Shoreline Terrain Radar Echo */}
                <polygon
                  points={islandSvgPolygon}
                  className="radar-island-fill"
                />
                <polygon
                  points={islandSvgPolygon}
                  className="radar-island-contour"
                />

                {/* Preset Landmark Echoes */}
                {RADAR_PRESETS.map(preset => {
                  const pt = worldToSvg(preset.x, preset.z);
                  if (!pt.inScope) return null;
                  const isLockedThis = radarTarget?.x === preset.x && radarTarget?.z === preset.z;
                  const isDestroyed = telemetry.destroyedTargets?.includes(preset.id);
                  return (
                    <g
                      key={preset.id}
                      className={`radar-poi-group${isLockedThis ? " is-locked" : ""}${isDestroyed ? " is-destroyed" : ""}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onLockTarget({
                          x: preset.x,
                          z: preset.z,
                          y: getWorldSurfaceHeight(preset.x, preset.z),
                          label: isDestroyed ? `${preset.name} (KIA)` : preset.name,
                          lockedAtTime: Date.now(),
                        });
                      }}
                    >
                      <circle cx={pt.x} cy={pt.y} r={isLockedThis ? 4.5 : isDestroyed ? 3.5 : 2.5} className="radar-poi-dot" />
                      <text x={pt.x + 4} y={pt.y - 3} className="radar-poi-label">
                        {isDestroyed ? `[X] ${preset.name}` : preset.name}
                      </text>
                    </g>
                  );
                })}

                {/* Strike Vector Line to Target */}
                {targetSvg && (
                  <line
                    x1={cx}
                    y1={cy}
                    x2={targetSvg.x}
                    y2={targetSvg.y}
                    className="radar-strike-vector"
                  />
                )}

                {/* In-Flight Active Missiles */}
                {activeMissiles.map((m, idx) => {
                  const mPt = worldToSvg(m.position.x, m.position.z);
                  if (!mPt.inScope) return null;
                  return (
                    <g key={idx} className="radar-airborne-missile">
                      <circle cx={mPt.x} cy={mPt.y} r={3} className="missile-blip" />
                      <circle cx={mPt.x} cy={mPt.y} r={6} className="missile-blip-pulse" />
                      <text x={mPt.x + 5} y={mPt.y + 3} className="missile-label">
                        TLAM-{idx + 1}
                      </text>
                    </g>
                  );
                })}

                {/* Target Locked Reticle */}
                {targetSvg && (
                  <g className="radar-target-reticle" transform={`translate(${targetSvg.x}, ${targetSvg.y})`}>
                    <circle r={7} className="reticle-outer" />
                    <circle r={3} className="reticle-core" />
                    <line x1={-10} y1={0} x2={-4} y2={0} className="reticle-arm" />
                    <line x1={4} y1={0} x2={10} y2={0} className="reticle-arm" />
                    <line x1={0} y1={-10} x2={0} y2={-4} className="reticle-arm" />
                    <line x1={0} y1={4} x2={0} y2={10} className="reticle-arm" />
                  </g>
                )}

                {/* Escort Ships in Formation */}
                {telemetry.formationShips?.map(ship => {
                  const pt = worldToSvg(ship.position.x, ship.position.z);
                  if (!pt.inScope) return null;
                  const shipAngle = headingUp ? ship.headingDegrees - headingDegrees : ship.headingDegrees;
                  return (
                    <g
                      key={ship.id}
                      transform={`translate(${pt.x}, ${pt.y}) rotate(${shipAngle})`}
                      className="radar-formation-ship"
                    >
                      <line x1={0} y1={0} x2={0} y2={-16} className="radar-heading-line" opacity={0.65} />
                      <polygon points="0,-6 -3.5,4 0,2 3.5,4" className="radar-ship-symbol" opacity={0.85} />
                    </g>
                  );
                })}

                {/* Destroyer Center Symbol and Heading Line */}
                <g transform={`translate(${cx}, ${cy}) rotate(${shipHeadingLineAngle})`}>
                  <line x1={0} y1={0} x2={0} y2={-28} className="radar-heading-line" />
                  <polygon points="0,-7 -4,5 0,3 4,5" className="radar-ship-symbol" />
                </g>

                {/* Sweeping Beam Scan */}
                <g className="radar-sweep-group" transform={`translate(${cx}, ${cy})`}>
                  <line x1={0} y1={0} x2={0} y2={-R} className="radar-sweep-line" />
                  <path
                    d={`M 0 0 L 0 ${-R} A ${R} ${R} 0 0 1 ${R * 0.45} ${-R * 0.89} Z`}
                    fill={`url(#${radarSweepGradId})`}
                    className="radar-sweep-wedge"
                  />
                </g>
              </g>

              {/* Compass Cardinal Markings */}
              <text x={cx} y={11} className="radar-cardinal">
                {headingUp ? "HDG" : "N"}
              </text>
              <text x={212} y={cy + 3} className="radar-cardinal">
                {headingUp ? "S" : "E"}
              </text>
              <text x={cx} y={218} className="radar-cardinal">
                {headingUp ? "AFT" : "S"}
              </text>
              <text x={8} y={cy + 3} className="radar-cardinal">
                {headingUp ? "P" : "W"}
              </text>

              {/* Scope Range Tag */}
              <text x={cx} y={cy - R + 14} className="radar-range-tag">
                {(range / 1000).toFixed(1)} KM
              </text>
            </svg>
          </div>

          {/* Radar scope mode controls */}
          <div className="radar-mode-row">
            <div className="radar-range-buttons">
              {RADAR_RANGES.map((r, i) => (
                <button
                  key={r}
                  type="button"
                  className={`radar-chip-button${rangeIndex === i ? " is-active" : ""}`}
                  onClick={() => setRangeIndex(i)}
                >
                  {(r / 1000).toFixed(1)}km
                </button>
              ))}
            </div>
            <button
              type="button"
              className={`radar-chip-button${headingUp ? " is-active" : ""}`}
              onClick={() => setHeadingUp(prev => !prev)}
              title="Toggle North-Up / Heading-Up"
            >
              {headingUp ? "Head-Up" : "North-Up"}
            </button>
          </div>

          {/* Target telemetry readouts */}
          <div className="radar-readouts">
            {radarTarget ? (
              <>
                <div className="radar-readout-item">
                  <span className="metric-label">Target</span>
                  <strong>{radarTarget.label ?? `X:${radarTarget.x} Z:${radarTarget.z}`}</strong>
                </div>
                <div className="radar-readout-item">
                  <span className="metric-label">Range</span>
                  <strong>
                    {(targetDistanceM / 1000).toFixed(2)} km <small>({(targetDistanceM / 1852).toFixed(2)} nm)</small>
                  </strong>
                </div>
                <div className="radar-readout-item">
                  <span className="metric-label">True / Rel Bearing</span>
                  <strong>
                    {Math.round(targetBearingTrue).toString().padStart(3, "0")}° T ·{" "}
                    {targetBearingRel > 180 ? `-${Math.round(360 - targetBearingRel)}°` : `+${Math.round(targetBearingRel)}°`}
                  </strong>
                </div>
                <div className="radar-readout-item">
                  <span className="metric-label">Missile ETA</span>
                  <strong className="eta-highlight">{missileEtaSeconds.toFixed(1)} s</strong>
                </div>
              </>
            ) : (
              <div className="radar-empty-hint">
                <span>Click anywhere on radar to lock strike coordinates</span>
              </div>
            )}
          </div>

          {/* Strategic POI Quick-Lock Buttons */}
          <div className="radar-preset-section">
            <span className="metric-label">Strategic Targets</span>
            <div className="radar-presets-grid">
              {RADAR_PRESETS.map(preset => {
                const isSelected = radarTarget?.x === preset.x && radarTarget?.z === preset.z;
                const isDestroyed = telemetry.destroyedTargets?.includes(preset.id);
                return (
                  <button
                    key={preset.id}
                    type="button"
                    className={`preset-button${isSelected ? " is-selected" : ""}${isDestroyed ? " is-destroyed" : ""}`}
                    onClick={() => {
                      onLockTarget({
                        x: preset.x,
                        z: preset.z,
                        y: getWorldSurfaceHeight(preset.x, preset.z),
                        label: isDestroyed ? `${preset.name} (KIA)` : preset.name,
                        lockedAtTime: Date.now(),
                      });
                    }}
                  >
                    {isDestroyed ? `[KIA] ${preset.name}` : preset.name}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Launch and Clear Actions */}
          <div className="radar-actions-row">
            <button
              type="button"
              className="radar-strike-button"
              disabled={missiles.forwardRemaining === 0 || missiles.cooldownSeconds > 0}
              onClick={() => onLaunchMissile("forward")}
              title="Launch cruise missile from Forward VLS bank [R]"
            >
              <span>VLS Forward</span>
              <kbd>R</kbd>
            </button>
            <button
              type="button"
              className="radar-strike-button"
              disabled={missiles.aftRemaining === 0 || missiles.cooldownSeconds > 0}
              onClick={() => onLaunchMissile("aft")}
              title="Launch cruise missile from Aft VLS bank [T]"
            >
              <span>VLS Aft</span>
              <kbd>T</kbd>
            </button>
            {radarTarget && (
              <button
                type="button"
                className="radar-clear-button"
                onClick={() => onLockTarget(null)}
                title="Clear current target lock"
              >
                Clear
              </button>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

