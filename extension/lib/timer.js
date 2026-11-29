export const TIMER_ENABLED_KEY = 'study-zone:timer-enabled';
export const TIMER_POSITION_KEY = 'study-zone:timer-position';
export const TIMER_COMPACT_KEY = 'study-zone:timer-compact';
export const TIMER_CHANGE_KEY = 'study-zone:timer-change';
export const WELCOME_DURATION_MS = 700;
export const NUDGE_DELAY_KEY = 'study-zone:nudge-delay';
export const DEFAULT_NUDGE_DELAY = 60_000;

const nudgeDelays = new Set([0, 30_000, DEFAULT_NUDGE_DELAY, 120_000, 300_000]);

export function readNudgeDelay(value) {
  return nudgeDelays.has(value) ? value : DEFAULT_NUDGE_DELAY;
}

export function nudgeIsDue(clock, now, delay) {
  return delay > 0 &&
    clock.status === 'running' &&
    !clock.onStudy &&
    clock.awaySince !== null &&
    !clock.nudgeDismissed &&
    now - clock.awaySince >= delay;
}

export function readDurations({ status, onStudy, awaySince, settledMs }, now) {
  const awayMs = status === 'running' && !onStudy && awaySince !== null
    ? Math.max(0, now - awaySince)
    : 0;
  return { awayMs, totalMs: settledMs + awayMs };
}

export function readSessionDurations(clock, now) {
  const { awayMs, totalMs } = readDurations(clock, now);
  const elapsedMs = now - (clock.sessionStartedAt ?? now);
  const sessionTotalMs = clock.status === 'running' ? Math.max(elapsedMs, totalMs) : 0;
  const studyMs = Math.max(0, sessionTotalMs - totalMs);
  return { awayMs, totalMs, studyMs, sessionTotalMs };
}

export function formatDuration(ms) {
  const seconds = Math.floor(Math.max(0, ms) / 1000);
  const minutes = Math.floor(seconds / 60);
  return `${String(minutes).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
}
