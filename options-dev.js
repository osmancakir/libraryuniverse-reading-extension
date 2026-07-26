import {
  DEFAULT_API_ORIGIN,
  getApiOrigin,
  setApiOrigin
} from "./config.js";
import { refreshConnection, send, setStatus } from "./options.js";

const originForm = document.querySelector("#origin-form");
const originInput = document.querySelector("#api-origin");

void restoreOrigin();

originForm.addEventListener("submit", async (event) => {
  event.preventDefault();

  try {
    // A token only belongs to the server that issued it.
    await send({ type: "DISCONNECT_ACCOUNT" });
    const origin = await setApiOrigin(originInput.value);
    originInput.value = origin === DEFAULT_API_ORIGIN ? "" : origin;
    setStatus(`Now using ${origin}. Connect your account again.`);
    await refreshConnection();
  } catch {
    setStatus("Enter a full address, for example http://localhost:3000.", true);
  }
});

async function restoreOrigin() {
  const origin = await getApiOrigin();
  originInput.value = origin === DEFAULT_API_ORIGIN ? "" : origin;
}
