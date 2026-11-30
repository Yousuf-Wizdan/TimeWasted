// Browser adapter and single owner of the session in chrome.storage.session.
// Every state change goes through one serialized queue. The model stays pure.

import { createState, derive, hydrate, onStudyTarget, readTimer, reduce } from './lib/model.js';
import { DISTRACTION_DOMAINS_KEY, matchesDistractionDomain, readDistractionDomains } from './lib/distractions.js';
import { DESKTOP_NUDGE_KEY, NUDGE_DELAY_KEY, TIMER_CHANGE_KEY, TIMER_ENABLED_KEY, nudgeIsDue, readNudgeDelay } from './lib/timer.js';
import { normalizeStudyUrl } from './lib/study-url.js';

const KEY = 'study-zone:session';
const BADGE_AWAY = '#B0691B';
const BADGE_ON = '#245841';
const BREAK_ALARM = 'study-zone:break';
const DESKTOP_ALARM = 'study-zone:desktop-nudge';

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
  const now = nowOf(event);
  const current = await load();
  const next = reduce(current, { ...event, now });
  if (next !== current) {
    await save(next);
    const before = readTimer(current);
    const after = readTimer(next);
    if (event.type === 'SET_SELECTION' || current.welcome !== next.welcome ||
        Object.keys(after).some((key) => before[key] !== after[key])) {
      // Wake visible timers without exposing the session in storage.local.
      await chrome.storage.local.set({ [TIMER_CHANGE_KEY]: crypto.randomUUID() });
    }
  }
  await syncBadge(next);
  if (event.type === 'CLOCK' || event.type === 'SEED' || current.status !== next.status ||
      current.breakEndsAt !== next.breakEndsAt || current.appAwaySince !== next.appAwaySince ||
      current.awaySince !== next.awaySince) {
    await syncReminders(current, next, now);
  }
  return next;
}

async function scheduleAlarm(name, when) {
  const alarm = await chrome.alarms.get(name);
  if (when === null) {
    if (alarm) await chrome.alarms.clear(name);
  } else if (!alarm || alarm.scheduledTime !== when) {
    await chrome.alarms.create(name, { when });
  }
}

function desktopNotificationId(state) {
  return `${DESKTOP_ALARM}:${state.sessionStartedAt}:${state.awaySince}:${state.appAwaySince}`;
}

async function notify(id, title, message) {
  try {
    await chrome.notifications.create(id, {
      type: 'basic', iconUrl: 'ui/notification.png', title, message,
    });
  } catch (error) {
    console.warn('[study-zone] notification unavailable', error);
  }
}

async function syncReminders(before, state, now) {
  await scheduleAlarm(BREAK_ALARM, state.breakEndsAt);
  if (state.status !== 'running' || state.breakEndsAt !== null) {
    if (before.status !== state.status || before.breakEndsAt !== state.breakEndsAt) {
      await chrome.notifications.clear(BREAK_ALARM);
    }
  } else if (before.breakEndsAt !== null && now >= before.breakEndsAt) {
    await notify(BREAK_ALARM, 'Your break is over', 'Study Zone has resumed tracking your session.');
  }

  const settings = await chrome.storage.local.get([DESKTOP_NUDGE_KEY, NUDGE_DELAY_KEY]);
  const delay = readNudgeDelay(settings[NUDGE_DELAY_KEY]);
  const enabled = settings[DESKTOP_NUDGE_KEY] === true && delay > 0;
  if (before.desktopNudged && before.appAwaySince !== null &&
      (!enabled || before.appAwaySince !== state.appAwaySince || before.awaySince !== state.awaySince)) {
    await chrome.notifications.clear(desktopNotificationId(before));
  }

  const deadline = enabled && state.appAwaySince !== null && !state.desktopNudged
    ? state.appAwaySince + delay : null;
  if (deadline === null || deadline > now) {
    await scheduleAlarm(DESKTOP_ALARM, deadline);
    return;
  }
  await scheduleAlarm(DESKTOP_ALARM, null);
  const window = await chrome.windows.getLastFocused().catch(() => null);
  if (!window || window.focused || await hasOpenPopup()) return;
  await save({ ...state, desktopNudged: true });
  await notify(desktopNotificationId(state), 'Ready to get back to study?', 'Click to return to your study tab.');
}

async function syncBadge(state) {
  const view = derive(state, Date.now());
  const onBreak = view.breakEndsAt !== null;
  const away = view.status === 'running' && !onBreak && !view.onStudy;
  const text = onBreak ? 'BRK' : away ? 'AWAY' : view.status === 'running' ? 'ON' : '';
  await chrome.action.setBadgeText({ text });
  await chrome.action.setBadgeBackgroundColor({ color: away ? BADGE_AWAY : BADGE_ON });
  await chrome.action.setTitle({
    title: onBreak ? 'Study Zone: on a break' : away
      ? 'Study Zone: away from study'
      : view.status === 'running'
        ? 'Study Zone: on a study tab'
        : 'Study Zone',
  });
}

async function listCandidates(state) {
  const tabs = await chrome.tabs.query({});
  const selected = new Set(state.targets.map((t) => `${t.tabId}:${t.url}`));
  const candidates = [];
  for (const tab of tabs) {
    if (tab.id === undefined) continue;
    const url = normalizeStudyUrl(tab.url);
    if (!url || selected.has(`${tab.id}:${url}`)) continue;
    candidates.push({
      tabId: tab.id,
      url,
      title: tab.title || url,
    });
  }
  return candidates;
}

function getView() {
  return enqueue(async () => {
    const now = Date.now();
    const state = reduce(await load(), { type: 'CLOCK', now });
    const view = derive(state, now);
    return {
      ...view,
      sessionStartedAt: state.sessionStartedAt,
      awaySince: state.awaySince,
      settledMs: state.settledMs,
      breakMs: state.breakMs,
      candidates: await listCandidates(state),
    };
  });
}

async function distractionPause(state, tabId, url) {
  const studyUrl = normalizeStudyUrl(url);
  if (state.status !== 'running' || state.breakEndsAt !== null || !studyUrl ||
      state.targets.some((target) => target.tabId === tabId && target.url === studyUrl)) return false;
  const settings = await chrome.storage.local.get(DISTRACTION_DOMAINS_KEY);
  return matchesDistractionDomain(url, readDistractionDomains(settings[DISTRACTION_DOMAINS_KEY]));
}

function getTimer(sender, pageUrl) {
  return enqueue(async () => {
    const state = reduce(await load(), { type: 'CLOCK', now: Date.now() });
    const active = onStudyTarget(state);
    const timer = readTimer(state, active);
    if (await distractionPause(state, sender.tab?.id, pageUrl)) {
      return { ...timer, pauseSession: state.sessionStartedAt };
    }
    const welcome = state.welcome;
    if (welcome && welcome.tabId === sender.tab?.id && welcome.until > Date.now() &&
        active?.url === normalizeStudyUrl(sender.url) &&
        (!welcome.documentId || welcome.documentId === sender.documentId)) {
      if (!welcome.documentId && sender.documentId) {
        await save({ ...state, welcome: { ...welcome, documentId: sender.documentId } });
      }
      return { ...timer, welcomeUntil: welcome.until };
    }
    return timer;
  });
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
      url: normalizeStudyUrl(tab.url),
      active: true,
    }],
    now,
  });
}

async function returnToStudy(state) {
  const view = derive(state, Date.now());
  const open = view.targets.filter((t) => t.status !== 'closed');
  const choice =
    open.find((t) => t.status === 'background') ||
    open.find((t) => t.status === 'moved') ||
    open[0] ||
    view.targets[0];

  if (!choice) return { ok: false, reason: 'empty' };

  let tab;
  let activeTab;
  try {
    tab = await chrome.tabs.get(choice.tabId);
    const update = { active: true };
    if (normalizeStudyUrl(tab.url) !== choice.url) update.url = choice.url;
    activeTab = await chrome.tabs.update(tab.id, update);
  } catch {
    return { ok: false, reason: 'closed', target: choice };
  }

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
        url: normalizeStudyUrl(activeTab.url),
        active: true,
      }],
    });
  }
  return { ok: true, target: choice };
}

async function focusedSenderTab(sender, url = sender.url) {
  const focused = await chrome.windows.getLastFocused();
  if (!focused?.focused || focused.id !== sender.tab.windowId) return null;
  const [tab] = await chrome.tabs.query({ windowId: focused.id, active: true });
  return tab?.id === sender.tab.id && tab.url === url ? tab : null;
}

function actFromTimer(message, sender) {
  return enqueue(async () => {
    const state = reduce(await load(), { type: 'CLOCK', now: Date.now() });
    const timer = readTimer(state);
    if (timer.status !== 'running' || timer.breakEndsAt !== null || timer.onStudy || timer.awaySince === null ||
        timer.awaySince !== message.awaySince) return { ok: false };

    const settings = await chrome.storage.local.get([TIMER_ENABLED_KEY, NUDGE_DELAY_KEY]);
    if (settings[TIMER_ENABLED_KEY] === false) return { ok: false };
    const fromNudge = message.type !== 'RETURN';
    if (fromNudge && !nudgeIsDue(timer, Date.now(), readNudgeDelay(settings[NUDGE_DELAY_KEY]))) {
      return { ok: false };
    }

    const tab = await focusedSenderTab(sender);
    if (!tab) return { ok: false };
    const url = normalizeStudyUrl(tab.url);
    if (state.targets.some((target) => target.tabId === tab.id && target.url === url)) {
      return { ok: false };
    }

    if (message.type !== 'NUDGE_DISMISS') {
      const result = await returnToStudy(state);
      if (!result.ok) return { ok: false, reason: fromNudge ? 'unavailable' : result.reason };
    }
    if (fromNudge) await applyEvent({ type: 'DISMISS_NUDGE', awaySince: message.awaySince });
    return { ok: true };
  });
}

function handleMessage(message, sender) {
  if (!message || sender.id !== chrome.runtime.id) return Promise.resolve({ ok: false });
  const extensionPage = sender.url?.startsWith(chrome.runtime.getURL(''));
  const topFramePage = Number.isInteger(sender.tab?.id) && sender.frameId === 0 &&
    /^https?:\/\//.test(sender.url) && (!sender.documentLifecycle || sender.documentLifecycle === 'active');
  if (message.type === 'GET_TIMER' && (extensionPage || topFramePage)) return getTimer(sender, message.pageUrl);
  if (topFramePage && message.type === 'RETURN_FROM_PAUSE') {
    return enqueue(async () => {
      const state = reduce(await load(), { type: 'CLOCK', now: Date.now() });
      if (state.sessionStartedAt !== message.session) return { ok: false };
      const tab = await focusedSenderTab(sender, message.pageUrl);
      if (!tab || !(await distractionPause(state, tab.id, tab.url))) return { ok: false };
      const { ok } = await returnToStudy(state);
      return { ok };
    });
  }
  if (topFramePage && ['RETURN', 'NUDGE_RETURN', 'NUDGE_DISMISS'].includes(message.type)) {
    return actFromTimer(message, sender);
  }
  if (!extensionPage) return Promise.resolve({ ok: false });

  switch (message.type) {
    case 'GET_VIEW':
      return getView();
    case 'START':
      return dispatch({ type: 'START', goal: message.goal }).then(() => ({ ok: true }));
    case 'END':
      return dispatch({ type: 'END' }).then(() => ({ ok: true }));
    case 'START_BREAK':
      return dispatch({ type: 'START_BREAK' }).then(() => ({ ok: true }));
    case 'RESUME_STUDY':
      return enqueue(async () => {
        const state = await applyEvent({ type: 'RESUME_STUDY' });
        if (state.status !== 'running') return { ok: false };
        if (onStudyTarget(state)) return { ok: true };
        return returnToStudy(state);
      });
    case 'SET_GOAL_OUTCOME':
      return dispatch({ type: 'SET_GOAL_OUTCOME', outcome: message.outcome }).then(() => ({ ok: true }));
    case 'SET_SELECTION':
      return dispatch({ type: 'SET_SELECTION', targets: message.targets }).then(() => ({ ok: true }));
    case 'RETURN':
      return enqueue(async () => returnToStudy(await load()));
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

chrome.alarms.onAlarm.addListener(({ name }) => {
  if (name === BREAK_ALARM || name === DESKTOP_ALARM) return dispatch({ type: 'CLOCK' });
});

chrome.notifications.onClicked.addListener((id) => {
  if (!id.startsWith(`${DESKTOP_ALARM}:`)) return;
  return enqueue(async () => {
    const state = await load();
    if (state.status !== 'running' || !state.desktopNudged || state.appAwaySince === null ||
        id !== desktopNotificationId(state)) return;
    const settings = await chrome.storage.local.get([DESKTOP_NUDGE_KEY, NUDGE_DELAY_KEY]);
    if (settings[DESKTOP_NUDGE_KEY] !== true || readNudgeDelay(settings[NUDGE_DELAY_KEY]) === 0) return;
    await chrome.notifications.clear(id);
    await returnToStudy(state);
  });
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && (DESKTOP_NUDGE_KEY in changes || NUDGE_DELAY_KEY in changes)) {
    return dispatch({ type: 'CLOCK' });
  }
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
    return applyEvent({ ...event, url: normalizeStudyUrl(tab.url) });
  });
});

chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  const now = Date.now();
  if (changeInfo.url === undefined && changeInfo.status !== 'complete') return;
  const url = changeInfo.url !== undefined ? changeInfo.url : tab.url;
  await dispatch({
    type: 'TAB_URL',
    tabId,
    url: normalizeStudyUrl(url),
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

// Same-document navigation is not always reported by tabs.onUpdated.
const WEB_PAGES = { url: [{ schemes: ['http', 'https'] }] };
for (const event of [
  chrome.webNavigation.onCommitted,
  chrome.webNavigation.onHistoryStateUpdated,
  chrome.webNavigation.onReferenceFragmentUpdated,
]) {
  event.addListener((details) => {
    if (details.frameId !== 0) return;
    const updated = dispatch({
      type: 'TAB_URL',
      tabId: details.tabId,
      url: normalizeStudyUrl(details.url),
      windowId: null,
      now: Date.now(),
    });
    if (event !== chrome.webNavigation.onCommitted) {
      return updated.then(() =>
        chrome.tabs.sendMessage(details.tabId, { type: 'PAGE_CHANGED' }, { frameId: 0 }).catch(() => {})
      );
    }
  }, WEB_PAGES);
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
        url: normalizeStudyUrl(tab.url),
        active: tab.active === true,
      })),
      now,
    });
  });
}
