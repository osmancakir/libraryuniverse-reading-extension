# Word in Context

A small Chrome Manifest V3 extension that explains a selected word according to
the sentence in which it appears.

## Install locally

1. Open `chrome://extensions`.
2. Enable **Developer mode**.
3. Click **Load unpacked** and select this folder.
4. Add an OpenAI API key on the settings page that opens.
5. Refresh any webpage that was already open.
6. Select one word and wait briefly for its contextual explanation.

Click the extension's toolbar button at any time to reopen settings.

## How it works

- `content.js` detects a single selected word, extracts its containing sentence,
  and renders an isolated floating card.
- `background.js` calls the OpenAI Responses API using `gpt-5.4-nano` with
  reasoning disabled, a small output limit, and response storage disabled.
- `options.html` stores the API key in `chrome.storage.local`.

Only the selected word and its containing sentence are sent to OpenAI.

## Before publishing

The direct API-key approach is suitable for personal/local use, where each user
enters their own key. Do not package a shared API key inside a public extension:
extension source and storage can be inspected.

For a Chrome Web Store release, send extension requests to a backend you control.
The backend should authenticate users, enforce rate limits and quotas, keep the
OpenAI API key in a server-side secret, and proxy the response.
