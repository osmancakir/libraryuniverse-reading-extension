# Word in Context

A Chrome Manifest V3 extension that explains a selected word according to the
sentence in which it appears.

The interface follows the Library Universe design system in
[docs/brand-design.md](docs/brand-design.md): paper white, library black, a
serif for words and a sans for everything else, and Warm Brass as this
product's single accent. Type comes from system font stacks — no font is
bundled or fetched, so the card never pulls a resource onto the page you are
reading.

Explanations come from the Library Universe web app. The extension holds no
OpenAI key and no password — it pairs with your account once and stores a
scoped access token.

Every word you look up is kept in your reader at
`https://libraryuniverse.com/reader`, grouped by the page you read it on, with
a link back to that page.

## Install locally

1. Open `chrome://extensions`.
2. Enable **Developer mode**.
3. Click **Load unpacked** and select this folder.
4. On the settings page that opens, click **Connect Library Universe** and sign
   in as you normally would.
5. Refresh any webpage that was already open.
6. Select one word and wait briefly for its contextual explanation.

Click the extension's toolbar button at any time to reopen settings.

## How it works

- `content.js` detects a single selected word, extracts its containing
  sentence, and renders an isolated floating card.
- `background.js` is the service worker. It brokers messages from the page and
  the settings screen, and it is the only place that talks to the network.
- `api.js` performs the pairing flow and the API calls.
- `config.js` holds the server address and storage keys.
- `options.html` shows which account is connected, links to your reader, and
  lets you disconnect.

What is sent to the server: the selected word, its containing sentence, and the
address and title of the page you are reading. Nothing else from the page.

### Your reader

The page address is what lets Library Universe file a word under what you were
reading. `/reader` groups your words by page, so a text you struggled through
shows up as its own vocabulary list, and each group links back to the original
page so you can carry on reading.

`content.js` strips the fragment and any credentials from the address before
sending it, and the server does the same again on arrival. Pages that are not
`http(s)` — `chrome://`, local files — are never reported at all; those words
are still explained and saved, just without a page.

### Pairing

`chrome.identity.launchWebAuthFlow` opens
`https://libraryuniverse.com/extension/pair` in a window that shares your normal
browser session. You approve there, and the site redirects to
`https://<extension-id>.chromiumapp.org/` with a token in the URL **fragment**,
so the token never appears in a server log or `Referer` header. The token is
stored in `chrome.storage.local`.

The extension sends a random `state` value and refuses any response that does
not carry the same value back.

The consent screen states that the word, its sentence, and the page address and
title are sent, and that the words are saved to your reader, before any token
is issued.

Tokens are scoped to word explanations only, expire after 180 days, and can be
revoked from either side — **Disconnect** in the extension, or the connected
extensions list on the pairing page.

## Developing against a local server

Open the extension's settings, expand **Developer settings**, and set the server
address to `http://localhost:3000`. Saving disconnects the current account,
because a token only ever belongs to the server that issued it.

An unpacked extension gets a different id on every machine. The web app allows
any well-formed id when `CHROME_EXTENSION_IDS` is unset and it is not running in
production; in production only the ids on that list may pair.

## Tests

```sh
node --test "tests/*.test.mjs"
```

## Before publishing

- Remove `http://localhost:3000/*` from `host_permissions` in `manifest.json`.
- Note the extension id from the Chrome Web Store listing and add it to
  `CHROME_EXTENSION_IDS` on the server, so no other extension can pair.
