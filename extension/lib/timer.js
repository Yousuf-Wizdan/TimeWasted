export const TIMER_ENABLED_KEY = 'study-zone:timer-enabled';
export const TIMER_POSITION_KEY = 'study-zone:timer-position';
export const TIMER_CHANGE_KEY = 'study-zone:timer-change';

export function readDurations({ status, onStudy, awaySince, settledMs }, now) {
  const awayMs = status === 'running' && !onStudy && awaySince !== null
    ? Math.max(0, now - awaySince)
    : 0;
  return { awayMs, totalMs: settledMs + awayMs };
}

export function formatDuration(ms) {
  const seconds = Math.floor(Math.max(0, ms) / 1000);
  const minutes = Math.floor(seconds / 60);
  return `${String(minutes).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
}
