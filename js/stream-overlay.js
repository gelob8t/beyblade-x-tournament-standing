import { db, doc, isConfigured, onSnapshot } from "./firebase.js";
import { streamOverlayToken } from "./stream-projection.js";

export function mountStreamOverlay(root, token) {
  if (!isConfigured || !streamOverlayToken(token)) return;
  const clear = () => { root.hidden = true; };
  onSnapshot(doc(db, "streamOverlays", token), { includeMetadataChanges: true }, (snapshot) => {
    const data = snapshot.data();
    if (snapshot.metadata.fromCache || !data || data.state === "idle") {
      clear();
      return;
    }
    root.querySelector("[data-stadium]").textContent = `Stadium ${data.stadium} · ${data.state === "final" ? "Final score" : "Called to play"}`;
    root.querySelector("[data-b-name]").textContent = data.bName;
    root.querySelector("[data-x-name]").textContent = data.xName;
    root.querySelector("[data-b-score]").textContent = data.bScore ?? "—";
    root.querySelector("[data-x-score]").textContent = data.xScore ?? "—";
    root.hidden = false;
  }, clear);
}

mountStreamOverlay(document.querySelector("main"), location.hash.slice(1));
