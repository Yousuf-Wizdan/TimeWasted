// Browser adapter and single owner of the session in chrome.storage.session.
// Every state change goes through one serialized queue. The model stays pure.

import { createState, derive, hydrate, readTimer, reduce } from './lib/model.js';
import { TIMER_CHANGE_KEY } from './lib/timer.js';
import { canonicalUrl, normalizeVideoId } from './lib/youtube.js';

const KEY = 'study-zone:session';
const BADGE_AWAY = '#B0691B';
const BADGE_ON = '#245841';

let queue = Promise.resolve();
let bootstrapped = false;

function enqueue(task) {
  queue = queue.then(task, task).catch((error) => {
    console.error('[study-zone] queued task failed', error);
  });
  return queue;
}

function nowOf(event) {
  return Number.isFinite(event && event.now) ? event.now : Date.now();
}

async function load() {
  const stored = await chrome.storage.session.get(KEY);
  return hydrate(stored[KEY] || createState());
}

async function save(state) {
  await chrome.storage.session.set({ [KEY]: state });
}

function dispatch(event) {
  return enqueue(() => applyEvent(event));
}

async function applyEvent(event) {
  const current = await load();
  const next = reduce(current, { ...event, now: nowOf(event) });
  if (next !== current) {
    await save(next);
    const before = readTimer(current);
    const after = readTimer(next);
    if (Object.keys(after).some((key) => before[key] !== after[key])) {
      // Wake visible timers without exposing the session in storage.local.
      await chrome.storage.local.set({ [TIMER_CHANGE_KEY]: crypto.randomUUID() });
    }
  }
  await syncBadge(next);
  return next;
}

async function syncBadge(state) {
  const view = derive(state, Date.now());
  const away = view.status === 'running' && !view.onStudy;
  const text = away ? 'AWAY' : view.status === 'running' ? 'ON' : '';
  await chrome.action.setBadgeText({ text });
  await chrome.action.setBadgeBackgroundColor({ color: away ? BADGE_AWAY : BADGE_ON });
  await chrome.action.setTitle({
    title: away
      ? 'Study Zone: away from study'
      : view.status === 'running'
        ? 'Study Zone: on a study video'
        : 'Study Zone',
  });
}

async function listCandidates(state) {
  const tabs = await chrome.tabs.query({});
  const selected = new Set(state.targets.map((t) => `${t.tabId}:${t.videoId}`));
  const candidates = [];
  for (const tab of tabs) {
    if (tab.id === undefined) continue;
    const videoId = normalizeVideoId(tab.url);
    if (!videoId || selected.has(`${tab.id}:${videoId}`)) continue;
    candidates.push({
      tabId: tab.id,
      windowId: tab.windowId,
      videoId,
      title: tab.title || videoId,
      url: canonicalUrl(videoId),
    });
  }
  return candidates;
}

function getView() {
  return enqueue(async () => {
    const state = await load();
    const view = derive(state, Date.now());
    return {
      ...view,
      awaySince: state.awaySince,
      settledMs: state.settledMs,
      candidates: await listCandidates(state),
    };
  });
}

function getTimer() {
  return enqueue(async () => readTimer(await load()));
}

async function hasOpenPopup() {
  try {
    const contexts = await chrome.runtime.getContexts?.({ contextTypes: ['POPUP'] });
    return Array.isArray(contexts) && contexts.length > 0;
  } catch {
    return false;
  }
}

async function resolveFocusedWindow(windowId) {
  if (windowId !== null) return windowId;
  if (!(await hasOpenPopup())) return null;
  try {
    const last = await chrome.windows.getLastFocused();
    return last?.id ?? null;
  } catch {
    return null;
  }
}

async function applyWindowFocus(windowId, now = Date.now()) {
  let tab;
  if (windowId !== null) {
    try {
      [tab] = await chrome.tabs.query({ windowId, active: true });
    } catch {
      // The window may have closed before the query ran.
    }
  }
  if (tab?.id === undefined) {
    return applyEvent({ type: 'FOCUS', windowId, now });
  }
  return applyEvent({
    type: 'SEED',
    windowId,
    tabs: [{
      tabId: tab.id,
      windowId,
      videoId: normalizeVideoId(tab.url),
      active: true,
    }],
    now,
  });
}

function returnToStudy() {
  return enqueue(async () => {
    const state = await load();
    const view = derive(state, Date.now());
    const open = view.targets.filter((t) => t.status !== 'closed');
    const choice =
      open.find((t) => t.status === 'background') ||
      open.find((t) => t.status === 'moved') ||
      open[0] ||
      view.targets[0];

    if (!choice) return { ok: false, reason: 'empty' };

    let tab;
    try {
      tab = await chrome.tabs.get(choice.tabId);
    } catch {
      return { ok: false, reason: 'closed', target: choice };
    }

    const update = { active: true };
    if (normalizeVideoId(tab.url) !== choice.videoId) update.url = choice.url;
    const activeTab = await chrome.tabs.update(tab.id, update);
    let focusedWindow;
    try {
      focusedWindow = await chrome.windows.update(tab.windowId, { focused: true });
    } catch {
      // The tab may live in a window that is already being closed.
    }
    if (focusedWindow && (focusedWindow.focused || await hasOpenPopup()) && activeTab?.active) {
      await applyEvent({
        type: 'SEED',
        windowId: focusedWindow.id,
        tabs: [{
          tabId: activeTab.id,
          windowId: activeTab.windowId,
          videoId: normalizeVideoId(activeTab.url),
          active: true,
        }],
      });
    }
    return { ok: true, target: choice };
  });
}

function handleMessage(message, sender) {
  if (!message || sender.id !== chrome.runtime.id) return Promise.resolve({ ok: false });
  const extensionPage = sender.url?.startsWith(chrome.runtime.getURL(''));
  const topFramePage = sender.tab && sender.frameId === 0 && /^https?:\/\//.test(sender.url);
  if (message.type === 'GET_TIMER' && (extensionPage || topFramePage)) return getTimer();
  if (!extensionPage) return Promise.resolve({ ok: false });

  switch (message.type) {
    case 'GET_VIEW':
      return getView();
    case 'START':
      return dispatch({ type: 'START' }).then(() => ({ ok: true }));
    case 'END':
      return dispatch({ type: 'END' }).then(() => ({ ok: true }));
    case 'SET_SELECTION':
      return dispatch({ type: 'SET_SELECTION', targets: message.targets }).then(() => ({ ok: true }));
    case 'RETURN':
      return returnToStudy();
    default:
      return Promise.resolve({ ok: false });
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  handleMessage(message, sender).then(sendResponse, (error) => {
    console.error('[study-zone] message failed', error);
    sendResponse({ ok: false });
  });
  return true;
});

chrome.runtime.onInstalled.addListener(async () => {
  // Pages already open at install or reload missed declarative injection.
  const tabs = await chrome.tabs.query({ url: ['http://*/*', 'https://*/*'] });
  await Promise.allSettled(tabs.map(({ id: tabId }) =>
    chrome.scripting.executeScript({ target: { tabId }, files: ['ui/overlay.js'] })
  ));
});

chrome.runtime.onConnect?.addListener((port) => {
  if (port.name !== 'popup') return;
  port.onDisconnect.addListener(() => {
    const now = Date.now();
    enqueue(async () => {
      let lastFocused = null;
      try {
        lastFocused = await chrome.windows.getLastFocused();
      } catch {
        // All browser windows may be closed.
      }
      const windowId = await resolveFocusedWindow(lastFocused?.focused ? lastFocused.id : null);
      return applyWindowFocus(windowId, now);
    });
  });
});

chrome.windows.onFocusChanged.addListener((windowId) => {
  const now = Date.now();
  const rawWindowId = windowId === chrome.windows.WINDOW_ID_NONE ? null : windowId;
  return enqueue(async () => applyWindowFocus(await resolveFocusedWindow(rawWindowId), now));
});

chrome.tabs.onActivated.addListener(({ tabId, windowId }) => {
  const now = Date.now();
  return enqueue(async () => {
    const event = { type: 'TAB_ACTIVATED', tabId, windowId, now };
    let tab;
    try {
      tab = await chrome.tabs.get(tabId);
    } catch {
      // Tab closed between the activation and the read; onRemoved will settle it.
      return applyEvent(event);
    }
    return applyEvent({ ...event, videoId: normalizeVideoId(tab.url) });
  });
});

chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  const now = Date.now();
  if (changeInfo.url === undefined && changeInfo.status !== 'complete') return;
  const url = changeInfo.url !== undefined ? changeInfo.url : tab.url;
  await dispatch({
    type: 'TAB_URL',
    tabId,
    videoId: normalizeVideoId(url),
    windowId: tab.windowId ?? null,
    now,
  });
});

chrome.tabs.onMoved.addListener((tabId, moveInfo) => {
  dispatch({ type: 'TAB_WINDOW', tabId, windowId: moveInfo.newWindowId, now: Date.now() });
});

chrome.tabs.onRemoved.addListener((tabId) => {
  dispatch({ type: 'TAB_REMOVED', tabId, now: Date.now() });
});

chrome.windows.onRemoved.addListener((windowId) => {
  dispatch({ type: 'WINDOW_REMOVED', windowId, now: Date.now() });
});

// History-state changes (SPA navigation and YouTube's own in-page routing)
// are not always reported by tabs.onUpdated.
const YOUTUBE_FILTER = {
  url: [{ hostContains: 'youtube.com' }, { hostContains: 'youtu.be' }],
};
for (const event of [chrome.webNavigation.onCommitted, chrome.webNavigation.onHistoryStateUpdated]) {
  event.addListener((details) => {
    if (details.frameId !== 0) return;
    dispatch({
      type: 'TAB_URL',
      tabId: details.tabId,
      videoId: normalizeVideoId(details.url),
      windowId: null,
      now: Date.now(),
    });
  }, YOUTUBE_FILTER);
}

// Seed current browser facts once per worker instance. Full browser restarts
// clear storage.session, so a fresh worker always begins in the idle state.
if (!bootstrapped) {
  bootstrapped = true;
  const now = Date.now();
  enqueue(async () => {
    let lastFocused = null;
    let tabs = [];
    try {
      lastFocused = await chrome.windows.getLastFocused();
      tabs = await chrome.tabs.query({});
    } catch (error) {
      console.warn('[study-zone] could not seed browser state', error);
    }
    await applyEvent({
      type: 'SEED',
      windowId: await resolveFocusedWindow(lastFocused && lastFocused.focused ? lastFocused.id : null),
      tabs: tabs.map((tab) => ({
        tabId: tab.id,
        windowId: tab.windowId,
        videoId: normalizeVideoId(tab.url),
        active: tab.active === true,
      })),
      now,
    });
  });
}
