const OPENAI_ENDPOINT = "https://api.openai.com/v1/responses";
const MODEL = "gpt-5.4-nano";

chrome.runtime.onInstalled.addListener(({ reason }) => {
  if (reason === "install") {
    chrome.runtime.openOptionsPage();
  }
});

chrome.action.onClicked.addListener(() => {
  chrome.runtime.openOptionsPage();
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type !== "EXPLAIN_WORD") {
    return false;
  }

  explainWord(message.payload)
    .then((explanation) => sendResponse({ ok: true, explanation }))
    .catch((error) => sendResponse({ ok: false, error: error.message }));

  return true;
});

async function explainWord(payload) {
  const word = typeof payload?.word === "string" ? payload.word.trim() : "";
  const sentence =
    typeof payload?.sentence === "string" ? payload.sentence.trim() : "";

  if (!word || !sentence) {
    throw new Error("Select one word in a sentence first.");
  }

  const { openaiApiKey } = await chrome.storage.local.get("openaiApiKey");

  if (!openaiApiKey) {
    throw new Error("Add your OpenAI API key in the extension settings.");
  }

  const response = await fetch(OPENAI_ENDPOINT, {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${openaiApiKey}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      model: MODEL,
      reasoning: {
        effort: "none"
      },
      store: false,
      instructions:
        "Explain the selected word exactly as it is used in the provided sentence. " +
        "Use plain language. Give the contextual meaning first, then one brief note " +
        "about why that meaning fits. Write no more than two short sentences. " +
        "Do not use markdown, headings, or quotation marks around the answer.",
      input: `Selected word: ${word}\nSentence: ${sentence}`,
      max_output_tokens: 120
    })
  });

  const data = await response.json().catch(() => null);

  if (!response.ok) {
    const apiMessage = data?.error?.message;
    throw new Error(apiMessage || `OpenAI request failed (${response.status}).`);
  }

  const explanation = extractOutputText(data);

  if (!explanation) {
    throw new Error("OpenAI returned an empty explanation. Please try again.");
  }

  return explanation;
}

function extractOutputText(response) {
  return (response?.output || [])
    .filter((item) => item.type === "message")
    .flatMap((item) => item.content || [])
    .filter((part) => part.type === "output_text")
    .map((part) => part.text)
    .join("")
    .trim();
}
