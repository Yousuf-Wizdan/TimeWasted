(async () => {
  if (globalThis.studyZoneTimerLoaded) return;
  globalThis.studyZoneTimerLoaded = true;

  const {
    TIMER_ENABLED_KEY, TIMER_POSITION_KEY, TIMER_CHANGE_KEY, formatDuration, readDurations,
  } = await import(chrome.runtime.getURL('lib/timer.js'));

  // Reloading the extension can leave its old panel in an open document.
  document.querySelector('study-zone-timer')?.remove();

  const margin = 12;
  let enabled = false;
  let position = null;
  let clock = null;
  let requestId = 0;
  let ticker = null;
  let hud = null;
  let drag = null;

  function makeHud() {
    const host = document.createElement('study-zone-timer');
    const shadow = host.attachShadow({ mode: 'closed' });
    const stylesheet = new CSSStyleSheet();
    stylesheet.replaceSync(`
      :host {
        all: initial !important;
        display: block !important;
        position: fixed !important;
        left: var(--study-zone-x, 0px) !important;
        top: var(--study-zone-y, 0px) !important;
        z-index: 2147483647 !important;
        direction: ltr;
      }
      * { box-sizing: border-box; }
      section {
        --accent: #ffd17d;
        width: min(164px, calc(100vw - 24px));
        padding: 3px;
        border: 2px solid #0e1519;
        background: #202c32;
        box-shadow: 4px 4px 0 #0e1519bb, inset 0 0 0 1px #69808a;
        color: #eef4ef;
        font: 600 11px/1.2 'Courier New', monospace;
        font-variant-numeric: tabular-nums;
      }
      button {
        display: flex;
        align-items: center;
        gap: 8px;
        width: 100%;
        margin: 0;
        padding: 6px 7px;
        border: 0;
        border-radius: 0;
        background: #314249;
        color: #eef4ef;
        font: inherit;
        text-align: left;
        text-transform: uppercase;
        cursor: grab;
        touch-action: none;
        user-select: none;
      }
      button:active { cursor: grabbing; }
      button:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
      button::before {
        content: '';
        width: 6px;
        height: 6px;
        background: var(--accent);
        box-shadow: 2px 2px 0 #0e1519;
      }
      button::after {
        content: '';
        margin-left: auto;
        width: 8px;
        height: 6px;
        border-block: 2px dotted #b8c8c9;
      }
      .readout { padding: 6px 7px 4px; }
      .caption { color: var(--accent); text-transform: uppercase; }
      .time { color: var(--accent); font-size: 25px; font-weight: bold; }
      .total {
        display: flex;
        justify-content: space-between;
        gap: 5px;
        margin-top: 2px;
        padding-top: 5px;
        border-top: 1px solid #69808a;
      }
    `);
    shadow.adoptedStyleSheets = [stylesheet];

    const panel = document.createElement('section');
    panel.setAttribute('aria-label', 'Study Zone floating timer');
    const handle = document.createElement('button');
    handle.type = 'button';
    handle.textContent = 'Study Zone';
    handle.title = 'Drag or use the arrow keys to move the timer';
    handle.setAttribute('aria-label', 'Move Study Zone timer with the arrow keys');
    const readout = document.createElement('div');
    readout.className = 'readout';
    const caption = document.createElement('div');
    caption.className = 'caption';
    caption.textContent = 'Away now';
    const current = document.createElement('div');
    current.className = 'time';
    current.setAttribute('role', 'timer');
    current.setAttribute('aria-label', 'Current time away');
    const totalRow = document.createElement('div');
    totalRow.className = 'total';
    const total = document.createElement('strong');
    totalRow.append('Total away', total);
    readout.append(caption, current, totalRow);
    panel.append(handle, readout);
    shadow.append(panel);

    handle.addEventListener('pointerdown', startDrag);
    handle.addEventListener('pointermove', moveDrag);
    handle.addEventListener('pointerup', endDrag);
    handle.addEventListener('lostpointercapture', cancelDrag);
    handle.addEventListener('keydown', moveWithKeys);

    return { host, current, total };
  }

  function validPosition(value) {
    return Number.isFinite(value?.x) && Number.isFinite(value?.y) ? value : null;
  }

  function place(next = position) {
    if (!hud?.host.isConnected) return null;
    const { host } = hud;
    const maxX = document.documentElement.clientWidth - host.offsetWidth - margin;
    const maxY = document.documentElement.clientHeight - host.offsetHeight - margin;
    const x = Math.max(margin, Math.min(next?.x ?? maxX, maxX));
    const y = Math.max(margin, Math.min(next?.y ?? maxY, maxY));
    host.style.setProperty('--study-zone-x', `${x}px`, 'important');
    host.style.setProperty('--study-zone-y', `${y}px`, 'important');
    return { x, y };
  }

  function savePosition(next) {
    position = next;
    chrome.storage.local.set({ [TIMER_POSITION_KEY]: next }).catch(reportError);
  }

  function startDrag(event) {
    if (!event.isPrimary || event.button !== 0 || drag) return;
    const { x, y } = hud.host.getBoundingClientRect();
    drag = { id: event.pointerId, x, y, startX: event.clientX, startY: event.clientY };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function moveDrag(event) {
    if (drag?.id !== event.pointerId) return;
    place({ x: drag.x + event.clientX - drag.startX, y: drag.y + event.clientY - drag.startY });
  }

  function endDrag(event) {
    if (drag?.id !== event.pointerId) return;
    moveDrag(event);
    const { x, y } = hud.host.getBoundingClientRect();
    if (x !== drag.x || y !== drag.y) savePosition({ x, y });
    drag = null;
  }

  function cancelDrag(event) {
    if (drag?.id !== event.pointerId) return;
    drag = null;
    place();
  }

  function moveWithKeys(event) {
    const directions = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] };
    const direction = directions[event.key];
    if (!Array.isArray(direction) || drag) return;
    event.preventDefault();
    event.stopPropagation();
    const { x, y } = hud.host.getBoundingClientRect();
    const step = event.shiftKey ? 32 : 8;
    savePosition(place({ x: x + direction[0] * step, y: y + direction[1] * step }));
  }

  function updateClock() {
    const { awayMs, totalMs } = readDurations(clock, Date.now());
    const current = formatDuration(awayMs);
    const total = formatDuration(totalMs);
    if (hud.current.textContent !== current) hud.current.textContent = current;
    if (hud.total.textContent !== total) hud.total.textContent = total;
  }

  function show() {
    hud ??= makeHud();
    updateClock();
    if (!hud.host.isConnected) {
      document.documentElement.append(hud.host);
      place();
    }
    ticker ??= setInterval(updateClock, 250);
  }

  function hide() {
    clearInterval(ticker);
    ticker = null;
    drag = null;
    hud?.host.remove();
  }

  async function refresh() {
    const id = ++requestId;
    if (!enabled || document.visibilityState !== 'visible') {
      hide();
      return;
    }
    try {
      const next = await chrome.runtime.sendMessage({ type: 'GET_TIMER' });
      if (id !== requestId) return;
      clock = next;
      if (clock?.status === 'running' && !clock.onStudy) show();
      else hide();
    } catch (error) {
      if (id === requestId) hide();
      reportError(error);
    }
  }

  document.addEventListener('visibilitychange', refresh);
  window.addEventListener('resize', () => { if (!drag) place(); });

  const settings = await chrome.storage.local.get([TIMER_ENABLED_KEY, TIMER_POSITION_KEY]);
  enabled = settings[TIMER_ENABLED_KEY] !== false;
  position = validPosition(settings[TIMER_POSITION_KEY]);
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (TIMER_POSITION_KEY in changes) {
      position = validPosition(changes[TIMER_POSITION_KEY].newValue);
      if (!drag) place();
    }
    if (TIMER_ENABLED_KEY in changes) enabled = changes[TIMER_ENABLED_KEY].newValue !== false;
    if (TIMER_ENABLED_KEY in changes || TIMER_CHANGE_KEY in changes) refresh();
  });
  await refresh();
})().catch(reportError);

function reportError(error) {
  console.warn('[study-zone] floating timer unavailable', error);
}
