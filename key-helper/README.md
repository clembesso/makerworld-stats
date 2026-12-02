# MakerWorld Stats key helper

A tiny browser extension that connects your self-hosted [MakerWorld Stats](../README.md) with your **MakerWorld access key** (the `token` cookie of makerworld.com) in one click, without the developer tools. It is the easy way for accounts with two-factor authentication or created with Google or Apple.

- You open your site's connection page and click the extension's icon. It shows the page's address, then puts the key **directly into that page**, which connects.
- **Nothing goes through the clipboard**, so the key is not left there for other apps.
- It reads one cookie (`token` on makerworld.com), only when you click. It never shows, stores or sends the key anywhere else.
- It only fills a page that declares itself a MakerWorld Stats connection page. It refuses plain-HTTP pages outside your home network (the key would travel unencrypted).
- Permissions: `cookies` on `https://makerworld.com/*`, and `activeTab` + `scripting` (the current tab, only after you click the icon).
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
2. On your MakerWorld Stats site, open the connection page (Settings → **Connect another account**).
3. Click the extension's icon, check the address it shows, then click **Connect this page**.

The popup tells you when the key stops working (about 3 months). After that, do it again.

The key gives access to your Bambu Lab account: only use the helper on a site you host yourself.
