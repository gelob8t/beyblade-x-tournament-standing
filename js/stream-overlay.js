import { localizedText } from "./language.js";
import { db, doc, isConfigured, onSnapshot } from "./firebase.js";
import { streamOverlayToken } from "./stream-projection.js";

export function mountStreamOverlay(root, token, locale = "en") {
  if (!isConfigured || !streamOverlayToken(token)) return;
  const label = (key, value) => localizedText(key, value, locale);
  document.documentElement.lang = locale;
  document.title = label("streamOverlayTitle");
  root.setAttribute("aria-label", label("streamScoreboard"));
  const fields = root.querySelectorAll("[data-stadium], [data-b-name], [data-x-name], [data-b-score], [data-x-score]");
  const clear = () => {
    root.hidden = true;
    for (const field of fields) field.textContent = "";
  };
  const overlay = doc(db, "streamOverlays", token);
  let retryDelay = 1000;
  function connect() {
    onSnapshot(overlay, { includeMetadataChanges: true }, (snapshot) => {
      if (snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites) {
        clear();
        return;
      }
      retryDelay = 1000;
      const data = snapshot.data();
      if (!data || data.state === "idle") {
        clear();
        return;
      }
      const state = data.state === "final" ? "streamFinalScore" : "venueCalled";
      root.querySelector("[data-stadium]").textContent = label("venueStadium", data.stadium) + " · " + label(state);
      root.querySelector("[data-b-name]").textContent = data.bName;
      root.querySelector("[data-x-name]").textContent = data.xName;
      root.querySelector("[data-b-score]").textContent = data.bScore ?? "—";
      root.querySelector("[data-x-score]").textContent = data.xScore ?? "—";
      root.hidden = false;
    }, (error) => {
      clear();
      if (error.code === "unavailable" || error.code === "deadline-exceeded") {
        setTimeout(connect, retryDelay);
        retryDelay = Math.min(retryDelay * 2, 30_000);
      }
    });
  }
  connect();
}

const overlayLanguage = new URLSearchParams(location.search).get("lang") === "fil" ? "fil" : "en";
mountStreamOverlay(document.querySelector("main"), location.hash.slice(1), overlayLanguage);
