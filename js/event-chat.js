import { currentLanguage, localizedText } from "./language.js";
import {
  auth, db, collection, deleteDoc, doc, limit, onSnapshot, orderBy, query, runTransaction, serverTimestamp, setDoc,
} from "./firebase.js";

export function openEventChat(modal, code, name, host = false) {
  const uid = auth.currentUser?.uid;
  if (!uid) return;
  const parent = doc(db, "tournamentInvites", code);
  const settings = doc(parent, "chatSettings", "main");
  const messages = collection(parent, "chatMessages");
  const body = document.createElement("div");
  body.className = "entry-form";
  body.lang = currentLanguage();
  const dateLocale = body.lang === "fil" ? "fil-PH" : undefined;
  const shortTime = new Intl.DateTimeFormat(dateLocale, { dateStyle: "short", timeStyle: "short" });
  const fullTime = new Intl.DateTimeFormat(dateLocale, { dateStyle: "long", timeStyle: "long" });
  body.innerHTML = `
    ${host ? `<form class="entry-form" data-settings>
      <label class="field"><span>${localizedText("chatMode")}</span><select name="mode" disabled>
        <option value="off">${localizedText("chatModeOff")}</option>
        <option value="announcements">${localizedText("chatAnnouncements")}</option>
        <option value="conversation">${localizedText("chatConversation")}</option>
      </select></label>
      <div class="form-actions"><button class="btn btn-ghost" disabled>${localizedText("chatSaveMode")}</button></div>
    </form>` : ""}
    <p class="muted" data-chat-status role="status">${localizedText("chatConnecting")}</p>
    <div class="form-actions" data-reconnect hidden><button type="button" class="btn btn-ghost">${localizedText("chatRetryConnection")}</button></div>
    <p class="muted" data-action-status role="status"></p>
    <div class="event-chat-history card-list" role="log" aria-label="${localizedText("chatRecentMessages")}"></div>
    <div class="form-actions"><button type="button" class="btn btn-ghost" data-chat-latest hidden>${localizedText("chatJumpLatest")}</button></div>
    <form class="entry-form" data-composer hidden>
      <label class="field"><span>${localizedText("chatMessage")}</span><textarea name="message" rows="2" maxlength="500" aria-describedby="event-chat-character-count" required></textarea></label>
      <p class="muted small" id="event-chat-character-count"></p>
      <div class="form-actions"><button class="btn btn-primary" aria-keyshortcuts="Control+Enter Meta+Enter" title="${localizedText("chatSendShortcut")}" disabled>${localizedText("chatSend")}</button></div>
    </form>`;
  const controls = body.querySelector("[data-settings]");
  const status = body.querySelector("[data-chat-status]");
  const reconnect = body.querySelector("[data-reconnect]");
  const retry = reconnect.querySelector("button");
  status.tabIndex = -1;
  const action = body.querySelector("[data-action-status]");
  action.tabIndex = -1;
  const history = body.querySelector("[role=log]");
  const latestButton = body.querySelector("[data-chat-latest]");
  const nearBottom = () => history.scrollHeight - history.clientHeight - history.scrollTop <= 24;
  const updateLatestButton = () => { latestButton.hidden = nearBottom(); };
  history.addEventListener("scroll", updateLatestButton);
  latestButton.onclick = () => {
    history.scrollTop = history.scrollHeight;
    history.focus();
    updateLatestButton();
  };
  history.tabIndex = 0;
  const composer = body.querySelector("[data-composer]");
  const field = composer.elements.message;
  const send = composer.querySelector("button");
  const characterCount = composer.querySelector("#event-chat-character-count");
  function updateDraft() {
    send.disabled = field.readOnly || !field.value.trim();
    characterCount.textContent = localizedText("chatCharactersRemaining", field.maxLength - field.value.length);
  }
  field.addEventListener("input", updateDraft);
  field.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || event.isComposing || !(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
    event.preventDefault();
    if (!send.disabled && !composer.hidden) composer.requestSubmit(send);
  });
  updateDraft();
  let mode;
  let stopMessages;
  let active = true;

  function drawMessages(snapshot) {
    if (!active || auth.currentUser?.uid !== uid) return;
    if (snapshot.metadata.fromCache) {
      history.replaceChildren();
      updateLatestButton();
      status.textContent = localizedText("chatWaiting");
      return;
    }
    const latest = snapshot.docs.filter((row) => !row.metadata.hasPendingWrites);
    status.textContent = latest.length ? localizedText("chatShowingRecent") : localizedText("chatNoMessages");
    const scrollTop = history.scrollTop;
    const followLatest = nearBottom();
    const historyTop = history.getBoundingClientRect().top;
    const anchor = followLatest ? null : [...history.children].find((card) => card.getBoundingClientRect().bottom > historyTop);
    const anchorOffset = anchor ? anchor.getBoundingClientRect().top - historyTop : 0;
    history.replaceChildren(...latest.reverse().map((row) => {
      const message = row.data();
      const card = document.createElement("article");
      card.className = "panel event-chat-message";
      card.dataset.messageId = row.id;
      const author = document.createElement("strong");
      author.textContent = message.host ? localizedText("chatOrganizer") : message.author;
      card.append(author);
      const date = message.createdAt?.toDate?.();
      if (date instanceof Date && Number.isFinite(date.getTime())) {
        const time = document.createElement("time");
        time.className = "muted";
        time.dateTime = date.toISOString();
        time.textContent = shortTime.format(date);
        time.title = fullTime.format(date);
        card.append(time);
      }
      const text = document.createElement("p");
      text.textContent = message.text;
      card.append(text);
      if (host) {
        const remove = document.createElement("button");
        remove.type = "button";
        remove.className = "btn btn-ghost btn-sm";
        remove.textContent = localizedText("chatRemove");
        remove.onclick = async () => {
          if (!window.confirm(localizedText("chatRemoveConfirm"))) return;
          action.textContent = localizedText("chatRemoving", undefined, body.lang);
          if (document.activeElement === remove) action.focus();
          remove.disabled = true;
          try {
            await deleteDoc(row.ref);
            if (active && auth.currentUser?.uid === uid) action.textContent = localizedText("chatRemoved", undefined, body.lang);
          } catch {
            if (active && auth.currentUser?.uid === uid) action.textContent = localizedText("chatRemoveFailed", undefined, body.lang);
          } finally {
            remove.disabled = false;
          }
        };
        card.append(remove);
      }
      return card;
    }));
    if (followLatest) {
      history.scrollTop = history.scrollHeight;
    } else {
      const restored = anchor && [...history.children].find((card) => card.dataset.messageId === anchor.dataset.messageId);
      history.scrollTop = restored ? history.scrollTop + restored.getBoundingClientRect().top - historyTop - anchorOffset : scrollTop;
    }
    updateLatestButton();
  }

  function unavailable(text) {
    stopMessages?.();
    stopMessages = undefined;
    mode = undefined;
    history.replaceChildren();
    updateLatestButton();
    composer.hidden = true;
    status.textContent = text;
    if (controls) for (const field of controls.elements) field.disabled = true;
  }

  if (controls) controls.onsubmit = async (e) => {
    e.preventDefault();
    const button = controls.querySelector("button");
    if (!navigator.onLine) { action.textContent = localizedText("chatConnectForSettings"); return; }
    button.disabled = true;
    try {
      await setDoc(settings, { mode: controls.elements.mode.value });
      action.textContent = localizedText("chatModeSaved");
    } catch { action.textContent = localizedText("chatModeFailed"); }
    finally { button.disabled = mode === undefined; }
  };

  composer.onsubmit = async (e) => {
    e.preventDefault();
    const text = field.value.trim();
    if (field.readOnly || composer.hidden || !text) return;
    if (!navigator.onLine) { action.textContent = localizedText("chatConnectToSend"); return; }
    send.disabled = field.readOnly = true;
    action.textContent = localizedText("chatSending", undefined, body.lang);
    try {
      await runTransaction(db, async (transaction) => {
        const current = (await transaction.get(settings)).data()?.mode;
        if (current !== "conversation" && !(current === "announcements" && host)) {
          throw new Error(localizedText("chatPostingUnavailable"));
        }
        const author = host ? "Host" : (await transaction.get(doc(parent, "players", uid))).data()?.name;
        if (!author || auth.currentUser?.uid !== uid) throw new Error(localizedText("chatAccessChanged"));
        const message = doc(messages);
        transaction.set(message, { author, host, text, createdAt: serverTimestamp() });
        transaction.set(doc(parent, "chatPostLimits", uid), { messageId: message.id, at: serverTimestamp() });
      });
      if (!active || auth.currentUser?.uid !== uid) return;
      field.value = "";
      action.textContent = localizedText("chatSent", undefined, body.lang);
    } catch (error) {
      if (!active || auth.currentUser?.uid !== uid) return;
      action.textContent = error.code === "permission-denied" ? localizedText("chatSendDenied")
        : error.message || localizedText("chatSendFailed");
    } finally {
      field.readOnly = false;
      updateDraft();
    }
  };

  let stopSettings;
  modal.open(localizedText("eventChatTitle", name), body, () => {
    active = false;
    stopSettings?.();
    stopMessages?.();
  });
  function connectionFailed() {
    if (!active || auth.currentUser?.uid !== uid) return;
    unavailable(localizedText("chatUnavailable"));
    reconnect.hidden = false;
    if (document.activeElement === status) retry.focus();
  }

  function connect() {
    if (!active || auth.currentUser?.uid !== uid) return;
    stopSettings?.();
    unavailable(localizedText("chatConnecting"));
    if (document.activeElement === retry) status.focus();
    reconnect.hidden = true;
    stopSettings = onSnapshot(settings, { includeMetadataChanges: true }, (snapshot) => {
      if (!active || auth.currentUser?.uid !== uid) return;
      if (snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites) {
        unavailable(localizedText("chatWaiting"));
        return;
      }
      reconnect.hidden = true;
      const next = snapshot.data()?.mode ?? "off";
      if (next === mode) return;
      stopMessages?.();
      stopMessages = undefined;
      history.replaceChildren();
      updateLatestButton();
      mode = next;
      if (controls) {
        controls.elements.mode.value = mode;
        for (const field of controls.elements) field.disabled = false;
      }
      composer.hidden = mode !== "conversation" && !(mode === "announcements" && host);
      status.textContent = mode === "off" ? localizedText("chatIsOff") : localizedText("chatLoading");
      if (mode !== "off") {
        stopMessages = onSnapshot(query(messages, orderBy("createdAt", "desc"), limit(40)),
          { includeMetadataChanges: true }, drawMessages, connectionFailed);
      }
    }, connectionFailed);
  }
  retry.onclick = connect;
  connect();
}
