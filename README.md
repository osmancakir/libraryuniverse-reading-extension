# Word in Context

A Chrome Manifest V3 extension that looks a selected word up from the sentence
in which it appears.

The card shows the word's meanings, numbered, in the shape your reader in
Library Universe uses. The first is the meaning the word carries in the sentence
you selected it in; the word's other common meanings follow it.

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

1. Run `npm run build:dev`.
2. Open `chrome://extensions`.
3. Enable **Developer mode**.
4. Click **Load unpacked** and select `dist/dev`.
5. On the settings page that opens, click **Connect Library Universe** and sign
   in as you normally would.
6. Refresh any webpage that was already open.
7. Select one word and wait briefly for its meanings.

Click the extension's toolbar button at any time to reopen settings.

## How it works

- `content.js` detects a single selected word, extracts its containing
  sentence, and renders an isolated floating card.
- `background.js` is the service worker. It brokers messages from the page and
  the settings screen, and it is the only place that talks to the network.
- `api.js` performs the pairing flow and the API calls.
- `config.js` holds the server address and storage keys.
- `options.html` shows which account is connected, links to your reader, sets
  the language your explanations are written in, and lets you disconnect.

What is sent to the server: the selected word, its containing sentence, and the
address and title of the page you are reading. Nothing else from the page.

### Languages

You never tell the extension what language a page is in. The sentence it sends
already says, and the server reads it off — that is why a German noun comes back
with its article without anyone having chosen German.

The one thing you do choose is what your *explanations* are written in, because
that is about you rather than about the article: if your strongest language is
Turkish you want Turkish whether you are reading Zeit or Le Monde. It is one
setting for your account, shared with your Reader page on the website, and you
can set it in three places — while connecting, on this settings page, or at the
foot of any word card.

The list also has "Same language as the text", which gives you a monolingual
card. That covers the one real reason to want a different language on one
article than another, without anything being remembered per page.

Changing the language leaves words you have already collected alone. They keep
the language they were explained in.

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

Run `npm run build:dev`, load `dist/dev` as the unpacked extension, then expand
**Developer settings** and set the server address to
`http://localhost:3000`. Saving disconnects the current account, because a
token only ever belongs to the server that issued it.

The development build adds localhost access, uses `config.dev.js`, and includes
the server selector. Run the build again and reload the unpacked extension
after changing source files.

An unpacked extension gets a different id on every machine. The web app allows
any well-formed id when `CHROME_EXTENSION_IDS` is unset and it is not running in
production; in production only the ids on that list may pair.

## Tests

```sh
npm test
```

## Publishing build

Before every release, increase the numeric Chrome version in both
`manifest.json` and `package.json`. The build refuses to package mismatched
versions. Chrome versions contain one to four dot-separated integers, so use
`0.4.1`, not a prerelease suffix.

Run:

```sh
npm run build:release
```

This creates `dist/word-in-context-<version>.zip`. The release build uses only
`https://libraryuniverse.com`, removes the developer settings, and fails if it
finds a localhost host permission or development-only code in the package.
Upload that ZIP rather than the repository directory.

Before publishing, update `CHROME_EXTENSION_LATEST_VERSION` in the webapp and
deploy the backward-compatible server changes. Then upload the ZIP to the
existing Chrome Web Store item rather than creating a new listing. Existing
installations follow that item id and Chrome updates them automatically. Keep
`CHROME_EXTENSION_MINIMUM_SUPPORTED_VERSION` on an older compatible release
until the Web Store analytics show that the rollout has reached users.
Version `0.4.0` is the first release that reports its version. After its rollout,
the webapp's `CHROME_EXTENSION_ALLOW_LEGACY_CLIENTS` switch can be turned off so
older builds with no version header receive the normal update instruction.

Every authenticated API call sends the installed manifest version in
`X-Extension-Version`. The settings page shows when the server advertises a
newer release and lets the user ask Chrome to check. If a release is older than
the server's minimum, the extension surfaces the server's update instruction
and asks Chrome for an update; it never polls for updates on a timer.

After creating the Chrome Web Store listing, add its extension id to
`CHROME_EXTENSION_IDS` on the server so no other extension can pair.
