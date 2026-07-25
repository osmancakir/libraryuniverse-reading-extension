const form = document.querySelector("#settings-form");
const apiKeyInput = document.querySelector("#api-key");
const toggleKeyButton = document.querySelector("#toggle-key");
const status = document.querySelector("#status");

restoreSettings();

form.addEventListener("submit", async (event) => {
  event.preventDefault();

  const openaiApiKey = apiKeyInput.value.trim();

  if (!openaiApiKey) {
    setStatus("Enter an API key first.", true);
    return;
  }

  await chrome.storage.local.set({ openaiApiKey });
  setStatus("Saved. You can now select a word on any webpage.");
});

toggleKeyButton.addEventListener("click", () => {
  const shouldShow = apiKeyInput.type === "password";
  apiKeyInput.type = shouldShow ? "text" : "password";
  toggleKeyButton.textContent = shouldShow ? "Hide" : "Show";
  toggleKeyButton.setAttribute("aria-pressed", String(shouldShow));
  toggleKeyButton.setAttribute(
    "aria-label",
    shouldShow ? "Hide API key" : "Show API key"
  );
});

async function restoreSettings() {
  const { openaiApiKey } = await chrome.storage.local.get("openaiApiKey");

  if (openaiApiKey) {
    apiKeyInput.value = openaiApiKey;
    setStatus("An API key is already saved.");
  }
}

function setStatus(message, isError = false) {
  status.textContent = message;
  status.classList.toggle("error", isError);
}
