import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createState,
  derive,
  formatDuration,
  hydrate,
  readTimer,
  reduce,
} from '../lib/model.js';
import { BREAK_DURATION_MS, nudgeIsDue, readNudgeDelay } from '../lib/timer.js';
import { canonicalUrl } from '../lib/youtube.js';

const ID = 'dQw4w9WgXcQ';
const OTHER = 'aaaaaaaaaaa';
const REPLACEMENT = 'bbbbbbbbbbb';
const TAB = 7;
const WIN = 1;

function apply(state, events) {
  return events.reduce((current, event) => reduce(current, event), state);
}

function events(...list) {
  return list;
}

function watchingSession() {
  return apply(createState(), [
    {
      type: 'SEED',
      windowId: WIN,
      tabs: [{ tabId: TAB, windowId: WIN, url: canonicalUrl(ID), active: true }],
      now: 0,
    },
    { type: 'SET_SELECTION', targets: [{ tabId: TAB, url: canonicalUrl(ID), title: 'Lecture 1' }] },
    { type: 'START', now: 0 },
  ]);
}

test('a new session on the exact selected video starts with no time away', () => {
  const view = derive(hydrate(watchingSession()), 5000);
  assert.equal(view.status, 'running');
  assert.equal(view.onStudy, true);
  assert.equal(view.awayMs, 0);
  assert.equal(view.totalMs, 0);
  assert.equal(view.studyMs, 5000);
  assert.equal(view.sessionTotalMs, 5000);
  assert.equal(view.targets[0].status, 'watching');
  assert.equal(view.targets[0].url, canonicalUrl(ID));
});

test('time in another app opens one away interval at the moment focus is lost', () => {
  const state = apply(watchingSession(), events({ type: 'FOCUS', windowId: null, now: 1000 }));
  const view = derive(state, 2500);
  assert.equal(view.onStudy, false);
  assert.equal(view.awayMs, 1500);
  assert.equal(view.totalMs, 1500);
  assert.equal(view.studyMs, 1000);
  assert.equal(view.sessionTotalMs, 2500);
});

test('an early resume keeps both sides of an away interval and excludes only time on break', () => {
  const state = apply(watchingSession(), [
    { type: 'FOCUS', windowId: null, now: 1000 },
    { type: 'START_BREAK', now: 2000 },
    { type: 'START_BREAK', now: 3000 },
  ]);
  const paused = derive(hydrate(state), 4000);
  assert.equal(paused.breakEndsAt, 2000 + BREAK_DURATION_MS);
  assert.deepEqual([paused.studyMs, paused.totalMs, paused.awayMs], [1000, 1000, 0]);

  const resumed = reduce(state, { type: 'RESUME_STUDY', now: 5000 });
  const after = derive(resumed, 8000);
  assert.deepEqual([after.studyMs, after.totalMs, after.awayMs], [1000, 4000, 3000]);
});

test('a browser event after the deadline first accounts for the context at the deadline', () => {
  const deadline = 2000 + BREAK_DURATION_MS;
  const state = apply(watchingSession(), [
    { type: 'START_BREAK', now: 2000 },
    { type: 'FOCUS', windowId: null, now: 4000 },
  ]);
  const late = deadline + 5000;
  const reading = derive(state, late);
  assert.deepEqual([reading.breakEndsAt, reading.studyMs, reading.totalMs], [null, 2000, 5000]);

  const returned = reduce(state, { type: 'FOCUS', windowId: WIN, now: late });
  const after = derive(returned, late + 1000);
  assert.deepEqual([after.breakEndsAt, after.studyMs, after.totalMs], [null, 3000, 5000]);
});

test('multiple away events do not restart or double-count the interval', () => {
  const state = apply(
    watchingSession(),
    events(
      { type: 'FOCUS', windowId: null, now: 1000 },
      { type: 'TAB_ACTIVATED', tabId: 99, windowId: WIN, now: 1200 },
      { type: 'FOCUS', windowId: null, now: 1500 },
      { type: 'TAB_ACTIVATED', tabId: TAB, windowId: WIN, now: 3000 },
      { type: 'FOCUS', windowId: WIN, now: 3000 },
      { type: 'FOCUS', windowId: null, now: 3100 }
    )
  );
  const view = derive(state, 4000);
  assert.equal(view.onStudy, false);
  // 1000-3000 settled once, then the new departure at 3100 started a second interval.
  assert.equal(view.totalMs, 2900);
  assert.equal(view.awayMs, 900);
});

test('returning to the exact tab and video settles the interval once', () => {
  const state = apply(
    watchingSession(),
    events(
      { type: 'FOCUS', windowId: null, now: 1000 },
      { type: 'FOCUS', windowId: WIN, now: 3000 },
      { type: 'TAB_URL', tabId: TAB, url: canonicalUrl(ID), now: 3500 }
    )
  );
  const view = derive(state, 9000);
  assert.equal(view.onStudy, true);
  assert.equal(view.totalMs, 2000);
  assert.equal(view.awayMs, 0);
  assert.equal(view.studyMs, 7000);
  assert.equal(view.sessionTotalMs, 9000);
});

test('a different video in the same tab is away; the original video returns', () => {
  const state = apply(
    watchingSession(),
    events(
      { type: 'TAB_URL', tabId: TAB, url: canonicalUrl(OTHER), now: 1000 },
      { type: 'TAB_URL', tabId: TAB, url: canonicalUrl(ID), now: 2000 },
      { type: 'TAB_URL', tabId: TAB, url: canonicalUrl(ID), now: 2500 }
    )
  );
  const view = derive(state, 5000);
  assert.equal(view.onStudy, true);
  assert.equal(view.totalMs, 1000);
  assert.equal(view.targets[0].status, 'watching');
});

test('activation that carries the selected video settles at the event time', () => {
  const state = apply(
    watchingSession(),
    events(
      { type: 'TAB_ACTIVATED', tabId: 99, windowId: WIN, url: null, now: 1000 },
      { type: 'TAB_ACTIVATED', tabId: TAB, windowId: WIN, url: canonicalUrl(ID), now: 2000 }
    )
  );
  const view = derive(state, 5000);
  assert.equal(view.onStudy, true);
  assert.equal(view.totalMs, 1000);
});

test('a timestamp-only URL change keeps the same video on study', () => {
  const state = apply(
    watchingSession(),
    events(
      { type: 'TAB_URL', tabId: TAB, url: canonicalUrl(ID), windowId: WIN, now: 1000 },
      { type: 'TAB_URL', tabId: TAB, url: canonicalUrl(ID), windowId: WIN, now: 2000 }
    )
  );
  assert.equal(derive(state, 3000).totalMs, 0);
  assert.equal(derive(state, 3000).onStudy, true);
});

test('closing the last selected tab keeps counting until the target is replaced', () => {
  const away = apply(
    watchingSession(),
    events(
      { type: 'FOCUS', windowId: null, now: 1000 },
      { type: 'TAB_REMOVED', tabId: TAB, now: 1500 },
      { type: 'TAB_URL', tabId: 9, url: canonicalUrl(REPLACEMENT), windowId: WIN, now: 3500 },
      {
        type: 'SET_SELECTION',
        targets: [{ tabId: 9, url: canonicalUrl(REPLACEMENT), title: 'Replacement' }],
        now: 3500,
      }
    )
  );
  const stillAway = derive(away, 3500);
  assert.equal(stillAway.totalMs, 2500);
  assert.equal(stillAway.targets[0].status, 'background');

  const returned = apply(
    away,
    events(
      { type: 'TAB_ACTIVATED', tabId: 9, windowId: WIN, now: 4000 },
      { type: 'FOCUS', windowId: WIN, now: 4000 }
    )
  );
  const view = derive(returned, 8000);
  assert.equal(view.onStudy, true);
  assert.equal(view.totalMs, 3000);
});

test('selection holds at most two distinct tab and video pairs', () => {
  const state = reduce(createState(), {
    type: 'SET_SELECTION',
    targets: [
      { tabId: 1, url: canonicalUrl(ID), title: 'A' },
      { tabId: 2, url: canonicalUrl(OTHER), title: 'B' },
      { tabId: 3, url: canonicalUrl(REPLACEMENT), title: 'C' },
      { tabId: 1, url: canonicalUrl(ID), title: 'A again' },
    ],
  });
  assert.equal(state.targets.length, 2);
  assert.deepEqual(
    state.targets.map((t) => [t.tabId, t.url]),
    [
      [1, canonicalUrl(ID)],
      [2, canonicalUrl(OTHER)],
    ]
  );
});

test('a second selected video in a background tab is reported as background', () => {
  const state = apply(
    watchingSession(),
    events(
      { type: 'TAB_URL', tabId: 8, url: canonicalUrl(OTHER), windowId: WIN, now: 100 },
      {
        type: 'SET_SELECTION',
        targets: [
          { tabId: TAB, url: canonicalUrl(ID), title: 'A' },
          { tabId: 8, url: canonicalUrl(OTHER), title: 'B' },
        ],
      }
    )
  );
  const view = derive(state, 200);
  assert.equal(view.onStudy, true);
  assert.equal(view.targets[0].status, 'watching');
  assert.equal(view.targets[1].status, 'background');
});

test('a missing window counts as away, and window removal clears focus', () => {
  const state = apply(watchingSession(), events({ type: 'WINDOW_REMOVED', windowId: WIN, now: 1000 }));
  const view = derive(state, 2000);
  assert.equal(view.onStudy, false);
  assert.equal(view.totalMs, 1000);
  assert.equal(view.targets[0].status, 'closed');
});

test('ending a session resets totals and a new session starts fresh', () => {
  const ended = apply(
    watchingSession(),
    events(
      { type: 'FOCUS', windowId: null, now: 1000 },
      { type: 'END', now: 2000 }
    )
  );
  const idle = derive(ended, 5000);
  assert.equal(idle.status, 'idle');
  assert.equal(idle.totalMs, 0);
  assert.equal(idle.studyMs, 0);
  assert.equal(idle.sessionTotalMs, 0);

  const restarted = reduce(ended, { type: 'START', now: 3000 });
  const view = derive(restarted, 3500);
  assert.equal(view.totalMs, 500);
  assert.equal(view.studyMs, 0);
  assert.equal(view.sessionTotalMs, 500);
});

test('an older snapshot resumes counting study at its first observation', () => {
  const raw = watchingSession();
  delete raw.sessionStartedAt;
  raw.settledMs = 1500;

  const observed = reduce(hydrate(raw), { type: 'SEED', windowId: WIN, now: 8000 });
  const firstView = derive(observed, 8000);
  assert.equal(firstView.studyMs, 0);
  assert.equal(firstView.sessionTotalMs, 1500);

  const later = reduce(hydrate(observed), { type: 'SEED', windowId: WIN, now: 9000 });
  const view = derive(later, 10_000);
  assert.equal(view.totalMs, 1500);
  assert.equal(view.studyMs, 2000);
  assert.equal(view.sessionTotalMs, 3500);
});

test('an older snapshot preserves its open departure through the first return', () => {
  const raw = reduce(watchingSession(), { type: 'FOCUS', windowId: null, now: 6000 });
  delete raw.sessionStartedAt;
  raw.settledMs = 1500;

  const observed = reduce(hydrate(raw), { type: 'SEED', windowId: null, now: 8000 });
  const away = derive(observed, 9000);
  assert.equal(away.awayMs, 3000);
  assert.equal(away.totalMs, 4500);
  assert.equal(away.studyMs, 0);
  assert.equal(away.sessionTotalMs, 4500);

  const returned = reduce(hydrate(observed), { type: 'FOCUS', windowId: WIN, now: 10_000 });
  const view = derive(returned, 12_000);
  assert.equal(view.awayMs, 0);
  assert.equal(view.totalMs, 5500);
  assert.equal(view.studyMs, 2000);
  assert.equal(view.sessionTotalMs, 7500);
});

test('stored snapshots are validated at the storage boundary', () => {
  assert.equal(hydrate(null).status, 'idle');
  const repaired = hydrate({
    version: 1,
    status: 'running',
    settledMs: -5,
    awaySince: 'yesterday',
    targets: 'not an array',
    tabs: null,
  });
  assert.equal(repaired.settledMs, 0);
  assert.equal(repaired.awaySince, null);
  assert.deepEqual(repaired.targets, []);
});

test('duration formatting counts whole seconds and does not cap minutes', () => {
  assert.equal(formatDuration(0), '00:00');
  assert.equal(formatDuration(65999), '01:05');
  assert.equal(formatDuration(7_200_000), '120:00');
});

test('ending a session keeps an optional goal for manual completion or carry-forward', () => {
  const started = reduce(createState(), { type: 'START', goal: ' Study for 30 minutes ', now: 0 });
  const reopened = derive(hydrate(started), 1000);
  assert.deepEqual(reopened.goal, { text: 'Study for 30 minutes', outcome: null });

  const ended = reduce(started, { type: 'END', now: 2000 });
  assert.equal(derive(ended, 2000).status, 'idle');
  assert.deepEqual(derive(ended, 2000).goal, { text: 'Study for 30 minutes', outcome: 'pending' });

  for (const outcome of ['done', 'carry']) {
    const resolved = reduce(ended, { type: 'SET_GOAL_OUTCOME', outcome });
    assert.deepEqual(derive(hydrate(resolved), 2000).goal, { text: 'Study for 30 minutes', outcome });
  }

  const newSession = reduce(ended, { type: 'START', goal: '  ', now: 3000 });
  assert.equal(derive(newSession, 3000).goal, null);
});

test('a return nudge becomes due at the configured time and dismissal ends with that departure', () => {
  const away = reduce(watchingSession(), { type: 'FOCUS', windowId: null, now: 1000 });
  const defaultDelay = readNudgeDelay(undefined);
  assert.equal(nudgeIsDue(readTimer(away), 60_999, defaultDelay), false);
  assert.equal(nudgeIsDue(readTimer(away), 61_000, defaultDelay), true);
  assert.equal(nudgeIsDue(readTimer(away), 61_000, readNudgeDelay(120_000)), false);
  assert.equal(nudgeIsDue(readTimer(away), 80_000, readNudgeDelay(0)), false);

  const dismissed = reduce(away, { type: 'DISMISS_NUDGE', awaySince: 1000 });
  assert.equal(nudgeIsDue(readTimer(hydrate(dismissed)), 80_000, defaultDelay), false);

  const awayAgain = apply(dismissed, [
    { type: 'FOCUS', windowId: WIN, now: 81_000 },
    { type: 'FOCUS', windowId: null, now: 82_000 },
  ]);
  assert.equal(nudgeIsDue(readTimer(awayAgain), 142_000, defaultDelay), true);
});

test('a web page counts only in its selected tab and at its selected URL', () => {
  const url = 'https://example.test/notes?chapter=1#summary';
  const moved = 'https://example.test/notes?chapter=2#summary';
  const state = apply(createState(), events(
    { type: 'SEED', windowId: WIN, tabs: [
      { tabId: TAB, windowId: WIN, url, active: true },
      { tabId: 99, windowId: WIN, url },
    ], now: 0 },
    { type: 'SET_SELECTION', targets: [{ tabId: TAB, url }, { tabId: 99, url: 'chrome://settings/' }], now: 0 },
    { type: 'START', now: 0 }
  ));
  assert.equal(derive(state, 0).onStudy, true);
  assert.equal(state.targets.length, 1);

  const switched = reduce(state, { type: 'TAB_ACTIVATED', tabId: 99, windowId: WIN, url, now: 1000 });
  assert.equal(derive(switched, 1000).onStudy, false);

  const navigated = reduce(state, { type: 'TAB_URL', tabId: TAB, url: moved, now: 1000 });
  assert.equal(derive(navigated, 1000).targets[0].status, 'moved');
  const restored = reduce(navigated, { type: 'TAB_URL', tabId: TAB, url, now: 2500 });
  assert.equal(derive(restored, 2500).onStudy, true);
  assert.equal(restored.settledMs, 1500);
});

test('stored video IDs still identify the selected video after an extension update', () => {
  const state = hydrate({
    ...createState(),
    status: 'running',
    targets: [{ tabId: TAB, videoId: ID }],
    tabs: { [TAB]: { windowId: WIN, videoId: ID } },
    focusedWindowId: WIN,
    activeTabByWindow: { [WIN]: TAB },
  });
  assert.equal(derive(state, 0).onStudy, true);
  assert.equal(state.targets[0].url, canonicalUrl(ID));
});
