import { TIMER_CHANGE_KEY, TIMER_ENABLED_KEY, formatDuration, readDurations } from '../lib/timer.js';

const app = document.getElementById('app');
const announcer = document.getElementById('announcer');
const floatingEnabled = document.getElementById('floating-enabled');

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

function renderMeter() {
  const away = view.status === 'running' && !view.onStudy;
  const meter = el('div', `meter${away ? ' away' : ''}`);
  const status = el('div', 'caption', away ? 'Away from study' : 'On a study video');
  const clocks = el('div', 'clocks');
  const current = el('div', 'time', '00:00');
  current.id = 'current-time';
  current.setAttribute('role', 'timer');
  current.setAttribute('aria-label', 'Current time away');
  const total = el('div', 'time', '00:00');
  total.id = 'total-time';
  const nowGroup = el('div');
  nowGroup.append(el('div', 'sub', 'Away now'), current);
  const totalGroup = el('div');
  totalGroup.append(el('div', 'sub', 'Total away'), total);
  clocks.append(nowGroup, totalGroup);
  meter.append(status, clocks);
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
  if (!view) return;
  const current = document.getElementById('current-time');
  const total = document.getElementById('total-time');
  if (!current || !total) return;

  const { awayMs, totalMs } = readDurations(view, Date.now());
  current.textContent = formatDuration(awayMs);
  total.textContent = formatDuration(totalMs);
}

async function refresh() {
  try {
    view = await send({ type: 'GET_VIEW' });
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
    await send({ type: 'START' });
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

function toTarget(item) {
  return { tabId: item.tabId, videoId: item.videoId, title: item.title };
}

async function loadFloatingSetting() {
  try {
    const settings = await chrome.storage.local.get(TIMER_ENABLED_KEY);
    floatingEnabled.checked = settings[TIMER_ENABLED_KEY] !== false;
    floatingEnabled.disabled = false;
  } catch {
    announce('Could not load the floating timer setting.');
  }
}

floatingEnabled.addEventListener('change', async () => {
  const enabled = floatingEnabled.checked;
  try {
    await chrome.storage.local.set({ [TIMER_ENABLED_KEY]: enabled });
  } catch {
    await loadFloatingSetting();
    announce('Could not save the floating timer setting.');
  }
});

const popupPort = chrome.runtime.connect?.({ name: 'popup' });
chrome.storage.onChanged?.addListener((changes, area) => {
  if (area === 'local' && TIMER_CHANGE_KEY in changes) refresh();
});

loadFloatingSetting();
refresh();
setInterval(updateClock, 250);
setInterval(refresh, 1000);
