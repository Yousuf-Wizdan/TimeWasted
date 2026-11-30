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

Turn on **Desktop return nudge** to get one notification per away stretch when Brave loses focus for the selected delay. Click the notification to return to your study tab. Choose **Off** for the delay to disable both nudges.

### Pause on distraction sites

Open **Distraction sites** in the popup, enter one domain per line, and click **Save sites**. Each domain includes its subdomains. During a session, matching pages show a pause with **Back to study** and **Continue anyway**. Continuing lets you use that page for the current visit. Selected study pages in their original tabs and planned breaks are exempt. The pause also works with the floating timer hidden. The list starts empty.

### Take a five-minute break

Click **Take a 5-minute break** in the popup. The badge shows `BRK`, and the popup shows the countdown. Break time is excluded from the study, away, and session totals. Click **Resume study** to end the break early and return to a study tab. When the break expires, tracking resumes and Study Zone sends a desktop reminder. **End session** also ends a break.

## Privacy

Study Zone stores the current session, selected tab titles and URLs, and the optional goal in browser session storage. It saves the distraction list, floating timer settings, and nudge settings in local extension storage. A content script runs on HTTP and HTTPS pages to display the floating timer and distraction pause. Study Zone records no browsing history and sends no data outside the browser.

## Run the tests

From the repository root, run:

```sh
node --test extension/test
```

The tests cover YouTube URL normalization, session and break timing, return and replacement behavior, goals, distraction matching, and nudges.
