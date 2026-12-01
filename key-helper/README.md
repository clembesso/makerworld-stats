# MakerWorld Stats key helper

A tiny browser extension that copies your **MakerWorld access key** (the `token` cookie of makerworld.com) to the clipboard in one click, so you can connect your self-hosted [MakerWorld Stats](../README.md) without opening the developer tools. It is the easy way for accounts with two-factor authentication or created with Google or Apple.

- Reads one cookie (`token` on makerworld.com) when you click the button, and copies it to the clipboard.
- Never shows, stores or sends the key anywhere.
- Permissions: `cookies` and `clipboardWrite`, on `https://makerworld.com/*` only.
- English and French.

## Install

**Chrome, Edge, Brave** (Chromium):

1. Download this repository (green **Code** button → **Download ZIP**) and unzip it, or `git clone` it.
2. Open `chrome://extensions` and turn on **Developer mode** (top right).
3. Click **Load unpacked** and choose the `key-helper` folder.
4. Pin the extension (puzzle icon → pin).

**Firefox**: open `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on…** and choose `key-helper/manifest.json`. A temporary add-on is removed when Firefox restarts.

## Use

1. Log in on makerworld.com in the same browser.
2. Click the extension's icon, then **Copy my access key**.
3. On your MakerWorld Stats site, open the connection page (Settings → **Connect another account**), unfold **Or paste an access key**, paste and click **Use this key**.

The popup tells you when the key stops working (about 3 months). After that, copy it again and paste it again.

Keep the key secret: it gives access to your Bambu Lab account. Only paste it into a site you host yourself. To clear it from the clipboard, copy something else.
