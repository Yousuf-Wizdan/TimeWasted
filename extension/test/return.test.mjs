import test, { after, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createState, reduce } from '../lib/model.js';
import { DISTRACTION_DOMAINS_KEY } from '../lib/distractions.js';
import { BREAK_DURATION_MS, DESKTOP_NUDGE_KEY, NUDGE_DELAY_KEY, TIMER_ENABLED_KEY, readSessionDurations } from '../lib/timer.js';

const VIDEO_ID = 'M7lc1UVf-VE';
const DEFAULT_TAB = {
  id: 7,
  windowId: 1,
  url: `https://www.youtube.com/watch?v=${VIDEO_ID}`,
  active: true,
};
const AWAY_TAB = { id: 8, windowId: 1, url: 'https://example.com/', active: true };
const OVERLAY = { id: 'test', url: AWAY_TAB.url, frameId: 0, tab: AWAY_TAB };
const POPUP = { id: 'test', url: 'chrome-extension://test/ui/popup.html' };

function makeRunningState({ focusedWindowId, now = 1000, goal }) {
  let state = reduce(createState(), {
    type: 'SEED',
    windowId: focusedWindowId,
    tabs: [{ tabId: 7, windowId: 1, url: DEFAULT_TAB.url, active: true }],
    now,
  });
  state = reduce(state, {
    type: 'SET_SELECTION',
    targets: [{ tabId: 7, url: DEFAULT_TAB.url }],
    now,
  });
  return reduce(state, { type: 'START', now, goal });
}

const env = {
  state: createState(),
  badge: '',
  tabs: [DEFAULT_TAB],
  contexts: [],
  lastFocused: { id: 1, focused: false },
  windowUpdate: async () => ({ id: 1, focused: true }),
  settings: {},
  alarms: new Map(),
  notifications: new Map(),
  delivered: [],
};

let receive;
let onFocusChanged;
let onConnect;
let onAlarm;
let onNotificationClicked;
let onSettingsChanged;
let previousChrome;

function send(message, sender = POPUP) {
  return new Promise((resolve) => receive(message, sender, resolve));
}

before(async () => {
  previousChrome = globalThis.chrome;
  const noop = { addListener() {} };
  globalThis.chrome = {
    storage: {
      session: {
        get: async () => ({ 'study-zone:session': env.state }),
        set: async (value) => { env.state = value['study-zone:session']; },
      },
      local: { get: async () => env.settings, set: async () => {} },
      onChanged: { addListener: (listener) => { onSettingsChanged = listener; } },
    },
    alarms: {
      get: async (name) => env.alarms.get(name),
      create: async (name, { when }) => { env.alarms.set(name, { name, scheduledTime: when }); },
      clear: async (name) => env.alarms.delete(name),
      onAlarm: { addListener: (listener) => { onAlarm = listener; } },
    },
    notifications: {
      create: async (id, notification) => {
        env.notifications.set(id, notification);
        env.delivered.push(id);
      },
      clear: async (id) => env.notifications.delete(id),
      onClicked: { addListener: (listener) => { onNotificationClicked = listener; } },
    },
    action: {
      setBadgeText: async ({ text }) => { env.badge = text; },
      setBadgeBackgroundColor: async () => {},
      setTitle: async () => {},
    },
    runtime: {
      id: 'test',
      getURL: () => 'chrome-extension://test/',
      getContexts: async () => env.contexts,
      onMessage: { addListener: (listener) => { receive = listener; } },
      onConnect: { addListener: (listener) => { onConnect = listener; } },
      onInstalled: noop,
    },
    tabs: {
      query: async ({ windowId, active } = {}) => env.tabs.filter((tab) =>
        (windowId === undefined || tab.windowId === windowId) &&
        (active === undefined || tab.active === active)
      ),
      get: async (tabId) => {
        const tab = env.tabs.find((candidate) => candidate.id === tabId);
        if (!tab) throw new Error(`Missing tab ${tabId}`);
        return tab;
      },
      update: async (tabId, changes) => {
        const tab = env.tabs.find((candidate) => candidate.id === tabId);
        if (!tab) throw new Error(`Missing tab ${tabId}`);
        env.tabs = env.tabs.map((candidate) => {
          if (candidate.id === tabId) return { ...candidate, ...changes };
          if (changes.active && candidate.windowId === tab.windowId) return { ...candidate, active: false };
          return candidate;
        });
        return env.tabs.find((candidate) => candidate.id === tabId);
      },
      onActivated: noop,
      onUpdated: noop,
      onMoved: noop,
      onRemoved: noop,
    },
    windows: {
      WINDOW_ID_NONE: -1,
      getLastFocused: async () => env.lastFocused,
      update: (...args) => env.windowUpdate(...args),
      onFocusChanged: { addListener: (listener) => { onFocusChanged = listener; } },
      onRemoved: noop,
    },
    webNavigation: { onCommitted: noop, onHistoryStateUpdated: noop, onReferenceFragmentUpdated: noop },
  };
  await import('../service-worker.js');
  await send({ type: 'GET_VIEW' });
});

beforeEach(async () => {
  await send({ type: 'GET_VIEW' });
  env.state = createState();
  env.badge = '';
  env.tabs = [DEFAULT_TAB];
  env.contexts = [];
  env.lastFocused = { id: 1, focused: false };
  env.windowUpdate = async () => ({ id: 1, focused: true });
  env.settings = {};
  env.alarms.clear();
  env.notifications.clear();
  env.delivered = [];
});

after(() => {
  globalThis.chrome = previousChrome;
});

async function fireAlarm(name) {
  env.alarms.delete(name);
  await onAlarm({ name });
}

test('the distraction pause covers new tabs and same-tab navigation with the timer hidden', async (t) => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  env.lastFocused = { id: 1, focused: true };
  await onFocusChanged(1);
  const getPause = (sender) => send({ type: 'GET_TIMER', pageUrl: sender.url }, sender);
  const selected = { ...OVERLAY, url: DEFAULT_TAB.url, tab: DEFAULT_TAB };
  const subdomain = { ...OVERLAY, url: 'https://feed.example.com/inbox' };
  const lookalike = { ...OVERLAY, url: 'https://notexample.com/' };
  env.settings = { [TIMER_ENABLED_KEY]: false };
  await send({ type: 'SET_SELECTION', targets: [{ tabId: DEFAULT_TAB.id, url: DEFAULT_TAB.url }] });
  await send({ type: 'START' });
  assert.equal((await getPause(OVERLAY)).pauseSession, undefined);

  env.settings[DISTRACTION_DOMAINS_KEY] = ['EXAMPLE.COM.', 'youtube.com', 'youtu.be'];
  assert.equal((await getPause(OVERLAY)).pauseSession, now);
  assert.equal((await getPause(subdomain)).pauseSession, now);
  assert.equal((await getPause(lookalike)).pauseSession, undefined);
  assert.equal((await getPause(selected)).pauseSession, undefined);
  assert.equal((await getPause({ ...selected, url: 'https://www.youtube.com/' })).pauseSession, now);
  assert.equal((await getPause({ ...selected, url: `https://youtu.be/${VIDEO_ID}` })).pauseSession, undefined);

  await send({ type: 'START_BREAK' });
  assert.equal((await getPause(subdomain)).pauseSession, undefined);
  now += BREAK_DURATION_MS;
  assert.equal((await getPause(subdomain)).pauseSession, 1000);

  env.tabs = [{ ...DEFAULT_TAB, active: false }, AWAY_TAB];
  const result = await send({ type: 'RETURN_FROM_PAUSE', pageUrl: OVERLAY.url, session: 1000 }, OVERLAY);
  assert.equal(result.ok, true);
  assert.equal(env.tabs.find((tab) => tab.active)?.id, DEFAULT_TAB.id);
  await send({ type: 'END' });
  assert.equal((await getPause(subdomain)).pauseSession, undefined);
});

test('a desktop nudge waits for continuous app absence and only clicks move focus', async (t) => {
  const alarm = 'study-zone:desktop-nudge';
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  env.lastFocused = { id: 1, focused: true };
  await onFocusChanged(1);
  await send({ type: 'SET_SELECTION', targets: [{ tabId: DEFAULT_TAB.id, url: DEFAULT_TAB.url }] });
  await send({ type: 'START' });

  env.lastFocused.focused = false;
  await onFocusChanged(-1);
  assert.equal(env.alarms.has(alarm), false);
  env.settings = { [DESKTOP_NUDGE_KEY]: true, [NUDGE_DELAY_KEY]: 30_000 };
  await onSettingsChanged({ [DESKTOP_NUDGE_KEY]: {} }, 'local');
  assert.equal(env.alarms.get(alarm).scheduledTime, 31_000);

  now = 20_000;
  env.tabs = [{ ...DEFAULT_TAB, active: false }, AWAY_TAB];
  env.lastFocused.focused = true;
  await onFocusChanged(1);
  assert.equal(env.alarms.has(alarm), false);
  now = 50_000;
  await fireAlarm(alarm);
  assert.deepEqual(env.delivered, []);

  env.lastFocused.focused = false;
  await onFocusChanged(-1);
  assert.equal(env.alarms.get(alarm).scheduledTime, 80_000);
  now = 80_000;
  let focusRequests = 0;
  env.windowUpdate = async () => {
    focusRequests += 1;
    env.lastFocused.focused = true;
    return env.lastFocused;
  };
  await fireAlarm(alarm);
  assert.equal(env.delivered.length, 1);
  assert.equal(focusRequests, 0);
  assert.equal(env.tabs.find((tab) => tab.active)?.id, AWAY_TAB.id);
  await fireAlarm(alarm);
  assert.equal(env.delivered.length, 1);
  await onNotificationClicked(env.delivered[0]);
  assert.equal(focusRequests, 1);
  assert.equal(env.tabs.find((tab) => tab.active)?.id, DEFAULT_TAB.id);

  now = 90_000;
  env.lastFocused.focused = false;
  await onFocusChanged(-1);
  assert.equal(env.alarms.get(alarm).scheduledTime, 120_000);
  await onNotificationClicked(env.delivered[0]);
  assert.equal(focusRequests, 1);
  env.settings[NUDGE_DELAY_KEY] = 0;
  await onSettingsChanged({ [NUDGE_DELAY_KEY]: {} }, 'local');
  assert.equal(env.alarms.has(alarm), false);
  now = 120_000;
  await fireAlarm(alarm);
  assert.equal(env.delivered.length, 1);
});

test('a late break alarm shows one reminder and cannot extend the break', async (t) => {
  const alarm = 'study-zone:break';
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  env.lastFocused = { id: 1, focused: true };
  await onFocusChanged(1);
  await send({ type: 'SET_SELECTION', targets: [{ tabId: DEFAULT_TAB.id, url: DEFAULT_TAB.url }] });
  await send({ type: 'START' });
  now = 4000;
  await send({ type: 'START_BREAK' });
  assert.equal(env.badge, 'BRK');
  assert.equal(env.alarms.get(alarm).scheduledTime, 304_000);

  now = 9000;
  env.lastFocused.focused = false;
  await onFocusChanged(-1);
  assert.equal((await send({ type: 'GET_VIEW' })).sessionTotalMs, 3000);
  now = 307_000;
  const view = await send({ type: 'GET_VIEW' });
  assert.equal(view.breakEndsAt, null);
  assert.equal(view.studyMs, 3000);
  assert.equal(view.awayMs, 3000);
  await fireAlarm(alarm);
  assert.equal(env.badge, 'AWAY');
  assert.equal(env.notifications.get(alarm)?.title, 'Your break is over');
  await fireAlarm(alarm);
  assert.deepEqual(env.delivered, [alarm]);

  await send({ type: 'START_BREAK' });
  now = 308_000;
  await send({ type: 'END' });
  assert.equal(env.badge, '');
  assert.equal(env.alarms.has(alarm), false);
  assert.equal(env.notifications.has(alarm), false);
  now = 700_000;
  await fireAlarm(alarm);
  assert.deepEqual(env.delivered, [alarm]);
});

test('a resumed worker keeps the one-nudge limit until study resumes', async (t) => {
  const alarm = 'study-zone:desktop-nudge';
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  env.lastFocused = { id: 1, focused: false };
  env.settings = { [DESKTOP_NUDGE_KEY]: true, [NUDGE_DELAY_KEY]: 30_000 };
  await send({ type: 'SET_SELECTION', targets: [{ tabId: DEFAULT_TAB.id, url: DEFAULT_TAB.url }] });
  await send({ type: 'START' });
  now = 31_000;
  await fireAlarm(alarm);
  assert.equal(env.delivered.length, 1);

  await import('../service-worker.js?restart');
  await send({ type: 'GET_VIEW' });
  env.lastFocused.focused = true;
  env.tabs = [{ ...DEFAULT_TAB, active: false }, AWAY_TAB];
  await onFocusChanged(1);
  assert.equal(env.notifications.size, 0);
  now = 32_000;
  env.lastFocused.focused = false;
  await onFocusChanged(-1);
  assert.equal(env.alarms.has(alarm), false);
  now = 62_000;
  await fireAlarm(alarm);
  assert.equal(env.delivered.length, 1);
});

test('the popup can keep ticking between view refreshes while the overlay gets the away clock', async (t) => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  await onFocusChanged(1);
  await send({ type: 'SET_SELECTION', targets: [{ tabId: DEFAULT_TAB.id, url: DEFAULT_TAB.url }] });
  await send({ type: 'START' });

  now = 3000;
  const study = await send({ type: 'GET_VIEW' });
  assert.equal(study.studyMs, 2000);
  assert.equal(readSessionDurations(study, 3500).studyMs, 2500);

  await onFocusChanged(-1);
  now = 5000;
  const away = await send({ type: 'GET_VIEW' });
  assert.deepEqual(readSessionDurations(away, 5500), {
    awayMs: 2500, totalMs: 2500, studyMs: 2000, sessionTotalMs: 4500,
  });
  assert.equal('sessionStartedAt' in await send({ type: 'GET_TIMER' }, OVERLAY), false);
});

test('one return command settles away time without browser change events', async () => {
  env.state = makeRunningState({ focusedWindowId: null });
  const result = await send({ type: 'RETURN' });
  assert.equal(result.ok, true);
  assert.equal(env.state.awaySince, null);
  assert.equal(env.state.focusedWindowId, 1);
  assert.equal(env.badge, 'ON');
  assert.ok(env.state.settledMs > 0);
});

test('one return command settles away time when popup holds OS focus', async () => {
  env.state = makeRunningState({ focusedWindowId: null });
  env.contexts = [{ contextType: 'POPUP' }];
  env.windowUpdate = async () => ({ id: 1, focused: false });

  const result = await send({ type: 'RETURN' });
  assert.equal(result.ok, true);
  assert.equal(env.state.awaySince, null);
  assert.equal(env.state.focusedWindowId, 1);
  assert.equal(env.badge, 'ON');
  assert.ok(env.state.settledMs > 0);
});

test('windows.onFocusChanged(-1) keeps browser window focused while popup context is open', async () => {
  env.state = makeRunningState({ focusedWindowId: 1 });
  env.contexts = [{ contextType: 'POPUP' }];
  env.lastFocused = { id: 1, focused: false };

  await onFocusChanged(-1);
  assert.equal(env.state.focusedWindowId, 1);
  assert.equal(env.state.awaySince, null);
  assert.equal(env.badge, 'ON');
});

test('windows.onFocusChanged(-1) starts away time when no popup context is open', async () => {
  env.state = makeRunningState({ focusedWindowId: 1 });
  env.contexts = [];
  env.lastFocused = { id: 1, focused: false };

  await onFocusChanged(-1);
  assert.equal(env.state.focusedWindowId, null);
  assert.notEqual(env.state.awaySince, null);
  assert.equal(env.badge, 'AWAY');
});

test('popup port onDisconnect restores focusedWindowId when focused and clears it when unfocused', async () => {
  let disconnect;
  onConnect({
    name: 'popup',
    onDisconnect: { addListener: (listener) => { disconnect = listener; } },
  });

  env.state = makeRunningState({ focusedWindowId: null });
  env.lastFocused = { id: 1, focused: true };
  disconnect();
  await send({ type: 'GET_VIEW' });
  assert.equal(env.state.focusedWindowId, 1);
  assert.equal(env.state.awaySince, null);
  assert.equal(env.badge, 'ON');

  let disconnectUnfocused;
  onConnect({
    name: 'popup',
    onDisconnect: { addListener: (listener) => { disconnectUnfocused = listener; } },
  });
  env.lastFocused = { id: 1, focused: false };
  disconnectUnfocused();
  await send({ type: 'GET_VIEW' });
  assert.equal(env.state.focusedWindowId, null);
  assert.notEqual(env.state.awaySince, null);
  assert.equal(env.badge, 'AWAY');
});

function beginDeparture() {
  env.tabs = [{ ...DEFAULT_TAB, active: false }, AWAY_TAB];
  env.lastFocused = { id: 1, focused: true };
  const state = makeRunningState({ focusedWindowId: 1, goal: 'Finish chapter 4' });
  env.state = reduce(state, { type: 'TAB_ACTIVATED', tabId: AWAY_TAB.id, windowId: 1, now: 2000 });
}

test('only a focused active top-frame sender can act on the current departure', async () => {
  beginDeparture();
  const message = { type: 'NUDGE_DISMISS', awaySince: 2000 };

  assert.deepEqual(await send({ ...message, awaySince: 1000 }, OVERLAY), { ok: false });
  assert.deepEqual(await send(message, { ...OVERLAY, frameId: 1 }), { ok: false });
  assert.deepEqual(await send(message, { ...OVERLAY, tab: DEFAULT_TAB }), { ok: false });
  env.lastFocused.focused = false;
  assert.deepEqual(await send(message, OVERLAY), { ok: false });
  env.lastFocused.focused = true;
  env.settings[NUDGE_DELAY_KEY] = 0;
  assert.deepEqual(await send(message, OVERLAY), { ok: false });
  assert.equal((await send({ type: 'GET_TIMER' }, OVERLAY)).nudgeDismissed, false);

  env.settings = {};
  assert.deepEqual(await send(message, OVERLAY), { ok: true });
  assert.equal((await send({ type: 'GET_TIMER' }, OVERLAY)).nudgeDismissed, true);
  assert.deepEqual(await send({ ...message, type: 'NUDGE_RETURN' }, OVERLAY), { ok: false });
});

test('the overlay returns to study without access to goal or target details', async () => {
  beginDeparture();
  assert.equal((await send({ type: 'GET_VIEW' })).goal.text, 'Finish chapter 4');
  assert.deepEqual(await send({ type: 'GET_VIEW' }, OVERLAY), { ok: false });
  const timer = await send({ type: 'GET_TIMER' }, OVERLAY);
  assert.equal('goal' in timer, false);
  assert.deepEqual(await send({ type: 'NUDGE_RETURN', awaySince: 2000 }, OVERLAY), { ok: true });
  assert.equal((await send({ type: 'GET_TIMER' }, OVERLAY)).onStudy, true);
  assert.equal(env.badge, 'ON');
});

test('the overlay gets a fallback when the selected video tab closes', async () => {
  beginDeparture();
  env.tabs = [AWAY_TAB];
  assert.deepEqual(await send({ type: 'NUDGE_RETURN', awaySince: 2000 }, OVERLAY), {
    ok: false,
    reason: 'unavailable',
  });
  assert.equal((await send({ type: 'GET_TIMER' }, OVERLAY)).nudgeDismissed, false);
});

test('Back to study checks the departure and sender before returning', async () => {
  beginDeparture();
  env.settings = { [NUDGE_DELAY_KEY]: 0 };
  const message = { type: 'RETURN', awaySince: 2000 };
  for (const sender of [
    { ...OVERLAY, id: 'other-extension' },
    { ...OVERLAY, frameId: 1 },
    { ...OVERLAY, documentLifecycle: 'cached' },
    { ...OVERLAY, url: 'https://example.com/previous-page' },
    { ...OVERLAY, tab: DEFAULT_TAB, url: DEFAULT_TAB.url },
  ]) {
    assert.deepEqual(await send(message, sender), { ok: false });
  }
  assert.deepEqual(await send({ ...message, awaySince: 1000 }, OVERLAY), { ok: false });
  env.lastFocused.focused = false;
  assert.deepEqual(await send(message, OVERLAY), { ok: false });
  assert.equal(env.tabs.find((tab) => tab.active).id, AWAY_TAB.id);

  env.lastFocused.focused = true;
  const results = await Promise.all([send(message, OVERLAY), send(message, OVERLAY)]);
  assert.deepEqual(results, [{ ok: true }, { ok: false }]);
  assert.equal(env.tabs.find((tab) => tab.active).id, DEFAULT_TAB.id);
  assert.equal(env.badge, 'ON');

  const studySender = { ...OVERLAY, tab: DEFAULT_TAB, url: DEFAULT_TAB.url, documentId: 'study-page' };
  assert.ok((await send({ type: 'GET_TIMER' }, studySender)).welcomeUntil > Date.now());
  assert.equal((await send({ type: 'GET_TIMER' }, OVERLAY)).welcomeUntil, undefined);
  assert.equal((await send({ type: 'GET_TIMER' }, { ...studySender, documentId: 'reloaded' })).welcomeUntil, undefined);
  env.state.welcome.until = Date.now() - 1;
  assert.equal((await send({ type: 'GET_TIMER' }, studySender)).welcomeUntil, undefined);
});

test('Back to study reports that the selected tab closed without sharing its details', async () => {
  beginDeparture();
  env.tabs = [AWAY_TAB];
  assert.deepEqual(await send({ type: 'RETURN', awaySince: 2000 }, OVERLAY), {
    ok: false,
    reason: 'closed',
  });
  assert.equal((await send({ type: 'GET_TIMER' }, OVERLAY)).awaySince, 2000);
});
