import { MAX_GOAL_LENGTH } from '../lib/model.js';
import { NUDGE_DELAY_KEY, TIMER_CHANGE_KEY, TIMER_ENABLED_KEY, formatDuration, readNudgeDelay, readSessionDurations } from '../lib/timer.js';

const app = document.getElementById('app');
const announcer = document.getElementById('announcer');
const floatingEnabled = document.getElementById('floating-enabled');
const nudgeDelay = document.getElementById('nudge-delay');
const goalEditor = document.getElementById('goal-editor');
const goalInput = document.getElementById('goal-input');
const goalSummary = document.getElementById('goal-summary');
const goalCaption = document.getElementById('goal-caption');
const goalText = document.getElementById('goal-text');
const goalOutcomes = document.getElementById('goal-outcomes');
goalInput.maxLength = MAX_GOAL_LENGTH;

let view = null;
let notice = '';
let renderedView = '';

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function send(message) {
  return chrome.runtime.sendMessage(message);
}

function announce(text) {
  announcer.textContent = text;
}

function statusLabel(status) {
  return {
    watching: 'Watching',
    background: 'Open in background',
    moved: 'Moved in tab',
    closed: 'Closed',
  }[status] || status;
}

function makeSelectedRow(target, index) {
  const row = el('li', 'video');
  const body = el('div', 'body');
  body.append(el('span', 'sub', `Study video ${index + 1}`));
  const title = el('b', '', target.title || target.videoId);
  title.append(el('span', `badge${target.status === 'watching' ? '' : ' away'}`, statusLabel(target.status)));
  body.append(title, el('small', '', target.url));

  const remove = el('button', 'mini', 'Remove');
  remove.type = 'button';
  remove.dataset.action = 'remove';
  remove.dataset.index = String(index);
  remove.setAttribute('aria-label', `Remove study video ${index + 1}`);

  row.append(body, remove);
  return row;
}

function makeCandidateRow(candidate, replacing) {
  const row = el('li', 'video');
  const body = el('div', 'body');
  body.append(el('span', 'sub', candidate.title ? 'Open YouTube video' : 'Open video'));
  body.append(el('b', '', candidate.title || candidate.videoId), el('small', '', candidate.url));

  const add = el('button', 'mini', replacing ? 'Replace closed' : 'Add');
  add.type = 'button';
  add.dataset.action = 'choose';
  add.dataset.tabId = String(candidate.tabId);
  add.dataset.videoId = candidate.videoId;
  add.dataset.title = candidate.title;
  add.setAttribute(
    'aria-label',
    `${replacing ? 'Replace closed study video' : 'Add study video'}: ${candidate.title || candidate.videoId}`
  );

  row.append(body, add);
  return row;
}

function renderVideos(list, className) {
  const ul = el('ul', `videos ${className}`.trim());
  for (const item of list) ul.append(item);
  return ul;
}

function renderClock(label, id, className) {
  const group = el('div', className);
  const time = el('div', 'time', '00:00');
  time.id = id;
  time.setAttribute('role', 'timer');
  time.setAttribute('aria-label', label);
  group.append(el('div', 'sub', label), time);
  return group;
}

function renderMeter() {
  const away = view.status === 'running' && !view.onStudy;
  const meter = el('div', `meter${away ? ' away' : ''}`);
  const status = el('div', 'caption', away ? 'Away from study' : 'On a study video');
  const clocks = el('div', 'clocks');
  clocks.append(
    renderClock('Study', 'study-time'),
    renderClock('Total away', 'total-time'),
    renderClock('Total', 'session-total-time')
  );
  meter.append(status, clocks, renderClock('Away now', 'current-time', 'away-now'));
  return meter;
}

function renderActions() {
  const actions = el('div', 'actions');

  if (view.status === 'running' && !view.onStudy) {
    const back = el('button', 'action', 'Return to study');
    back.type = 'button';
    back.id = 'return';
    actions.append(back);
  }

  if (view.status === 'running') {
    const end = el('button', 'secondary', 'End session');
    end.type = 'button';
    end.id = 'end';
    actions.append(end);
  } else {
    const start = el('button', 'action', 'Start session');
    start.type = 'button';
    start.id = 'start';
    start.disabled = view.targets.length === 0;
    actions.append(start);
  }

  return actions;
}

function render() {
  if (!view) return;

  const nodes = [];

  if (view.status === 'idle') {
    nodes.push(el('p', 'hint', 'Pick one or two open YouTube videos, then start a session.'));
  } else {
    nodes.push(renderMeter(), renderActions());
    if (notice) nodes.push(el('p', 'notice', notice));
  }

  const selected = view.targets.map(makeSelectedRow);
  nodes.push(el('p', 'section-label', `Selected videos (${view.targets.length}/2)`));
  nodes.push(renderVideos(selected, 'selected'));

  if (view.status === 'idle') {
    nodes.push(renderActions());
  }

  const hasClosed = view.targets.some((t) => t.status === 'closed');
  const canAdd = view.targets.length < 2 || hasClosed;
  if (canAdd && view.candidates.length > 0) {
    nodes.push(el('p', 'section-label', 'Other open YouTube videos'));
    nodes.push(
      renderVideos(
        view.candidates.map((candidate) => makeCandidateRow(candidate, hasClosed)),
        'candidates'
      )
    );
  } else if (canAdd && view.candidates.length === 0) {
    nodes.push(el('p', 'hint', 'No other YouTube videos are open right now.'));
  }

  app.replaceChildren(...nodes);
  updateClock();
}

function updateClock() {
  if (view?.status !== 'running') return;
  const { awayMs, totalMs, studyMs, sessionTotalMs } = readSessionDurations(view, Date.now());
  document.getElementById('study-time').textContent = formatDuration(studyMs);
  document.getElementById('total-time').textContent = formatDuration(totalMs);
  document.getElementById('session-total-time').textContent = formatDuration(sessionTotalMs);
  document.getElementById('current-time').textContent = formatDuration(awayMs);
}

function renderGoal(next, previous) {
  const { goal, status } = next;
  if (status === previous?.status &&
      goal?.text === previous.goal?.text && goal?.outcome === previous.goal?.outcome) return;

  const carriedText = goal?.outcome === 'carry' ? goal.text : '';
  const previousCarriedText = previous?.goal?.outcome === 'carry' ? previous.goal.text : '';
  if (status !== previous?.status || carriedText !== previousCarriedText) {
    goalInput.value = carriedText;
  }
  goalEditor.hidden = status === 'running';
  goalSummary.hidden = !goal || goal.outcome === 'carry';
  goalOutcomes.hidden = goal?.outcome !== 'pending';
  goalCaption.textContent = goal?.outcome === 'done' ? 'Goal completed' : 'Session goal';
  goalText.textContent = goal?.text ?? '';
}

async function refresh() {
  try {
    const next = await send({ type: 'GET_VIEW' });
    renderGoal(next, view);
    view = next;
    const nextView = JSON.stringify([view.status, view.onStudy, view.targets, view.candidates, notice]);
    if (nextView !== renderedView) {
      render();
      renderedView = nextView;
    }
  } catch (error) {
    console.error('[study-zone] popup refresh failed', error);
  }
}

async function setSelection(targets) {
  await send({ type: 'SET_SELECTION', targets });
  notice = '';
  await refresh();
}

app.addEventListener('click', async (event) => {
  const button = event.target.closest('button');
  if (!button || !view) return;

  if (button.dataset.action === 'remove') {
    const index = Number(button.dataset.index);
    await setSelection(view.targets.filter((_, i) => i !== index).map(toTarget));
    announce('Study video removed.');
    return;
  }

  if (button.dataset.action === 'choose') {
    const candidate = {
      tabId: Number(button.dataset.tabId),
      videoId: button.dataset.videoId,
      title: button.dataset.title,
    };
    const closedIndex = view.targets.findIndex((t) => t.status === 'closed');
    const targets = view.targets.map(toTarget);
    if (closedIndex >= 0) {
      targets[closedIndex] = candidate;
      announce('Closed study video replaced.');
    } else if (targets.length < 2) {
      targets.push(candidate);
      announce('Study video added.');
    }
    await setSelection(targets);
    return;
  }

  if (button.id === 'start') {
    if (view.targets.length === 0) return;
    await send({ type: 'START', goal: goalInput.value });
    notice = '';
    announce('Session started.');
    await refresh();
    return;
  }

  if (button.id === 'end') {
    await send({ type: 'END' });
    notice = '';
    announce('Session ended.');
    await refresh();
    if (!goalOutcomes.hidden) goalOutcomes.querySelector('button').focus();
    return;
  }

  if (button.id === 'return') {
    const result = await send({ type: 'RETURN' });
    if (result && result.ok) {
      notice = '';
      announce('Returned to the study video.');
    } else {
      notice =
        result && result.reason === 'closed'
          ? 'That tab was closed. Choose an open video below as a replacement.'
          : 'No study video is available. Choose one below.';
      announce(notice);
    }
    await refresh();
  }
});

goalOutcomes.addEventListener('click', async (event) => {
  const outcome = event.target.closest('button')?.dataset.outcome;
  if (!outcome) return;
  await send({ type: 'SET_GOAL_OUTCOME', outcome });
  await refresh();
  announce(outcome === 'done' ? 'Goal completed.' : 'Goal carried forward to the next session.');
  goalInput.focus();
});

function toTarget(item) {
  return { tabId: item.tabId, videoId: item.videoId, title: item.title };
}

async function loadSettings() {
  try {
    const settings = await chrome.storage.local.get([TIMER_ENABLED_KEY, NUDGE_DELAY_KEY]);
    floatingEnabled.checked = settings[TIMER_ENABLED_KEY] !== false;
    floatingEnabled.disabled = false;
    nudgeDelay.value = String(readNudgeDelay(settings[NUDGE_DELAY_KEY]));
    nudgeDelay.disabled = false;
  } catch {
    announce('Could not load the timer settings.');
  }
}

floatingEnabled.addEventListener('change', async () => {
  const enabled = floatingEnabled.checked;
  try {
    await chrome.storage.local.set({ [TIMER_ENABLED_KEY]: enabled });
  } catch {
    await loadSettings();
    announce('Could not save the floating timer setting.');
  }
});

nudgeDelay.addEventListener('change', async () => {
  try {
    await chrome.storage.local.set({ [NUDGE_DELAY_KEY]: Number(nudgeDelay.value) });
  } catch {
    await loadSettings();
    announce('Could not save the return nudge setting.');
  }
});

const popupPort = chrome.runtime.connect?.({ name: 'popup' });
chrome.storage.onChanged?.addListener((changes, area) => {
  if (area === 'local' && TIMER_CHANGE_KEY in changes) refresh();
});

loadSettings();
refresh();
setInterval(updateClock, 250);
setInterval(refresh, 1000);
