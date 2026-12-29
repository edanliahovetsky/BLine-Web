import { useEffect, useMemo, useRef, useState } from "react";
import { simulatePathWithTrace } from "../../core/sim";
import type { PathModel } from "../../core/model/path";
import { headingToStageRadians } from "../../canvas/geometry";
import type { ProjectConfig } from "../../core/model/project";
import {
  simulationEventKeysAtTime,
  simulationEventPulseAtTime,
  simulationEventMoments,
} from "../../canvas/simulationEventPulse";
import {
  activePathForProjectStore,
  projectStore,
} from "../../state/projectStore";
import { useStoreSelector } from "../../state/react";
import {
  anchorPositions,
  cornerReplayWindow,
  demonstrationPaths,
  practiceConfig,
  practicePoint,
  sampleAtTime,
} from "./tourScenario";
import { tourStore, type TourExperiment } from "./tourStore";

/** Both lanes use the production simulator and share an elapsed-time clock. */
export function TourLab({
  kind,
  example,
  onClose,
}: {
  kind: TourExperiment;
  example: boolean;
  onClose(): void;
}) {
  const panelRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const previous = document.activeElement;
    panelRef.current?.focus();
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected)
        previous.focus();
    };
  }, []);
  const project = useStoreSelector(projectStore, (state) => state.project);
  const reference = useStoreSelector(tourStore, (state) => state.reference);
  const current = activePathForProjectStore(projectStore.getState())?.path;
  const lanes = useMemo(() => {
    if (example) {
      const demo = demonstrationPaths(kind);
      return [demo.before, demo.after].map((path, index) => ({
        path,
        config: practiceConfig(),
        label: demo.labels[index],
      }));
    }
    if (!current || !project) return [];
    return [
      ...(reference ? [{ ...reference, label: "Before" }] : []),
      {
        path: current,
        config: project.config,
        label: reference ? "After" : "Current path",
      },
    ];
  }, [current, example, kind, project, reference]);
  const runs = useMemo(
    () =>
      lanes.map((lane) => ({
        ...lane,
        result: simulatePathWithTrace(lane.path, lane.config, { dt_s: 0.02 }),
      })),
    [lanes],
  );
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [slow, setSlow] = useState(false);
  const [focused, setFocused] = useState(
    kind === "handoff" || kind === "speed",
  );
  const windows = runs.map((run) =>
    focused
      ? cornerReplayWindow(run.result.trace, kind, run.path)
      : { start: 0, end: run.result.total_time_s },
  );
  const duration = Math.max(
    0,
    ...windows.map((range) => range.end - range.start),
  );
  useEffect(() => {
    if (!playing) return;
    let frame = 0;
    let previous: number | null = null;
    let elapsed = time;
    const tick = (now: number) => {
      elapsed = Math.min(
        duration,
        elapsed +
          (previous === null
            ? 0
            : ((now - previous) / 1000) * (slow ? 0.5 : 1)),
      );
      previous = now;
      setTime(elapsed);
      if (elapsed >= duration) {
        setPlaying(false);
        if (!example) tourStore.getState().recordAction("replay");
      } else frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
    // The clock owns time while playing. Seeking pauses first.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [duration, example, playing, slow, runs]);
  return (
    <section
      ref={panelRef}
      className="tour-lab"
      role="dialog"
      aria-modal="true"
      tabIndex={-1}
      onKeyDown={(event) => {
        if (event.key !== "Tab") return;
        const controls = Array.from(
          panelRef.current?.querySelectorAll<HTMLElement>(
            "button:not(:disabled), input:not(:disabled)",
          ) ?? [],
        );
        const first = controls[0];
        const last = controls.at(-1);
        if (
          !event.shiftKey &&
          (document.activeElement === last ||
            document.activeElement === panelRef.current)
        ) {
          event.preventDefault();
          first?.focus();
        }
        if (
          event.shiftKey &&
          (document.activeElement === first ||
            document.activeElement === panelRef.current)
        ) {
          event.preventDefault();
          last?.focus();
        }
      }}
      aria-label={example ? "Worked example" : "Compare runs"}
    >
      <header>
        <div>
          <small>{example ? "WORKED EXAMPLE" : "COMPARISON"}</small>
          <h3>
            {kind === "handoff"
              ? "Compare the turns"
              : kind === "speed"
                ? "Compare the speeds"
                : kind === "events"
                  ? "Compare event times"
                  : "Compare the heading"}
          </h3>
        </div>
        <button onClick={onClose} aria-label="Close comparison">
          ×
        </button>
      </header>
      <p>
        {example
          ? "Replay the two example paths."
          : reference
            ? "Replay the path before and after your changes."
            : "Save the current path, make an edit, then reopen this panel to compare."}
      </p>
      <div className="tour-lab__lanes">
        {runs.map((run, index) => (
          <div key={run.label}>
            <strong>{run.label}</strong>
            <RunView
              path={run.path}
              config={run.config}
              result={run.result}
              time={Math.min(windows[index].end, time + windows[index].start)}
            />
            <p>
              {run.result.total_time_s.toFixed(2)} s total ·{" "}
              {(
                sampleAtTime(run.result.trace, time + windows[index].start)
                  ?.speed_mps ?? 0
              ).toFixed(2)}{" "}
              m/s now
              {" · "}
              {(
                ((sampleAtTime(run.result.trace, time + windows[index].start)
                  ?.theta_rad ?? 0) *
                  180) /
                Math.PI
              ).toFixed(0)}
              ° heading
            </p>
            {kind === "events" &&
              simulationEventMoments(run.path, run.result.trace).map(
                (event, eventIndex) => (
                  <p key={eventIndex} className="tour-lab__event-time">
                    {event.key || "Unnamed event"}: {event.time.toFixed(2)} s ·{" "}
                    {event.distance.toFixed(2)} m along the route
                  </p>
                ),
              )}
          </div>
        ))}
      </div>
      <div className="tour-lab__controls">
        <button
          onClick={() => {
            if (time >= duration) setTime(0);
            setPlaying(!playing);
          }}
        >
          {playing ? "Pause" : "Replay"}
        </button>
        <label>
          <input
            type="checkbox"
            checked={slow}
            onChange={(event) => {
              setPlaying(false);
              setSlow(event.target.checked);
            }}
          />{" "}
          Half speed
        </label>
        {(kind === "handoff" || kind === "speed") && (
          <label>
            <input
              type="checkbox"
              checked={focused}
              onChange={(event) => {
                setPlaying(false);
                setTime(0);
                setFocused(event.target.checked);
              }}
            />{" "}
            Focus on corner
          </label>
        )}
        <input
          aria-label="Comparison timeline"
          type="range"
          min={0}
          max={duration}
          step={0.02}
          value={time}
          onChange={(event) => {
            setPlaying(false);
            setTime(Number(event.target.value));
          }}
        />
        {!example && !reference && (
          <button
            onClick={() => {
              if (current && project) {
                setPlaying(false);
                setTime(0);
                tourStore
                  .getState()
                  .captureReference({ path: current, config: project.config });
              }
            }}
          >
            Save current path
          </button>
        )}
      </div>
      {focused && (
        <p>
          Each run starts just before its turn. Total times cover the full path.
        </p>
      )}
    </section>
  );
}

function RunView({
  path,
  config,
  result,
  time,
}: {
  path: PathModel;
  config: ProjectConfig;
  result: ReturnType<typeof simulatePathWithTrace>;
  time: number;
}) {
  const robot = sampleAtTime(result.trace, time);
  const pulse = simulationEventPulseAtTime(path, result.trace, time);
  const robotPoint = robot ? practicePoint(robot.x_m, robot.y_m) : null;
  const planned = anchorPositions(path)
    .map((point) => practicePoint(point.x_meters, point.y_meters))
    .map((point) => `${point.x},${point.y}`)
    .join(" ");
  const actual = result.trace
    .map((point) => practicePoint(point.x_m, point.y_m))
    .map((point) => `${point.x},${point.y}`)
    .join(" ");
  return (
    <svg
      viewBox="3 0.6 14 8.1"
      role="img"
      aria-label="Simulated route and moving robot"
    >
      <rect x={3} y={0.6} width={14} height={8.1} fill="#101b24" />
      <rect
        x={9.7}
        y={4.8}
        width={2.2}
        height={2.4}
        fill="#714636"
        stroke="#d99a74"
        strokeWidth={0.035}
      />
      <text x={10.8} y={6.1} textAnchor="middle" fill="#ecc5ad" fontSize={0.32}>
        Structure
      </text>
      <polyline
        points={planned}
        fill="none"
        stroke="#71869a"
        strokeWidth={0.04}
        strokeDasharray=".15 .12"
      />
      <polyline
        points={actual}
        fill="none"
        stroke="#69d6b0"
        strokeWidth={0.055}
      />
      {anchorPositions(path).map((point) => (
        <circle
          key={point.index}
          cx={practicePoint(point.x_meters, point.y_meters).x}
          cy={practicePoint(point.x_meters, point.y_meters).y}
          r={0.12}
          fill="#c2d2dd"
        />
      ))}
      {robot && robotPoint && (
        <g
          transform={`translate(${robotPoint.x} ${robotPoint.y}) rotate(${(headingToStageRadians(robot.theta_rad) * 180) / Math.PI})`}
        >
          <rect
            x={-config.gui.robot.length_meters / 2}
            y={-config.gui.robot.width_meters / 2}
            width={config.gui.robot.length_meters}
            height={config.gui.robot.width_meters}
            rx={0.08}
            fill={pulse > 0.1 ? "#d185ff" : "#69d6b0"}
            opacity={0.9}
          />
          <path
            d="M 0,-.18 L .3,0 L 0,.18"
            fill="none"
            stroke="#13242d"
            strokeWidth={0.08}
          />
        </g>
      )}
      {pulse > 0.1 && robotPoint && (
        <text
          x={robotPoint.x}
          y={robotPoint.y - 0.8}
          textAnchor="middle"
          fontSize={0.35}
          fill="#e7baff"
        >
          {simulationEventKeysAtTime(path, result.trace, time).join(" · ")}
        </text>
      )}
    </svg>
  );
}
