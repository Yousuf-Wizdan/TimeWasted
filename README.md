# Study Zone

A desktop Brave MV3 extension that measures time away from one or two exact YouTube videos you have open in selected tabs. Time in other apps counts as away. Returning to the exact selected tab and video settles the current away interval.

## Install

1. Open Brave on the desktop and go to `brave://extensions`.
2. Turn on **Developer mode** (top right).
3. Click **Load unpacked** and select the `extension` folder of this project.
4. Optionally pin Study Zone to the toolbar with the puzzle-piece menu.

No build step, dependencies, or network access are needed.

## Use

1. Open one or two YouTube videos in Brave tabs.
2. Click the Study Zone icon. Pick up to two videos from **Other open YouTube videos**.
3. Click **Start session**.
4. Stay on either selected video to be "on study". Switching tabs, moving the URL to a different video, or focusing another app turns the card amber and starts one continuous away interval. The toolbar badge shows `AWAY` while away and `ON` while on study.
5. Click **Return to study** to focus the selected tab and restore its video URL. If its tab was closed, choose a replacement from the open-video list.
6. Click **End session** when done.

The same video survives timestamp changes, page reloads, and playback controls because the extension keys videos by their normalized YouTube ID. A full Brave restart ends the session.

## Privacy

Selected video titles and canonical YouTube URLs are kept locally in `chrome.storage.session` for the current browser run. No browsing history is recorded, no data leaves the browser, and no scripts are injected into YouTube.

## Verify

From the project root:

```sh
node --test extension/test
```

The tests cover URL normalization and the pure session model: continuous away intervals, settling on return, tab and window close, replacement targets, and session start/end.
