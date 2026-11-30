(async () => {
  if (globalThis.studyZoneTimerLoaded) return;
  globalThis.studyZoneTimerLoaded = true;

  const {
    TIMER_ENABLED_KEY, TIMER_POSITION_KEY, TIMER_COMPACT_KEY, TIMER_CHANGE_KEY,
    formatDuration, readDurations,
    NUDGE_DELAY_KEY, nudgeIsDue, readNudgeDelay,
  } = await import(chrome.runtime.getURL('lib/timer.js'));
  const { DISTRACTION_DOMAINS_KEY } = await import(chrome.runtime.getURL('lib/distractions.js'));

  // Reloading the extension can leave its old panel in an open document.
  document.querySelector('study-zone-timer')?.remove();
  document.querySelector('study-zone-pause')?.remove();

  const margin = 12;
  const waitingAfterMs = 120_000;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let enabled = false;
  let compact = false;
  let compactPending = false;
  let position = null;
  let clock = null;
  let nudgeDelay = 0;
  let actionPending = false;
  let requestId = 0;
  let ticker = null;
  let welcomeTimeout = null;
  let shownWelcomeUntil = null;
  let phase = 'hidden';
  let hud = null;
  let drag = null;
  let pause = null;
  let continued = null;
  let checkDistractions = false;
  let breakTimeout;

  function hidePause() {
    if (!pause) return;
    pause.dialog.close();
    pause.host.remove();
    pause = null;
  }

  function showPause(session, pageUrl) {
    if (pause?.host.isConnected && pause.session === session && pause.pageUrl === pageUrl) return;
    hidePause();
    const host = document.createElement('study-zone-pause');
    const shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = `
      <style>
        :host { all: initial; color-scheme: dark; }
        dialog {
          box-sizing: border-box; width: min(420px, calc(100% - 32px)); padding: 28px;
          border: 1px solid #536a73; background: #172126; color: #eef4ef;
          font: 16px/1.5 system-ui, sans-serif;
        }
        dialog::backdrop { background: #10181c; }
        h1 { font-size: 22px; margin: 0; }
        p { margin: 12px 0 20px; }
        footer { display: flex; flex-wrap: wrap; gap: 10px; }
        button {
          border: 1px solid #536a73; padding: 9px 12px; cursor: pointer;
          background: #202c32; color: #eef4ef; font: inherit;
        }
        button[autofocus] { background: #9cf3ac; color: #102519; font-weight: 650; }
        button:focus-visible { outline: 2px solid #9cf3ac; outline-offset: 3px; }
        p[role="status"] { margin-bottom: 0; color: #ffd17d; }
        p[role="status"]:empty { display: none; }
      </style>
      <dialog aria-labelledby="pause-heading">
        <h1 id="pause-heading">Pause for a moment</h1>
        <p>You’re in a study session. Return to your study tab or continue to this page.</p>
        <footer>
          <button type="button" autofocus>Back to study</button>
          <button type="button">Continue anyway</button>
        </footer>
        <p role="status"></p>
      </dialog>`;
    const dialog = shadow.querySelector('dialog');
    const [back, proceed] = shadow.querySelectorAll('button');
    dialog.addEventListener('cancel', (event) => event.preventDefault());
    back.addEventListener('click', async (event) => {
      if (!event.isTrusted) return;
      back.disabled = true;
      try {
        const result = await chrome.runtime.sendMessage({ type: 'RETURN_FROM_PAUSE', session, pageUrl });
        if (!result?.ok) {
          shadow.querySelector('[role="status"]').textContent = 'Open Study Zone in the toolbar to check your study tabs.';
        }
      } catch (error) {
        reportError(error);
      } finally {
        back.disabled = false;
        refresh();
      }
    });
    proceed.addEventListener('click', (event) => {
      if (!event.isTrusted) return;
      continued = { session, pageUrl };
      hidePause();
      refresh();
    });
    pause = { host, dialog, session, pageUrl };
    document.documentElement.append(host);
    dialog.showModal();
  }

  const moth = [
    '     y             y',
    '      y           y',
    '       oy       yo',
    '        o       o',
    '       ooooooooooo',
    '    oooLLLLLLLLLLLooo',
    '  oooLLlllllllllllLLooo',
    ' owwLlllllllllllllllLwwo',
    ' owwLlllllllllllllllLwwo',
    'owwLlllllllllllllllllLwwo',
    'owwLlllllllllllllllllLwwo',
    'owwLllpplllllllllppllLwwo',
    'owwLlllllllllllllllllLwwo',
    ' owwLLlllllllllllllLLwwo',
    '  owwwLLlllllllLLLwwwwo',
    '   ooowwLLLLLLLwwwoooo',
    '     ooooLLLLoooooo',
    '        oyoooyo',
    '         o   o',
  ];
  const mothColors = {
    o: '#29203d', y: '#ffd17d', L: '#bba6e5', l: '#e7d8ff', w: '#8069a5', p: '#e098b7',
  };

  function paintMascot(pose) {
    const { mascot } = hud;
    if (mascot.dataset.pose === pose) return;
    mascot.dataset.pose = pose;
    const brush = mascot.getContext('2d');
    if (!brush) return;

    brush.clearRect(0, 0, mascot.width, mascot.height);
    moth.forEach((row, y) => {
      Array.from(row).forEach((pixel, x) => {
        if (pixel === ' ') return;
        brush.fillStyle = mothColors[pixel];
        brush.fillRect(x + 1, y + 2, 1, 1);
      });
    });
    brush.fillStyle = mothColors.o;
    for (const x of [8, 16]) {
      if (pose === 'alert') {
        brush.fillRect(x, 10, 2, 3);
      } else if (pose === 'waiting') {
        brush.fillRect(x, 12, 3, 1);
      } else {
        brush.fillRect(x + 1, 10, 1, 1);
        brush.fillRect(x, 11, 1, 1);
        brush.fillRect(x + 2, 11, 1, 1);
      }
    }
    brush.fillRect(12, 14, 3, 1);
    if (pose === 'happy') {
      brush.fillRect(13, 15, 1, 1);
      brush.fillStyle = mothColors.y;
      brush.fillRect(23, 3, 1, 5);
      brush.fillRect(21, 5, 5, 1);
    } else if (pose === 'waiting') {
      brush.fillStyle = mothColors.L;
      brush.fillRect(22, 1, 4, 1);
      brush.fillRect(24, 2, 1, 1);
      brush.fillRect(23, 3, 1, 1);
      brush.fillRect(22, 4, 4, 1);
    }
  }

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
        width: min(190px, calc(100vw - 24px));
        padding: 3px;
        border: 2px solid #0e1519;
        background: #202c32;
        box-shadow: 4px 4px 0 #0e1519bb, inset 0 0 0 1px #69808a;
        color: #eef4ef;
        font: 600 11px/1.2 'Courier New', monospace;
        font-variant-numeric: tabular-nums;
      }
      section.compact { width: min(154px, calc(100vw - 24px)); }
      [hidden] { display: none !important; }
      header { display: flex; gap: 2px; }
      button {
        margin: 0;
        border: 0;
        border-radius: 0;
        background: #314249;
        color: #eef4ef;
        font: inherit;
        cursor: pointer;
      }
      button:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
      .handle {
        display: flex;
        align-items: center;
        gap: 8px;
        flex: 1;
        min-width: 0;
        padding: 6px 7px;
        text-align: left;
        text-transform: uppercase;
        cursor: grab;
        touch-action: none;
        user-select: none;
      }
      .handle:active { cursor: grabbing; }
      .handle::before {
        content: '';
        width: 6px;
        height: 6px;
        background: var(--accent);
        box-shadow: 2px 2px 0 #0e1519;
      }
      .handle::after {
        content: '';
        margin-left: auto;
        width: 8px;
        height: 6px;
        border-block: 2px dotted #b8c8c9;
      }
      .compact-toggle {
        flex: 0 0 29px;
        min-height: 26px;
        padding: 0;
        color: var(--accent);
        font-size: 17px;
        line-height: 1;
      }
      .compact-toggle:hover { background: #41555e; }
      .compact-toggle[aria-pressed="true"] { background: #172126; }
      .readout { padding: 6px 7px; }
      .screen {
        display: flex;
        min-height: 49px;
        align-items: center;
        justify-content: space-between;
        gap: 3px;
        padding: 3px 5px;
        background: #192429;
        box-shadow: inset 0 0 0 1px #43545a;
      }
      .caption { color: var(--accent); text-transform: uppercase; }
      .time { color: var(--accent); font-size: 25px; font-weight: bold; line-height: 1.1; }
      canvas {
        flex: 0 0 auto;
        width: 54px;
        height: 42px;
        image-rendering: pixelated;
      }
      .total {
        display: flex;
        justify-content: space-between;
        gap: 5px;
        margin-top: 5px;
        padding-top: 5px;
        border-top: 1px solid #69808a;
      }
      .actions {
        display: flex;
        gap: 3px;
        margin-top: 7px;
      }
      .actions button { padding: 6px 5px; }
      .actions button:disabled { opacity: .65; cursor: default; }
      .return {
        flex: 1;
        color: #1b2427;
        background: #ffd17d;
        box-shadow: inset 0 -2px #b78941;
      }
      .return:hover { background: #ffe1a7; }
      .return:focus-visible { outline-color: #1b2427; }
      .dismiss { min-width: 24px; }
      .nudge-prompt { margin: 6px 0 0; color: var(--accent); }
      .nudge-prompt:empty { position: absolute; }
      .notice { margin: 5px 0 0; color: #ffe1a7; }
      .notice:empty { position: absolute; }
      section[data-phase="welcome"] {
        --accent: #b2ebc0;
        animation: welcome var(--welcome-duration) linear both;
      }
      .welcome { color: var(--accent); font-size: 13px; }
      @keyframes welcome {
        0%, 75% { opacity: 1; }
        100% { opacity: 0; }
      }
      @media (prefers-reduced-motion: reduce) {
        section[data-phase="welcome"] { animation: none; }
      }
    `);
    shadow.adoptedStyleSheets = [stylesheet];

    const panel = document.createElement('section');
    panel.setAttribute('aria-label', 'Study Zone floating timer');
    const header = document.createElement('header');
    const handle = document.createElement('button');
    handle.type = 'button';
    handle.className = 'handle';
    handle.textContent = 'Study Zone';
    handle.title = 'Drag or use the arrow keys to move the timer';
    handle.setAttribute('aria-label', 'Move Study Zone timer with the arrow keys');
    const compactToggle = document.createElement('button');
    compactToggle.type = 'button';
    compactToggle.className = 'compact-toggle';
    compactToggle.title = 'Compact mode';
    compactToggle.setAttribute('aria-label', 'Compact mode');
    header.append(handle, compactToggle);
    const readout = document.createElement('div');
    readout.className = 'readout';
    const screen = document.createElement('div');
    screen.className = 'screen';
    const clocks = document.createElement('div');
    const caption = document.createElement('div');
    caption.className = 'caption';
    caption.textContent = 'Away now';
    const current = document.createElement('div');
    current.className = 'time';
    current.setAttribute('role', 'timer');
    current.setAttribute('aria-label', 'Current time away');
    clocks.append(caption, current);
    const welcome = document.createElement('div');
    welcome.className = 'welcome';
    welcome.setAttribute('role', 'status');
    welcome.textContent = 'Welcome back';
    const mascot = document.createElement('canvas');
    mascot.width = 27;
    mascot.height = 21;
    mascot.setAttribute('aria-hidden', 'true');
    screen.append(clocks, welcome, mascot);
    const totalRow = document.createElement('div');
    totalRow.className = 'total';
    const total = document.createElement('strong');
    totalRow.append('Total away', total);
    const actions = document.createElement('div');
    actions.className = 'actions';
    const returnButton = document.createElement('button');
    returnButton.type = 'button';
    returnButton.className = 'return';
    returnButton.textContent = 'Back to study';
    const dismissButton = document.createElement('button');
    dismissButton.type = 'button';
    dismissButton.className = 'dismiss';
    dismissButton.hidden = true;
    dismissButton.textContent = '×';
    dismissButton.setAttribute('aria-label', 'Dismiss return nudge');
    const nudgePrompt = document.createElement('p');
    nudgePrompt.className = 'nudge-prompt';
    nudgePrompt.setAttribute('role', 'status');
    const notice = document.createElement('p');
    notice.className = 'notice';
    notice.setAttribute('role', 'status');
    actions.append(returnButton, dismissButton);
    readout.append(screen, totalRow, nudgePrompt, actions, notice);
    panel.append(header, readout);
    shadow.append(panel);

    handle.addEventListener('pointerdown', startDrag);
    handle.addEventListener('pointermove', moveDrag);
    handle.addEventListener('pointerup', endDrag);
    handle.addEventListener('lostpointercapture', cancelDrag);
    handle.addEventListener('keydown', moveWithKeys);
    compactToggle.addEventListener('click', toggleCompact);
    returnButton.addEventListener('click', (event) => act(event, 'RETURN'));
    dismissButton.addEventListener('click', (event) => act(event, 'NUDGE_DISMISS'));

    return {
      host, shadow, panel, header, compactToggle, clocks, current, totalRow, total, welcome,
      mascot, actions, returnButton, dismissButton, notice, nudgePrompt,
    };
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
    const now = Date.now();
    const { awayMs, totalMs } = readDurations(clock, now);
    const current = formatDuration(awayMs);
    const total = formatDuration(totalMs);
    if (hud.current.textContent !== current) hud.current.textContent = current;
    if (hud.total.textContent !== total) hud.total.textContent = total;
    if (!compact) paintMascot(awayMs >= waitingAfterMs ? 'waiting' : 'alert');
    const showNudge = nudgeIsDue(clock, now, nudgeDelay);
    if (hud.dismissButton.hidden === showNudge) {
      if (!showNudge && hud.shadow.activeElement === hud.dismissButton) hud.returnButton.focus();
      hud.nudgePrompt.textContent = showNudge ? 'Ready to get back to study?' : '';
      hud.dismissButton.hidden = !showNudge;
      if (!drag) place();
    }
  }

  function syncCompact() {
    if (!hud) return;
    hud.panel.classList.toggle('compact', compact);
    hud.compactToggle.setAttribute('aria-pressed', String(compact));
    hud.compactToggle.textContent = compact ? '+' : '−';
    hud.mascot.hidden = compact;
    if (!compact && phase === 'welcome') paintMascot('happy');
    if (phase === 'away') updateClock();
    if (!drag) place();
  }

  async function toggleCompact(event) {
    if (!event.isTrusted || compactPending || phase !== 'away') return;
    compactPending = true;
    try {
      await chrome.storage.local.set({ [TIMER_COMPACT_KEY]: !compact });
    } catch (error) {
      reportError(error);
    } finally {
      compactPending = false;
    }
  }

  async function act(event, type) {
    if (!event.isTrusted || actionPending || phase !== 'away') return;
    const awaySince = clock.awaySince;
    if (type === 'NUDGE_DISMISS' && !nudgeIsDue(clock, Date.now(), nudgeDelay)) return;
    actionPending = true;
    hud.returnButton.disabled = hud.dismissButton.disabled = true;
    let result;
    try {
      result = await chrome.runtime.sendMessage({ type, awaySince });
    } catch (error) {
      reportError(error);
    } finally {
      actionPending = false;
      hud.returnButton.disabled = hud.dismissButton.disabled = false;
    }
    await refresh();
    if (type === 'NUDGE_DISMISS' || phase !== 'away' || clock.awaySince !== awaySince) return;
    hud.notice.textContent = result?.ok ? '' : result?.reason === 'closed'
      ? 'Study tab closed. Open Study Zone in the toolbar to replace it.'
      : result?.reason === 'empty'
        ? 'Open Study Zone in the toolbar to choose a study tab.'
        : 'Could not return. Try again.';
    if (!drag) place();
  }

  function show(nextPhase, remaining) {
    hud ??= makeHud();
    if (phase !== nextPhase) {
      stopTimers();
      drag = null;
      phase = nextPhase;
      const away = phase === 'away';
      hud.panel.dataset.phase = phase;
      hud.header.hidden = hud.clocks.hidden = hud.totalRow.hidden = hud.actions.hidden = hud.notice.hidden =
        hud.nudgePrompt.hidden = !away;
      hud.welcome.hidden = away;
      if (away) {
        ticker = setInterval(updateClock, 250);
      } else {
        hud.panel.style.setProperty('--welcome-duration', `${remaining}ms`);
        welcomeTimeout = setTimeout(hide, remaining);
      }
    }
    syncCompact();
    if (!hud.host.isConnected) {
      document.documentElement.append(hud.host);
      place();
    }
  }

  function stopTimers() {
    clearInterval(ticker);
    ticker = null;
    clearTimeout(welcomeTimeout);
    welcomeTimeout = null;
  }

  function hide() {
    stopTimers();
    phase = 'hidden';
    drag = null;
    hud?.host.remove();
  }

  async function refresh() {
    const id = ++requestId;
    const pageUrl = location.href;
    if (continued?.pageUrl !== pageUrl) continued = null;
    if (pause?.pageUrl !== pageUrl) hidePause();
    clearTimeout(breakTimeout);
    if ((!enabled && !checkDistractions) || document.visibilityState !== 'visible') {
      hide();
      hidePause();
      return;
    }
    try {
      const next = await chrome.runtime.sendMessage({ type: 'GET_TIMER', pageUrl });
      if (id !== requestId || pageUrl !== location.href) return;
      if (hud && next?.awaySince !== clock?.awaySince) hud.notice.textContent = '';
      clock = next;
      if (next?.pauseSession != null && continued?.session !== next.pauseSession) {
        hide();
        showPause(next.pauseSession, pageUrl);
        return;
      }
      hidePause();
      if (clock?.breakEndsAt != null) {
        hide();
        breakTimeout = setTimeout(refresh, Math.max(0, clock.breakEndsAt - Date.now()));
        return;
      }
      if (!enabled) {
        hide();
        return;
      }
      if (clock?.status === 'running' && !clock.onStudy) {
        show('away');
        return;
      }
      const until = clock?.welcomeUntil;
      const remaining = until - Date.now();
      if (remaining > 0) {
        if (phase === 'welcome' && until !== shownWelcomeUntil) hide();
        const canShow = phase === 'welcome' || until !== shownWelcomeUntil;
        shownWelcomeUntil = until;
        if (canShow && !reducedMotion.matches) {
          show('welcome', remaining);
          return;
        }
      }
      hide();
    } catch (error) {
      if (id === requestId) {
        hide();
        hidePause();
      }
      reportError(error);
    }
  }

  document.addEventListener('visibilitychange', refresh);
  window.addEventListener('pageshow', refresh);
  window.addEventListener('popstate', refresh);
  window.addEventListener('hashchange', refresh);
  window.addEventListener('resize', () => { if (!drag) place(); });
  reducedMotion.addEventListener('change', refresh);

  const settings = await chrome.storage.local.get([
    TIMER_ENABLED_KEY, TIMER_POSITION_KEY, TIMER_COMPACT_KEY, NUDGE_DELAY_KEY, DISTRACTION_DOMAINS_KEY,
  ]);
  enabled = settings[TIMER_ENABLED_KEY] !== false;
  position = validPosition(settings[TIMER_POSITION_KEY]);
  compact = settings[TIMER_COMPACT_KEY] === true;
  nudgeDelay = readNudgeDelay(settings[NUDGE_DELAY_KEY]);
  checkDistractions = Boolean(settings[DISTRACTION_DOMAINS_KEY]?.length);
  chrome.runtime.onMessage.addListener((message, sender) => {
    if (sender.id === chrome.runtime.id && message.type === 'PAGE_CHANGED') refresh();
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (TIMER_POSITION_KEY in changes) {
      position = validPosition(changes[TIMER_POSITION_KEY].newValue);
      if (!drag) place();
    }
    if (TIMER_COMPACT_KEY in changes) {
      compact = changes[TIMER_COMPACT_KEY].newValue === true;
      syncCompact();
    }
    if (TIMER_ENABLED_KEY in changes) enabled = changes[TIMER_ENABLED_KEY].newValue !== false;
    if (NUDGE_DELAY_KEY in changes) nudgeDelay = readNudgeDelay(changes[NUDGE_DELAY_KEY].newValue);
    if (DISTRACTION_DOMAINS_KEY in changes) checkDistractions = Boolean(changes[DISTRACTION_DOMAINS_KEY].newValue?.length);
    if (TIMER_ENABLED_KEY in changes || TIMER_CHANGE_KEY in changes || DISTRACTION_DOMAINS_KEY in changes) refresh();
  });
  await refresh();
})().catch(reportError);

function reportError(error) {
  console.warn('[study-zone] floating timer unavailable', error);
}
