# Study Zone

A desktop Brave MV3 extension that measures time away from one or two exact YouTube videos you have open in selected tabs. Time in other apps counts as away. Returning to the exact selected tab and video settles the current away interval.

## Install

1. Open Brave on the desktop and go to `brave://extensions`.
2. Turn on **Developer mode** (top right).
3. Click **Load unpacked** and select the `extension` folder of this project.
4. Optionally pin Study Zone to the toolbar with the puzzle-piece menu.

No build step, dependencies, or network access are needed.

After updating an unpacked copy, click **Reload** on the Study Zone card in `brave://extensions`. Reload any open web pages where you want the floating timer to appear.

## Use

1. Open one or two YouTube videos in Brave tabs.
2. Click the Study Zone toolbar icon to open the settings popup. Pick up to two videos from **Other open YouTube videos**.
3. Click **Start session**.
4. Stay on either selected video to be "on study". Switching to another tab, navigating to a different video, or focusing another app starts one continuous away interval. The toolbar badge shows `AWAY` while away and `ON` while on study.
5. Click **Return to study** to focus the selected tab and restore its video URL. If its tab was closed, choose a replacement from the open-video list.
6. Click **End session** when done.

The same video survives timestamp changes, page reloads, and playback controls because the extension keys videos by their normalized YouTube ID. A full Brave restart ends the session.

### Floating timer

During a session, the floating timer shows your current and total time away on the visible web page. Drag the **Study Zone** header to move it. You can also focus the header and use the arrow keys. The extension remembers its position across tabs and browser restarts.

Open the toolbar popup and use **Show floating timer** to hide or restore it. The session keeps tracking time while the timer is hidden.

The floating timer requires an HTTP or HTTPS page where Brave grants Study Zone site access. The toolbar popup is available on built-in pages such as `brave://` settings and on the extension store. Full-screen video can cover the floating timer.

## Privacy

The extension keeps selected video titles and URLs in `chrome.storage.session` for the current browser run. It injects a content script on HTTP and HTTPS pages, including YouTube, to show the floating timer. The content script receives session status and timing values. The visibility preference and position are stored in `chrome.storage.local`. The extension records no browsing history and sends no data outside the browser.

## Verify

From the project root:

```sh
node --test extension/test
```

The tests cover URL normalization and the pure session model: continuous away intervals, settling on return, tab and window close, replacement targets, and session start/end.
