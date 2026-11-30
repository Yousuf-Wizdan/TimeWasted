import { MAX_GOAL_LENGTH } from '../lib/model.js';
import { DISTRACTION_DOMAINS_KEY, normalizeDomain, readDistractionDomains } from '../lib/distractions.js';
import { DESKTOP_NUDGE_KEY, NUDGE_DELAY_KEY, TIMER_CHANGE_KEY, TIMER_ENABLED_KEY, formatDuration, readNudgeDelay, readSessionDurations } from '../lib/timer.js';

const app = document.getElementById('app');
const announcer = document.getElementById('announcer');
const floatingEnabled = document.getElementById('floating-enabled');
const nudgeDelay = document.getElementById('nudge-delay');
const desktopNudge = document.getElementById('desktop-nudge');
const domainsInput = document.getElementById('distraction-domains');
const domainsStatus = document.getElementById('distraction-status');
const saveDomains = document.getElementById('save-domains');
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
    watching: 'Active',
    background: 'Open in background',
    moved: 'Moved in tab',
    closed: 'Closed',
  }[status] || status;
}

function makeSelectedRow(target, index) {
  const row = el('li', 'video');
  const body = el('div', 'body');
  body.append(el('span', 'sub', `Study tab ${index + 1}`));
  const title = el('b', '', target.title || target.url);
  title.append(el('span', `badge${target.status === 'watching' ? '' : ' away'}`, statusLabel(target.status)));
  body.append(title, el('small', '', target.url));

  const remove = el('button', 'mini', 'Remove');
  remove.type = 'button';
  remove.dataset.action = 'remove';
  remove.dataset.index = String(index);
  remove.setAttribute('aria-label', `Remove study tab ${index + 1}`);

  row.append(body, remove);
  return row;
}

function makeCandidateRow(candidate, replacing) {
  const row = el('li', 'video');
  const body = el('div', 'body');
  body.append(el('b', '', candidate.title || candidate.url), el('small', '', candidate.url));

  const add = el('button', 'mini', replacing ? 'Replace closed' : 'Add');
  add.type = 'button';
  add.dataset.action = 'choose';
  add.dataset.tabId = String(candidate.tabId);
  add.dataset.url = candidate.url;
  add.dataset.title = candidate.title;
  add.setAttribute(
    'aria-label',
    `${replacing ? 'Replace closed study tab' : 'Add study tab'}: ${candidate.title || candidate.url}`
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
  const onBreak = view.breakEndsAt !== null;
  const away = !onBreak && !view.onStudy;
  const meter = el('div', `meter${away ? ' away' : ''}`);
  const status = el('div', 'caption', onBreak ? 'On a break' : away ? 'Away from study' : 'On a study tab');
  const clocks = el('div', 'clocks');
  clocks.append(
    renderClock('Study', 'study-time'),
    renderClock('Total away', 'total-time'),
    renderClock('Total', 'session-total-time')
  );
  meter.append(status, clocks, onBreak
    ? renderClock('Break remaining', 'break-time', 'away-now')
    : renderClock('Away now', 'current-time', 'away-now'));
  return meter;
}

function renderActions() {
  const actions = el('div', 'actions');

  if (view.status === 'running' && (view.breakEndsAt !== null || !view.onStudy)) {
    const onBreak = view.breakEndsAt !== null;
    const back = el('button', 'action', onBreak ? 'Resume study' : 'Return to study');
    back.type = 'button';
    back.id = onBreak ? 'resume-study' : 'return';
    actions.append(back);
  }

  if (view.status === 'running') {
    if (view.breakEndsAt === null) {
      const startBreak = el('button', 'secondary', 'Take a 5-minute break');
      startBreak.type = 'button';
      startBreak.id = 'start-break';
      actions.append(startBreak);
    }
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
    nodes.push(el('p', 'hint', 'Pick one or two open web tabs, then start a session.'));
  } else {
    nodes.push(renderMeter(), renderActions());
    if (notice) nodes.push(el('p', 'notice', notice));
  }

  const selected = view.targets.map(makeSelectedRow);
  nodes.push(el('p', 'section-label', `Study tabs (${view.targets.length}/2)`));
  nodes.push(renderVideos(selected, 'selected'));

  if (view.status === 'idle') {
    nodes.push(renderActions());
  }

  const hasClosed = view.targets.some((t) => t.status === 'closed');
  const canAdd = view.targets.length < 2 || hasClosed;
  if (canAdd && view.candidates.length > 0) {
    nodes.push(el('p', 'section-label', 'Other open web tabs'));
    nodes.push(
      renderVideos(
        view.candidates.map((candidate) => makeCandidateRow(candidate, hasClosed)),
        'candidates'
      )
    );
  } else if (canAdd && view.candidates.length === 0) {
    nodes.push(el('p', 'hint', 'No other web tabs are open right now.'));
  }

  app.replaceChildren(...nodes);
  updateClock();
}

function updateClock() {
  if (view?.status !== 'running') return;
  const now = Date.now();
  const { awayMs, totalMs, studyMs, sessionTotalMs } = readSessionDurations(view, now);
  document.getElementById('study-time').textContent = formatDuration(studyMs);
  document.getElementById('total-time').textContent = formatDuration(totalMs);
  document.getElementById('session-total-time').textContent = formatDuration(sessionTotalMs);
  const breakClock = document.getElementById('break-time');
  if (breakClock) {
    breakClock.textContent = formatDuration(Math.ceil((view.breakEndsAt - now) / 1000) * 1000);
  } else {
    document.getElementById('current-time').textContent = formatDuration(awayMs);
  }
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
    const nextView = JSON.stringify([view.status, view.onStudy, view.breakEndsAt, view.targets, view.candidates, notice]);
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
    announce('Study tab removed.');
    return;
  }

  if (button.dataset.action === 'choose') {
    const candidate = {
      tabId: Number(button.dataset.tabId),
      url: button.dataset.url,
      title: button.dataset.title,
    };
    const closedIndex = view.targets.findIndex((t) => t.status === 'closed');
    const targets = view.targets.map(toTarget);
    if (closedIndex >= 0) {
      targets[closedIndex] = candidate;
      announce('Closed study tab replaced.');
    } else if (targets.length < 2) {
      targets.push(candidate);
      announce('Study tab added.');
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

  if (button.id === 'start-break') {
    await send({ type: 'START_BREAK' });
    notice = '';
    announce('Break started.');
    await refresh();
    return;
  }

  if (button.id === 'return' || button.id === 'resume-study') {
    const result = await send({ type: button.id === 'return' ? 'RETURN' : 'RESUME_STUDY' });
    if (result && result.ok) {
      notice = '';
      announce('Returned to the study tab.');
    } else {
      notice =
        result && result.reason === 'closed'
          ? 'That tab was closed. Choose an open tab below as a replacement.'
          : 'No study tab is available. Choose one below.';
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
  return { tabId: item.tabId, url: item.url, title: item.title };
}

async function loadSettings() {
  try {
    const settings = await chrome.storage.local.get([
      TIMER_ENABLED_KEY, NUDGE_DELAY_KEY, DESKTOP_NUDGE_KEY, DISTRACTION_DOMAINS_KEY,
    ]);
    floatingEnabled.checked = settings[TIMER_ENABLED_KEY] !== false;
    floatingEnabled.disabled = false;
    nudgeDelay.value = String(readNudgeDelay(settings[NUDGE_DELAY_KEY]));
    nudgeDelay.disabled = false;
    desktopNudge.checked = settings[DESKTOP_NUDGE_KEY] === true;
    desktopNudge.disabled = false;
    domainsInput.value = readDistractionDomains(settings[DISTRACTION_DOMAINS_KEY]).join('\n');
    domainsInput.disabled = saveDomains.disabled = false;
  } catch {
    announce('Could not load settings.');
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

desktopNudge.addEventListener('change', async () => {
  try {
    await chrome.storage.local.set({ [DESKTOP_NUDGE_KEY]: desktopNudge.checked });
  } catch {
    desktopNudge.checked = !desktopNudge.checked;
    announce('Could not save the desktop nudge setting.');
  }
});

document.getElementById('distraction-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const names = domainsInput.value.split('\n').map((line) => line.trim()).filter(Boolean);
  const invalid = names.find((name) => !normalizeDomain(name));
  if (invalid) {
    domainsStatus.textContent = `Enter a domain without a path or protocol for “${invalid}”.`;
    return;
  }
  const domains = readDistractionDomains(names);
  try {
    await chrome.storage.local.set({ [DISTRACTION_DOMAINS_KEY]: domains });
    domainsInput.value = domains.join('\n');
    domainsStatus.textContent = domains.length ? 'Sites saved.' : 'Distraction list cleared.';
  } catch {
    domainsStatus.textContent = 'Could not save the distraction list.';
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
