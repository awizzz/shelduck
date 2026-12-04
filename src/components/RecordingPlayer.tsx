import { useEffect, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import { Unicode11Addon } from "@xterm/addon-unicode11";
import { Pause, Play, RotateCcw } from "lucide-react";
import { t } from "../i18n";
import { play, type Cast, type Player, type PlayerState } from "../recording";
import { resolveTheme, xtermTheme } from "../themes";
import type { AppearancePreferences } from "../types";

const SPEEDS = [1, 2, 4];
/** Room left around the recording when it's scaled down to fit. */
const MARGIN = 24;

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;

interface RecordingPlayerProps {
  cast: Cast;
  name: string;
  preferences: AppearancePreferences;
  focused: boolean;
  onFocus: () => void;
}

/**
 * A recording played back in a pane, at the size it was recorded and scaled down when the
 * pane is smaller. Space pauses.
 */
export default function RecordingPlayer({ cast, name, preferences, focused, onFocus }: RecordingPlayerProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const terminalRef = useRef<Terminal | null>(null);
  const playerRef = useRef<Player | null>(null);
  const preferencesRef = useRef(preferences);
  preferencesRef.current = preferences;
  const [state, setState] = useState<PlayerState>({ playing: false, time: 0, duration: 0, speed: 1 });
  const [scale, setScale] = useState(1);
  const theme = resolveTheme(preferences.themeId, preferences.customThemes);

  useEffect(() => {
    const view = viewRef.current;
    const stage = stageRef.current;
    if (!view || !stage) return;
    const look = preferencesRef.current;
    const terminal = new Terminal({
      allowProposedApi: true,
      cols: cast.width,
      rows: cast.height,
      disableStdin: true,
      cursorBlink: false,
      scrollback: 0,
      fontFamily: `${look.fontFamily}, "Shelduck Symbols"`,
      fontSize: look.fontSize,
      lineHeight: look.lineHeight,
      drawBoldTextInBrightColors: false,
      minimumContrastRatio: 1,
      theme: xtermTheme(resolveTheme(look.themeId, look.customThemes), look.accent),
    });
    terminal.loadAddon(new Unicode11Addon());
    terminal.unicode.activeVersion = "11";
    terminal.open(stage);
    terminalRef.current = terminal;

    // The stage takes the recording's size, so it centers; a transform then scales it into the pane.
    const fit = () => {
      const screen = stage.querySelector<HTMLElement>(".xterm-screen");
      if (!screen?.offsetWidth) return;
      stage.style.width = `${screen.offsetWidth}px`;
      stage.style.height = `${screen.offsetHeight}px`;
      const room = view.getBoundingClientRect();
      setScale(Math.min(1, (room.width - MARGIN) / screen.offsetWidth, (room.height - MARGIN) / screen.offsetHeight));
    };
    const observer = new ResizeObserver(fit);
    observer.observe(view);
    requestAnimationFrame(fit);
    void document.fonts.ready.then(fit);
    const player = play(cast, {
      write: (data) => terminal.write(data),
      resize: (cols, rows) => {
        terminal.resize(cols, rows);
        requestAnimationFrame(fit);
      },
      reset: () => terminal.reset(),
    }, setState);
    playerRef.current = player;
    return () => {
      player.dispose();
      observer.disconnect();
      terminal.dispose();
      terminalRef.current = null;
      playerRef.current = null;
    };
  }, [cast]);

  useEffect(() => {
    const terminal = terminalRef.current;
    if (terminal) terminal.options.theme = xtermTheme(theme, preferences.accent);
  }, [theme, preferences.accent]);

  useEffect(() => {
    if (focused) hostRef.current?.focus({ preventScroll: true });
  }, [focused]);

  const toggle = () => playerRef.current?.toggle();
  const nextSpeed = SPEEDS[(SPEEDS.indexOf(state.speed) + 1) % SPEEDS.length]!;
  const played = state.duration ? Math.min(100, (state.time / state.duration) * 100) : 0;

  return (
    <div
      ref={hostRef}
      className="player"
      tabIndex={0}
      aria-label={t("Recording {name}", { name })}
      onMouseDown={onFocus}
      onKeyDown={(event) => {
        if (event.key !== " ") return;
        event.preventDefault();
        toggle();
      }}
    >
      <div ref={viewRef} className="player__view" style={{ background: theme.background }} onClick={toggle}>
        <div ref={stageRef} className="player__stage" style={{ transform: `scale(${scale})` }} />
      </div>
      <div className="player__bar">
        <button className="icon-button" type="button" title={`${state.playing ? t("Pause") : t("Play")} (Space)`} aria-label={state.playing ? t("Pause") : t("Play")} onClick={toggle}>
          {state.playing ? <Pause size={15} /> : <Play size={15} />}
        </button>
        <button className="icon-button" type="button" title={t("From the start")} aria-label={t("Play from the start")} onClick={() => playerRef.current?.restart()}>
          <RotateCcw size={14} />
        </button>
        <span className="player__time">{clock(state.time)} / {clock(state.duration)}</span>
        <div className="player__track" aria-hidden="true"><div style={{ width: `${played}%` }} /></div>
        <button className="player__speed" type="button" title={t("Playback speed")} aria-label={t("Speed {speed}×, change to {next}×", { speed: state.speed, next: nextSpeed })} onClick={() => playerRef.current?.setSpeed(nextSpeed)}>
          {state.speed}×
        </button>
        <span className="player__name" title={name}>{name}</span>
      </div>
    </div>
  );
}
