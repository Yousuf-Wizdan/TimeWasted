import test, { after, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createState, reduce } from '../lib/model.js';

const VIDEO_ID = 'M7lc1UVf-VE';
const DEFAULT_TAB = {
  id: 7,
  windowId: 1,
  url: `https://www.youtube.com/watch?v=${VIDEO_ID}`,
  active: true,
};

function makeRunningState({ focusedWindowId, now = 1000 }) {
  let state = reduce(createState(), {
    type: 'SEED',
    windowId: focusedWindowId,
    tabs: [{ tabId: 7, windowId: 1, videoId: VIDEO_ID, active: true }],
    now,
  });
  state = reduce(state, {
    type: 'SET_SELECTION',
    targets: [{ tabId: 7, videoId: VIDEO_ID }],
    now,
  });
  return reduce(state, { type: 'START', now });
}

const env = {
  state: createState(),
  badge: '',
  tabs: [DEFAULT_TAB],
  contexts: [],
  lastFocused: { id: 1, focused: false },
  windowUpdate: async () => ({ id: 1, focused: true }),
};

let receive;
let onFocusChanged;
let onConnect;
let previousChrome;

function send(message) {
  return new Promise((resolve) =>
    receive(message, { id: 'test', url: 'chrome-extension://test/ui/popup.html' }, resolve)
  );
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
      local: { set: async () => {} },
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
      update: async (tabId) => env.tabs.find((candidate) => candidate.id === tabId) || DEFAULT_TAB,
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
    webNavigation: { onCommitted: noop, onHistoryStateUpdated: noop },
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
});

after(() => {
  globalThis.chrome = previousChrome;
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
