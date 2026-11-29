# Study Zone

Study Zone is a desktop Brave extension that tracks how much time you spend on one or two web pages during a study session. It tracks each selected page in its original tab and counts time in other tabs, on other pages, or in other apps as away time.

## Screenshots

| Set up a session | Track an active session |
| :---: | :---: |
| ![Study Zone popup with two selected YouTube videos, an optional goal, and the Start session button](docs/screenshots/session-setup.png) | ![Study Zone popup with an active goal, study and away timers, and the selected video marked Watching](docs/screenshots/active-session.png) |

The screenshots show the installed extension in Chromium with sample video tabs.

## Install in Brave

Clone the repository or download and extract it from GitHub.

```sh
git clone https://github.com/Yousuf-Wizdan/TimeWasted.git
```

1. Open `brave://extensions` in desktop Brave.
2. Turn on **Developer mode**.
3. Click **Load unpacked** and select the [extension](extension/) folder inside the downloaded repository.
4. Open **Study Zone** from the Extensions menu. Pin it to the toolbar if you want the session badge visible.

The unpacked extension requires no build step or package installation. To load changes after updating the repository, click **Reload** on the Study Zone card.

## Run a study session

1. Open the web pages or YouTube videos you want to study in Brave.
2. Open **Study Zone**. Under **Other open web tabs**, click **Add** for one or two tabs.
3. Enter an optional **Session goal** and click **Start session**.
4. Open the popup to see **Study**, **Total away**, **Total**, and **Away now**. The badge shows `ON` while a selected page is active in its original tab and `AWAY` while you are elsewhere.
5. Click **Return to study** to focus the selected tab and restore the page if its address changed. If you closed the tab, select a replacement in the popup.
6. Click **End session**. If you set a goal, choose **Mark done** or **Carry forward**.

Refreshing a selected video or changing its timestamp keeps it part of the session. Fully quitting Brave clears the current session.

### Floating timer and return nudge

With **Show floating timer** enabled, eligible web pages show your current and total away time while you are away. Drag the **Study Zone** header to move the timer, or focus the header and use the arrow keys. Use **Return to study nudge** to set how long the extension waits before prompting you to go back, or choose **Off**.

The floating timer needs site access on an HTTP or HTTPS page. On built-in Brave pages, use the toolbar popup to check the session. Hiding the floating timer keeps the session running.

## Privacy

Study Zone stores the current session, selected tab titles and URLs, and the optional goal in browser session storage. It saves the floating timer position, visibility, and nudge delay in local extension storage. A content script runs on HTTP and HTTPS pages to display the floating timer. Study Zone records no browsing history and sends no data outside the browser.

## Run the tests

From the repository root, run:

```sh
node --test extension/test
```

The tests cover YouTube URL normalization, session timing, return and replacement behavior, goals, and nudges.
