# FitGirl-FuckingFast Auto Downloader

A Chrome extension that detects supported download buttons and tries to start downloads automatically.

## Video Tutorial

[![Watch the installation and usage tutorial on YouTube](https://i.ytimg.com/vi/c3e2ZXySF-k/hqdefault.jpg)](https://www.youtube.com/watch?v=c3e2ZXySF-k)

Watch the video for a step-by-step installation and usage guide.

## Features

- Automatically detects supported download buttons.
- Works independently across multiple tabs.
- Makes at most one automatic click per page load.
- Shows download status when Chrome provides enough information.
- Lets you turn automation on or off from a simple popup.
- From v1.1.0, can close a file tab after Chrome confirms its download. See the limits under [Auto Close Tabs](#auto-close-tabs).

![Extension popup with Auto Download and Auto Close Tabs switched on](docs/popup-v1.1.0.png)

## Installation Guide

Use Google Chrome on a computer. These ZIP extraction steps are for Windows.

1. Open the [GitHub repository](https://github.com/sakithw/FitGirl-FuckingFast-Auto-Downloader).
2. Open the [latest release](https://github.com/sakithw/FitGirl-FuckingFast-Auto-Downloader/releases/latest). Under **Assets**, download the ZIP named **FitGirl-FuckingFast-Auto-Downloader** followed by the version number. Skip **Source code (zip)**.
3. In your **Downloads** folder, right-click the ZIP and choose **Extract All**, then **Extract**. Keep the extracted folder after installation.
4. Open Google Chrome.
5. Type `chrome://extensions` in the address bar and press **Enter**.
6. Turn on **Developer mode** in the top right.
7. Click **Load unpacked**.
8. Select the extracted folder that contains `manifest.json`.
9. Find the extension in the list and make sure its switch is on.

### Updating from an older version

1. Extract the new ZIP and copy its files over the ones in your existing extension folder.
2. In `chrome://extensions`, click the reload icon on the extension's card.
3. Refresh any FuckingFast pages that are already open.

Chrome treats a different folder as a separate extension. If you load the new version from a new folder, remove the old one first. Otherwise both can click the same page. A new folder also starts with default settings.

## How to Use

1. Open a file page on `https://fuckingfast.co`.
2. Make sure the extension is enabled in `chrome://extensions`.
3. Click Chrome’s **Extensions** puzzle-piece icon and open **FitGirl-FuckingFast Auto Downloader**. Check that it says **Automation Enabled**. From v1.1.0, Auto Download starts **on**. In v1.0.0, select **Enable Auto Download** first. If you just turned it on, refresh the file page.
4. The extension looks for a supported **DOWNLOAD** button and clicks it once if it finds one.
5. Open **Downloads** from Chrome’s menu or visit `chrome://downloads` to check whether the download started.

Open each file link yourself in a separate tab. The tabs work independently.

To stop automatic clicking, open the popup and select **Disable Auto Download**. Your choice is saved.

### Auto Close Tabs

This feature needs v1.1.0 or later. Auto Close Tabs starts **on** and waits **2 seconds** after Chrome confirms the download. Use the popup to turn it off or pick 1, 2, 3 or 5 seconds. Turning off either switch cancels pending closes.

A tab closes only when Chrome reports that the download came from that exact file page. Chrome may leave this out, especially when the file is served from another address. The tab then stays open even though the download works, and you can close it yourself.

Tabs also stay open if you click on the page, the page changes, or the download needs attention. Pinned tabs and the last tab in a window always stay open.

## Important Notes

- Only file pages on `https://fuckingfast.co` are supported. Website changes can affect detection.
- The extension leaves CAPTCHA and access restrictions in place.
- There is no bulk import. Use the extension only for files you’re authorized to download.
- This is an independent project with no affiliation with FitGirl Repacks or FuckingFast. Updates are installed manually from GitHub.

## Troubleshooting

**Extension not working?** Check that the extension is enabled and the popup says **Automation Enabled**. If the download hasn’t already started, refresh the file page.

**Download not starting?** Check that you’re on a supported file page and look for errors in the popup. Check Chrome’s **Downloads** before clicking the site’s button manually. A download can start even if the popup says it’s unconfirmed.

**Tab not closing?** This is expected when Chrome doesn’t report which page started the download. Check Chrome’s **Downloads**, then close the tab yourself.

**Still not working?** Open a GitHub issue using the link below. Include your Chrome version and the error message. Leave out private URLs, cookies, and download tokens.

## Privacy

- **Storage** saves your settings in Chrome. It also keeps temporary page and download status, with page addresses and filenames stored only as hashes. Chrome clears the temporary status when it closes.
- **Downloads** lets the extension check download details to see whether a download started. It does not read downloaded files.
- **Alarms** lets the extension stop waiting when it can’t confirm a download, and clean up pending tab closes.

The extension can read and interact with supported FuckingFast pages. Settings and status stay in Chrome. The extension has no analytics.

## Support

[Open a GitHub issue](https://github.com/sakithw/FitGirl-FuckingFast-Auto-Downloader/issues). If you find the project useful, give the repository a star.

For technical details, see the [project roadmap](ROADMAP.md) and [automation design notes](docs/phase3-design.md).
