# Word in Context

A Manifest V3 extension for Chrome and Safari that explains a selected word
according to the sentence in which it appears. The Safari package is intended
for iPhone, iPad, and Mac.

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
7. Select one word and wait briefly for its contextual explanation.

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

Chrome uses `chrome.identity.launchWebAuthFlow` to open
`https://libraryuniverse.com/extension/pair` in a window that shares your normal
browser session. You approve there, and the site redirects to
`https://<extension-id>.chromiumapp.org/` with a token in the URL **fragment**.

Safari does not implement the WebExtensions `identity` API. Its build instead
opens the same consent page in a normal Safari tab and returns through the
pinned HTTPS relay at
`https://libraryuniverse.com/extension/pair/safari`. Only the Safari package
injects the relay script, and the background worker checks the callback origin,
path, 15-minute lifetime, and one-time `state` before accepting the token.

In both flows the fragment keeps the token out of server logs and `Referer`
headers. The token is stored in `chrome.storage.local`.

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

## Publishing builds

### Chrome

Run:

```sh
npm run build:release
```

This creates `dist/word-in-context-<version>.zip`. The release build uses only
`https://libraryuniverse.com`, removes the developer settings, and fails if it
finds a localhost host permission or development-only code in the package.
Upload that ZIP rather than the repository directory.

After creating the Chrome Web Store listing, add its extension id to
`CHROME_EXTENSION_IDS` on the server so no other extension can pair.

### Safari, iPhone, and iPad

Create the production Safari Web Extension resources:

```sh
npm run build:safari
```

This creates:

- `dist/safari`, which can be passed to Apple's Safari Web Extension packager.
- `dist/word-in-context-safari-<version>.zip`, which can be uploaded to the
  web-based Safari Web Extension packager in App Store Connect.

The generated multiplatform Xcode project is committed at
`safari/Word in Context/Word in Context.xcodeproj`. Run `npm run build:safari`
before opening it so its referenced extension resources are current.

To regenerate that project, install the full Xcode application, select it as
the active developer directory, and run:

```sh
sudo xcode-select -s /Applications/Xcode.app/Contents/Developer
xcrun safari-web-extension-packager dist/safari \
  --project-location safari \
  --app-name "Word in Context" \
  --bundle-identifier com.libraryuniverse.wordincontext \
  --swift
```

The tool was called `safari-web-extension-converter` in older Xcode releases.
The generated project contains the iOS/iPadOS app that installs the extension;
the JavaScript package cannot be installed directly on an iPhone or iPad.

In Xcode:

1. Select your Apple Developer team for both the containing app and extension
   targets.
2. Add the required iOS app icons to the containing app's `Assets.xcassets`.
3. Run the iOS scheme on a simulator first, then a signed iPhone or iPad.
4. Enable **Word in Context** under **Settings → Apps → Safari → Extensions**
   and grant it website access.
5. Archive the containing app and upload it to App Store Connect. Test through
   TestFlight before submitting it for App Review.

App Store distribution and testing on a physical iPhone or iPad require Apple
Developer Program membership. A simulator build does not.

#### Required Library Universe server support

The server must accept this one additional, exact pairing redirect:

```text
https://libraryuniverse.com/extension/pair/safari
```

It must identify that redirect as the trusted Safari app
(`com.libraryuniverse.wordincontext`), continue returning `token`, `state`, or
`error` in the URL fragment, and serve any HTML document at the callback path.
Do not allow arbitrary same-origin redirect paths.

The current server in the sibling `libraryuniverse_webapp` repository accepts
only `*.chromiumapp.org` redirects, so this server change must be deployed
before Safari account connection can work.

For Safari development resources, including localhost access and developer
settings, run:

```sh
npm run build:safari:dev
```

This refreshes the `dist/safari` resources referenced by the Xcode project.
Stop and run the app again in Xcode, then set the extension's developer server
address to `http://localhost:3000`. Run `npm run build:safari` again before
creating a release or archive.
