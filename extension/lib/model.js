// Pure domain model. No browser APIs, no clock, no side effects.
// Time is supplied by the caller as `now` (epoch milliseconds).

import { canonicalUrl, isValidVideoId } from './youtube.js';

export const STATE_VERSION = 1;
export const MAX_TARGETS = 2;

const int = (value) => (Number.isInteger(value) ? value : null);
const finite = (value) => (Number.isFinite(value) ? value : null);

export function createState() {
  return {
    version: STATE_VERSION,
    status: 'idle',
    targets: [],
    // Current browser facts, keyed by tab id and normalized video id.
    tabs: {},
    focusedWindowId: null,
    activeTabByWindow: {},
    settledMs: 0,
    awaySince: null,
  };
}

function parseTargets(raw) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const targets = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const tabId = int(item.tabId);
    if (tabId === null || !isValidVideoId(item.videoId)) continue;
    const key = `${tabId}:${item.videoId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    targets.push({
      tabId,
      videoId: item.videoId,
      title: typeof item.title === 'string' ? item.title : '',
      url: canonicalUrl(item.videoId),
    });
    if (targets.length === MAX_TARGETS) break;
  }
  return targets;
}

function parseTabs(raw) {
  const tabs = {};
  if (!raw || typeof raw !== 'object') return tabs;
  for (const [key, value] of Object.entries(raw)) {
    const tabId = int(Number(key));
    if (tabId === null || !value || typeof value !== 'object') continue;
    tabs[tabId] = {
      videoId: isValidVideoId(value.videoId) ? value.videoId : null,
      windowId: int(value.windowId),
    };
  }
  return tabs;
}

function parseActiveTabs(raw) {
  const active = {};
  if (!raw || typeof raw !== 'object') return active;
  for (const [key, value] of Object.entries(raw)) {
    const windowId = int(Number(key));
    const tabId = int(value);
    if (windowId !== null && tabId !== null) active[windowId] = tabId;
  }
  return active;
}

/** Validate a stored snapshot at the storage boundary. */
export function hydrate(raw) {
  if (!raw || typeof raw !== 'object' || raw.version !== STATE_VERSION) return createState();
  const settledMs = finite(raw.settledMs);
  const awaySince = finite(raw.awaySince);
  return {
    version: STATE_VERSION,
    status: raw.status === 'running' ? 'running' : 'idle',
    targets: parseTargets(raw.targets),
    tabs: parseTabs(raw.tabs),
    focusedWindowId: int(raw.focusedWindowId),
    activeTabByWindow: parseActiveTabs(raw.activeTabByWindow),
    settledMs: settledMs !== null && settledMs >= 0 ? settledMs : 0,
    awaySince: stateAwayIsValid(raw.status, awaySince) ? awaySince : null,
  };
}

function stateAwayIsValid(status, awaySince) {
  return status === 'running' && awaySince !== null;
}

/** The selected target the user is currently watching, or null. */
export function onStudyTarget(state) {
  if (state.status !== 'running') return null;
  if (state.focusedWindowId === null) return null;
  const tabId = state.activeTabByWindow[state.focusedWindowId];
  if (tabId === undefined) return null;
  const tab = state.tabs[tabId];
  if (!tab || !isValidVideoId(tab.videoId)) return null;
  return state.targets.find((t) => t.tabId === tabId && t.videoId === tab.videoId) || null;
}

/**
 * Settle exactly one away interval. Repeated events in the same condition are
 * no-ops, so retries and duplicate browser events cannot double-count time.
 */
function settle(state, now) {
  if (state.status !== 'running' || now === null) return state;
  if (onStudyTarget(state)) {
    if (state.awaySince === null) return state;
    return {
      ...state,
      settledMs: state.settledMs + Math.max(0, now - state.awaySince),
      awaySince: null,
    };
  }
  if (state.awaySince === null) return { ...state, awaySince: now };
  return state;
}

export function reduce(state, event) {
  if (!event || typeof event.type !== 'string') return state;
  const now = finite(event.now);

  switch (event.type) {
    case 'SEED': {
      const tabs = { ...state.tabs };
      const activeTabByWindow = { ...state.activeTabByWindow };
      for (const obs of Array.isArray(event.tabs) ? event.tabs : []) {
        if (!obs || typeof obs !== 'object') continue;
        const tabId = int(obs.tabId);
        if (tabId === null) continue;
        const windowId = int(obs.windowId);
        tabs[tabId] = {
          videoId: isValidVideoId(obs.videoId) ? obs.videoId : null,
          windowId,
        };
        if (obs.active === true && windowId !== null) activeTabByWindow[windowId] = tabId;
      }
      return settle(
        {
          ...state,
          tabs,
          activeTabByWindow,
          focusedWindowId: int(event.windowId),
        },
        now
      );
    }

    case 'FOCUS':
      // A null window id is WINDOW_ID_NONE: another app has focus, so away.
      return settle({ ...state, focusedWindowId: int(event.windowId) }, now);

    case 'TAB_ACTIVATED': {
      const tabId = int(event.tabId);
      const windowId = int(event.windowId);
      if (tabId === null || windowId === null) return state;
      const tabs = { ...state.tabs };
      const previous = tabs[tabId] || { videoId: null, windowId: null };
      // The adapter reads the URL before announcing activation, so one event
      // carries both facts and cannot open a phantom away interval between them.
      const videoId = Object.prototype.hasOwnProperty.call(event, 'videoId')
        ? isValidVideoId(event.videoId)
          ? event.videoId
          : null
        : previous.videoId;
      tabs[tabId] = { videoId, windowId };
      return settle(
        {
          ...state,
          tabs,
          activeTabByWindow: { ...state.activeTabByWindow, [windowId]: tabId },
        },
        now
      );
    }

    case 'TAB_URL': {
      const tabId = int(event.tabId);
      if (tabId === null) return state;
      const tabs = { ...state.tabs };
      const previous = tabs[tabId] || { videoId: null, windowId: null };
      tabs[tabId] = {
        videoId: isValidVideoId(event.videoId) ? event.videoId : null,
        windowId: int(event.windowId) ?? previous.windowId,
      };
      return settle({ ...state, tabs }, now);
    }

    case 'TAB_WINDOW': {
      const tabId = int(event.tabId);
      const windowId = int(event.windowId);
      if (tabId === null || windowId === null || !state.tabs[tabId]) return state;
      const activeTabByWindow = { ...state.activeTabByWindow };
      for (const [key, value] of Object.entries(activeTabByWindow)) {
        if (value === tabId) delete activeTabByWindow[key];
      }
      if (Object.values(state.activeTabByWindow).includes(tabId)) {
        activeTabByWindow[windowId] = tabId;
      }
      return settle(
        {
          ...state,
          tabs: {
            ...state.tabs,
            [tabId]: { ...state.tabs[tabId], windowId },
          },
          activeTabByWindow,
        },
        now
      );
    }

    case 'TAB_REMOVED': {
      const tabId = int(event.tabId);
      if (tabId === null) return state;
      const tabs = { ...state.tabs };
      delete tabs[tabId];
      const activeTabByWindow = {};
      for (const [key, value] of Object.entries(state.activeTabByWindow)) {
        if (value !== tabId) activeTabByWindow[key] = value;
      }
      // Keep the target. A closed tab stays away until the user replaces it.
      return settle({ ...state, tabs, activeTabByWindow }, now);
    }

    case 'WINDOW_REMOVED': {
      const windowId = int(event.windowId);
      if (windowId === null) return state;
      const tabs = {};
      for (const [key, value] of Object.entries(state.tabs)) {
        if (value.windowId !== windowId) tabs[key] = value;
      }
      const activeTabByWindow = { ...state.activeTabByWindow };
      delete activeTabByWindow[windowId];
      return settle(
        {
          ...state,
          tabs,
          activeTabByWindow,
          focusedWindowId: state.focusedWindowId === windowId ? null : state.focusedWindowId,
        },
        now
      );
    }

    case 'SET_SELECTION': {
      const targets = parseTargets(event.targets);
      const settled = settle({ ...state, targets }, now);
      return settled;
    }

    case 'START': {
      const started = {
        ...state,
        status: 'running',
        targets: parseTargets(state.targets),
        settledMs: 0,
        awaySince: null,
      };
      return settle(started, now);
    }

    case 'END': {
      const settled = settle(state, now);
      return {
        ...settled,
        status: 'idle',
        settledMs: 0,
        awaySince: null,
      };
    }

    default:
      return state;
  }
}

/** Read-only view for the popup. Never mutates the session. */
export function derive(state, now) {
  const nowMs = finite(now) ?? 0;
  const active = onStudyTarget(state);
  const onStudy = active !== null;
  const awayMs =
    state.status === 'running' && !onStudy && state.awaySince !== null
      ? Math.max(0, nowMs - state.awaySince)
      : 0;

  const targets = state.targets.map((target) => {
    const tab = state.tabs[target.tabId];
    const present = Boolean(tab && tab.videoId === target.videoId);
    const watching = Boolean(active && active.tabId === target.tabId);
    const status = !tab ? 'closed' : !present ? 'moved' : watching ? 'watching' : 'background';
    return { ...target, status };
  });

  return {
    status: state.status,
    onStudy,
    awayMs,
    totalMs: state.settledMs + awayMs,
    targets,
  };
}

export function formatDuration(ms) {
  const seconds = Math.floor(Math.max(0, ms) / 1000);
  const minutes = Math.floor(seconds / 60);
  return `${String(minutes).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
}
