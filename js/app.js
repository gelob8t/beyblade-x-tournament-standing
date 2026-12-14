import { currentLanguage, initLanguage, localizeLabels, localizedText, setLocalizedText } from "./language.js";
import {
  isConfigured,
  auth,
  db,
  onAuthStateChanged,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signOut,
  updateProfile,
  sendPasswordResetEmail,
  waitForPendingWrites,
  collection, limit, onSnapshot, orderBy, query,
} from "./firebase.js";
import * as store from "./store.js";
import * as teams from "./teams.js";
import * as friends from "./friends.js";
import * as meta from "./meta.js";
import * as catalog from "./catalog.js";
import * as challonge from "./challonge.js";
import { normalizeEventSearch } from "./event-search.js";
import * as sharecard from "./sharecard.js";
import * as decks from "./decks.js";
import { openPlayerCheckInPass } from "./check-in.js";
import { openPublicEvents } from "./public-events.js";
import { openHostedPlayerRecords } from "./hosted-player-records.js";
import { openEventChat } from "./event-chat.js";
import { openOwnPayment } from "./entry-fees.js";
import { bindMatchAlertControls, watchBackgroundMatchAlerts } from "./match-alerts.js";
import { mountVenueDisplay, venueEventId } from "./venue-display.js";
import { watchMyTournamentEntries, watchTournamentRegistration } from "./tournament-registration.js";
import { renderHostedTournaments, leaveHostedTournaments, mountHostedTournamentList, mountJoinedTournamentList, openPlayerLineup, openJoinTournament, openMyWaitlists } from "./hosted-tournaments.js";
import {
  FINISHES, finishLabel, finishPts,
  matchScore, matchResult, ordinal, groupRecord, streaks, achievements,
  comboKey, beyRecord,
} from "./stats.js";

// ---------------------------------------------------------------------------
// Tiny helpers
// ---------------------------------------------------------------------------
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]));
}

function fmtDate(s, locale) {
  if (!s) return "—";
  const d = new Date(s + (s.length === 10 ? "T00:00:00" : ""));
  if (isNaN(d)) return esc(s);
  return d.toLocaleDateString(locale, { year: "numeric", month: "short", day: "numeric" });
}

function toast(msg, kind = "ok") {
  const t = $("#toast");
  t.textContent = msg;
  t.className = `toast toast--${kind}`;
  t.hidden = false;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => (t.hidden = true), 2800);
}

/** Toast with an Undo action; stays up ~6s. */
function undoToast(msg, onUndo) {
  const t = $("#toast");
  clearTimeout(toast._t);
  t.className = "toast toast--warn toast--action";
  t.innerHTML = `<span>${esc(msg)}</span><button type="button" class="toast-undo">Undo</button>`;
  t.hidden = false;
  const close = () => { t.hidden = true; t.innerHTML = ""; t.className = "toast"; };
  t.querySelector(".toast-undo").addEventListener("click", () => { close(); onUndo(); });
  toast._t = setTimeout(close, 6000);
}


// ---------------------------------------------------------------------------
// Modal
// ---------------------------------------------------------------------------
const modal = {
  cleanup: null,
  open(title, bodyNode, cleanup = null) {
    modal.cleanup?.();
    modal.cleanup = cleanup;
    const heading = $("#modal-title");
    heading.textContent = title;
    heading.lang = bodyNode.lang || "en";
    const body = $("#modal-body");
    body.innerHTML = "";
    body.append(bodyNode);
    $("#modal").hidden = false;
    document.body.style.overflow = "hidden";
  },
  close() {
    modal.cleanup?.();
    modal.cleanup = null;
    $("#modal").hidden = true;
    document.body.style.overflow = "";
  },
};
$$("#modal [data-close]").forEach((b) => b.addEventListener("click", modal.close));
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !$("#modal").hidden) modal.close();
});

// Build a <form> from a field spec. Returns { form, values() }.
function buildForm(fields, initial = {}) {
  const form = document.createElement("form");
  form.className = "entry-form";
  for (const f of fields) {
    if (f.type === "custom") { form.append(f.render(initial)); continue; }
    if (f.type === "checkbox") {
      const wrap = document.createElement("label");
      wrap.className = "field field--check";
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.name = f.name;
      if (initial[f.name] ?? f.default) cb.checked = true;
      const span = document.createElement("span");
      span.textContent = f.label;
      wrap.append(cb, span);
      form.append(wrap);
      continue;
    }
    const wrap = document.createElement("label");
    wrap.className = "field";
    const val = initial[f.name] ?? f.default ?? "";
    let input;
    if (f.type === "select") {
      input = document.createElement("select");
      for (const o of f.options) {
        const opt = document.createElement("option");
        opt.value = o.value; opt.textContent = o.label;
        if (String(o.value) === String(val)) opt.selected = true;
        input.append(opt);
      }
    } else if (f.type === "textarea") {
      input = document.createElement("textarea");
      input.rows = 3; input.value = val;
    } else {
      input = document.createElement("input");
      input.type = f.type || "text";
      input.value = val;
    }
    input.name = f.name;
    if (f.required) input.required = true;
    if (f.placeholder) input.placeholder = f.placeholder;
    if (f.min != null) input.min = f.min;
    if (f.step != null) input.step = f.step;
    wrap.innerHTML = `<span>${esc(f.label)}</span>`;
    wrap.append(input);
    form.append(wrap);
  }
  const actions = document.createElement("div");
  actions.className = "form-actions";
  actions.innerHTML = `
    <button type="button" class="btn btn-ghost" data-cancel>Cancel</button>
    <button type="submit" class="btn btn-primary">Save</button>`;
  form.append(actions);
  actions.querySelector("[data-cancel]").addEventListener("click", modal.close);

  return {
    form,
    values() {
      const fd = new FormData(form);
      return Object.fromEntries(fd.entries());
    },
  };
}

// Run an async action from a button click, showing a spinner on that button
// until it finishes. Restores the button if it's still on screen.
async function runBtn(btn, label, fn) {
  const restore = btn.innerHTML;
  btn.disabled = true;
  btn.classList.add("is-loading");
  btn.innerHTML = `<span class="btn-spinner" aria-hidden="true"></span><span>${esc(label)}</span>`;
  try {
    await fn();
  } catch (err) {
    console.error(err);
    toast(err.message || "Something went wrong.", "err");
  } finally {
    if (btn.isConnected) {
      btn.disabled = false;
      btn.classList.remove("is-loading");
      btn.innerHTML = restore;
    }
  }
}

// Wire a form's submit to an async handler, showing a spinner on the primary
// button while it runs and re-enabling it if the handler throws / leaves the
// form on screen.
function bindSubmit(form, handler, pendingLabel = "Saving…") {
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn =
      form.querySelector('.form-actions .btn-primary') ||
      form.querySelector('button[type="submit"]');
    let restore = "";
    if (btn) {
      restore = btn.innerHTML;
      btn.disabled = true;
      btn.classList.add("is-loading");
      btn.innerHTML = `<span class="btn-spinner" aria-hidden="true"></span><span>${esc(pendingLabel)}</span>`;
    }
    try {
      await handler();
    } catch (err) {
      console.error(err);
      toast(err.message || "Something went wrong.", "err");
    } finally {
      if (btn && btn.isConnected) {
        btn.disabled = false;
        btn.classList.remove("is-loading");
        btn.innerHTML = restore;
      }
    }
  });
}

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------
const state = {
  view: "dashboard",
  tournaments: [],
  matches: [],
  beys: [],
  decks: [],
  profile: {},
  team: null,
  teamMembers: [],
  teamBattles: [],
  teamEvents: [],
  teamTab: "roster",
  friends: [],
  friendReqIn: [],
  friendReqOut: [],
  friendCards: {},
  feed: [],
  openFriend: null,
  friendProfile: null,
  achv: [],
  metaParts: { Blade: [], Ratchet: [], Bit: [] },
  catalog: null,
  meta: null,
  metaTab: "combos",
  metaSort: "community",
  myVotes: {},
  loaded: false,
};

async function loadMetaParts() {
  const empty = { Blade: [], Ratchet: [], Bit: [] };
  try {
    const c = await catalog.loadCatalog();
    return Object.fromEntries(catalog.PART_TYPES.map((t) => [t, c.parts.filter((p) => p.type === t).map((p) => p.name)]));
  } catch { /* fall through to the tier list */ }
  try {
    const m = await meta.loadCurated();
    return {
      Blade: (m.blades || []).map((b) => b.name).filter(Boolean),
      Ratchet: (m.ratchets || []).map((r) => r.name).filter(Boolean),
      Bit: (m.bits || []).map((b) => b.name).filter(Boolean),
    };
  } catch {
    return state.metaParts || empty;
  }
}

async function refresh() {
  const [tournaments, matches, beys, decks, profile, metaParts, cat] = await Promise.all([
    store.list("tournaments"),
    store.list("matches"),
    store.list("beys"),
    store.list("decks"),
    store.getOne("profile", "main"),
    loadMetaParts(),
    catalog.loadCatalog().catch(() => null),
  ]);
  Object.assign(state, { tournaments, matches, beys, decks, profile: profile || {}, metaParts, loaded: true });
  if (cat) state.catalog = cat;
  await Promise.all([refreshTeam(), refreshFriends()]);
  computeAchievements();
  publishPresence();
}

const ACHV_SEEN_KEY = "bbx_achv_seen";

function computeAchievements() {
  state.achv = achievements({
    matches: state.matches,
    tournaments: state.tournaments,
    beys: state.beys,
    decks: state.decks,
    friendsCount: state.friends.length,
    hasTeam: !!state.team,
  });
  const doneIds = state.achv.filter((a) => a.done).map((a) => a.id);
  let seen;
  try { seen = JSON.parse(localStorage.getItem(ACHV_SEEN_KEY) || "null"); } catch { seen = null; }
  if (!Array.isArray(seen)) {
    // first run — remember what's already earned, don't celebrate retroactively
    try { localStorage.setItem(ACHV_SEEN_KEY, JSON.stringify(doneIds)); } catch { /* ignore */ }
    return;
  }
  const fresh = state.achv.filter((a) => a.done && !seen.includes(a.id));
  if (fresh.length) {
    const first = fresh[0];
    toast(`${first.icon} Achievement unlocked: ${first.name}${fresh.length > 1 ? ` (+${fresh.length - 1} more)` : ""}`);
    try { localStorage.setItem(ACHV_SEEN_KEY, JSON.stringify(doneIds)); } catch { /* ignore */ }
  }
}

async function refreshFriends() {
  try {
    const code = await friends.ensureFriendCode(state.profile.friendCode);
    if (code !== state.profile.friendCode) {
      await store.setOne("profile", "main", { friendCode: code });
      state.profile.friendCode = code;
    }
    const [fr, ri, ro] = await Promise.all([
      friends.listFriends(),
      friends.listIncoming(),
      friends.listOutgoing(),
    ]);
    const me = auth.currentUser.uid;
    const others = fr.map((f) => (f.uids || []).find((u) => u !== me)).filter(Boolean);
    const cards = await Promise.all(others.map((u) => friends.getCard(u).catch(() => null)));
    const cardMap = {};
    others.forEach((u, i) => { if (cards[i]) cardMap[u] = cards[i]; });
    Object.assign(state, { friends: fr, friendReqIn: ri, friendReqOut: ro, friendCards: cardMap });

    // build the activity feed from friends who set their feed to public
    const publicUids = others.filter((u) => cardMap[u]?.feedVisibility === "public");
    const lists = await Promise.all(
      publicUids.map((u) => friends.listActivity(u, 8).catch(() => []))
    );
    const feed = [];
    publicUids.forEach((u, i) => {
      const c = cardMap[u] || {};
      for (const it of lists[i]) {
        feed.push({ ...it, actorName: c.bladerName || "Blader", actorPhoto: c.photo || "" });
      }
    });
    feed.sort((a, b) => tsMillis(b.createdAt) - tsMillis(a.createdAt));
    state.feed = feed.slice(0, 25);
  } catch (err) {
    console.error("friends load failed", err);
  }
}

function tsMillis(ts) {
  if (!ts) return Date.now();
  if (typeof ts.toMillis === "function") return ts.toMillis();
  if (typeof ts.seconds === "number") return ts.seconds * 1000;
  return 0;
}

function relTime(ts) {
  const ms = tsMillis(ts);
  const diff = Date.now() - ms;
  if (diff < 60000) return "just now";
  const mins = Math.floor(diff / 60000);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 7) return `${days}d ago`;
  const wks = Math.floor(days / 7);
  if (wks < 5) return `${wks}w ago`;
  return new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

async function refreshTeam() {
  const user = auth.currentUser;
  if (!user) return;
  try {
    const availableTeams = await teams.listMyTeams();
    if (auth.currentUser?.uid !== user.uid) return;
    const team = availableTeams.find(({ id }) => id === state.profile.teamId) ?? availableTeams[0];
    if (!team) {
      Object.assign(state, { availableTeams, team: null, teamMembers: [], teamBattles: [], teamEvents: [] });
      return;
    }
    const [members, battles, events] = await Promise.all([
      teams.listMembers(team.id),
      teams.listBattles(team.id),
      teams.listEvents(team.id),
    ]);
    if (auth.currentUser?.uid !== user.uid) return;
    Object.assign(state, { availableTeams, team, teamMembers: members, teamBattles: battles, teamEvents: events });
  } catch (err) {
    console.error("team load failed", err);
    if (auth.currentUser?.uid === user.uid) {
      Object.assign(state, { availableTeams: [], team: null, teamMembers: [], teamBattles: [], teamEvents: [] });
    }
  }
}

/** Aggregate record for the signed-in user, from their own data. */
function myStats() {
  const played = state.matches.filter((m) => matchResult(m) !== "—");
  let gW = 0, gL = 0;
  for (const m of state.matches) for (const g of m.games || []) {
    if (g.winner === "me") gW++; else gL++;
  }
  const placements = state.tournaments
    .map((t) => Number(t.placement)).filter((n) => Number.isFinite(n) && n > 0);
  return {
    matchW: played.filter((m) => matchResult(m) === "W").length,
    matchL: played.filter((m) => matchResult(m) === "L").length,
    gameW: gW, gameL: gL,
    tournaments: state.tournaments.length,
    bestPlacement: placements.length ? Math.min(...placements) : null,
  };
}

/** Push the current user's record to their public player card and, if on a
 *  team, to their team roster row. Best-effort — never throws. */
async function publishPresence() {
  const stats = myStats();
  const photo = state.profile.photo || "";
  try {
    await friends.publishCard({
      bladerName: displayName(),
      photo,
      region: state.profile.region || "",
      teamName: state.team ? state.team.name : "",
      mainBey: state.profile.mainBey || "",
      bio: state.profile.bio || "",
      feedVisibility: state.profile.feedVisibility === "public" ? "public" : "private",
      achvDone: (state.achv || []).filter((a) => a.done).length,
      stats,
    });
  } catch (err) {
    console.error("card publish failed", err);
  }
  if (state.team) {
    try {
      await teams.publishStats(state.team.id, displayName(), stats, photo);
    } catch (err) {
      console.error("stat publish failed", err);
    }
  }
}
// legacy name kept for existing call sites
const publishMyStats = publishPresence;

function initials(name) {
  const parts = String(name || "").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "–";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function displayName() {
  return state.profile.bladerName || (auth.currentUser && (auth.currentUser.displayName || auth.currentUser.email)) || "Blader";
}

/** Paint an .avatar element with a photo (if given) or the name's initials. */
function paintAvatar(el, name, photo) {
  if (!el) return;
  if (photo) {
    el.textContent = "";
    el.classList.add("avatar--img");
    el.style.backgroundImage = `url("${photo}")`;
  } else {
    el.classList.remove("avatar--img");
    el.style.backgroundImage = "";
    el.textContent = initials(name);
  }
}

/** Inline avatar markup for use inside innerHTML strings. */
function avatarHtml(name, photo, cls = "") {
  return photo
    ? `<span class="avatar avatar--img ${cls}" style="background-image:url('${esc(photo)}')"></span>`
    : `<span class="avatar ${cls}">${esc(initials(name))}</span>`;
}

function syncProfileChrome() {
  const name = displayName();
  const photo = state.profile.photo || "";
  state.userName = name;
  paintAvatar($("#avatar"), name, photo);
  paintAvatar($("#avatar-lg"), name, photo);
  $("#profile-name").textContent = name;
  $("#pm-name").textContent = name;
  $("#pm-email").textContent = (auth.currentUser && auth.currentUser.email) || "";
}

/** Load an image file and return a square JPEG data URL, resized down. */
function fileToAvatarDataUrl(file, size = 256) {
  return new Promise((resolve, reject) => {
    if (!file || !/^image\//.test(file.type)) return reject(new Error("Please choose an image file."));
    if (file.size > 10 * 1024 * 1024) return reject(new Error("That image is over 10 MB — pick a smaller one."));
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      const s = Math.min(img.naturalWidth, img.naturalHeight);
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = size;
      const ctx = canvas.getContext("2d");
      ctx.drawImage(img, (img.naturalWidth - s) / 2, (img.naturalHeight - s) / 2, s, s, 0, 0, size, size);
      let quality = 0.85;
      let out = canvas.toDataURL("image/jpeg", quality);
      while (out.length > 120000 && quality > 0.4) {
        quality -= 0.12;
        out = canvas.toDataURL("image/jpeg", quality);
      }
      resolve(out);
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("Couldn't read that image.")); };
    img.src = url;
  });
}

// ---------------------------------------------------------------------------
// Auth view
// ---------------------------------------------------------------------------
let authMode = "signin";

function updateAuthSubmit() {
  const btn = $("#auth-submit");
  const pending = btn.classList.contains("is-loading");
  btn.querySelector(".btn-spinner").hidden = !pending;
  const label = $("#auth-submit-label");
  if (pending) setLocalizedText(label, authMode === "signup" ? "creatingAccount" : "signingIn");
  else setLocalizedText(label, authMode === "signup" ? "createAccount" : "signIn");
}

function initAuthUi() {
  const passwordInput = $("#auth-password");
  const passwordToggle = $("#auth-password-toggle");
  function setPasswordVisible(visible) {
    passwordInput.type = visible ? "text" : "password";
    setLocalizedText(passwordToggle, visible ? "authHidePassword" : "authShowPassword");
  }
  passwordToggle.onclick = () => setPasswordVisible(passwordInput.type === "password");
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && passwordInput.type === "text") setPasswordVisible(false);
  });

  if (!isConfigured) {
    $("#config-warning").hidden = false;
    $("#auth-submit").disabled = true;
  }
  const authTabs = $$(".auth-tab");
  authTabs.forEach((t) =>
    t.addEventListener("click", () => {
      authMode = t.dataset.mode;
      $$(".auth-tab").forEach((x) => x.classList.toggle("is-active", x === t));
      $("#field-name").hidden = authMode !== "signup";
      updateAuthSubmit();
      setPasswordVisible(false);
      passwordInput.autocomplete = authMode === "signup" ? "new-password" : "current-password";
      $("#auth-error").hidden = true;
    })
  );

  const authForm = $("#auth-form");
  const errEl = $("#auth-error");
  authForm.addEventListener("input", () => {
    errEl.hidden = true;
    errEl.textContent = "";
  });

  authForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = $("#auth-submit");
    if (btn.disabled) return;
    const email = $("#auth-email").value.trim();
    const password = passwordInput.value;
    setPasswordVisible(false);
    const name = $("#auth-name").value.trim();
    errEl.hidden = true;
    btn.disabled = true;
    authTabs.forEach((tab) => { tab.disabled = true; });
    btn.classList.add("is-loading");
    updateAuthSubmit();
    try {
      if (authMode === "signup") {
        const cred = await createUserWithEmailAndPassword(auth, email, password);
        if (name) await updateProfile(cred.user, { displayName: name });
      } else {
        await signInWithEmailAndPassword(auth, email, password);
      }
    } catch (err) {
      errEl.textContent = friendlyAuthError(err);
      errEl.lang = currentLanguage();
      errEl.hidden = false;
    } finally {
      btn.disabled = false;
      authTabs.forEach((tab) => { tab.disabled = false; });
      btn.classList.remove("is-loading");
      updateAuthSubmit();
    }
  });

  $("#auth-reset").addEventListener("click", resetPasswordForm);

  // landing <-> auth navigation
  $$("[data-auth]").forEach((b) =>
    b.addEventListener("click", () => showAuth(b.dataset.auth))
  );
  $("#auth-back").addEventListener("click", showLanding);
}

// Forgot password: ask for the email in a dialog (prefilled from the sign-in
// form) and confirm inside it, so the result can't be missed like a toast.
function resetPasswordForm() {
  if (!isConfigured) return toast("Firebase is not configured yet.", "err");
  const language = currentLanguage();
  const t = (key, value) => localizedText(key, value, language);
  const { form, values } = buildForm([
    { name: "email", label: "Email", type: "email", required: true, placeholder: "you@example.com" },
  ], { email: $("#auth-email").value.trim() });
  form.lang = language;
  form.querySelector("[data-cancel]").textContent = t("resetPasswordCancel");
  const hint = document.createElement("p");
  hint.className = "muted small";
  hint.textContent = t("resetPasswordHint");
  form.prepend(hint);
  const err = document.createElement("p");
  err.className = "form-error";
  err.tabIndex = -1;
  err.setAttribute("role", "alert");
  err.hidden = true;
  form.querySelector(".form-actions").before(err);
  const emailInput = form.elements.namedItem("email");
  emailInput.addEventListener("input", () => {
    err.hidden = true;
    err.textContent = "";
  });
  form.querySelector(".form-actions .btn-primary").textContent = t("resetPasswordSend");

  bindSubmit(form, async () => {
    const email = values().email.trim();
    err.hidden = true;
    try {
      await sendPasswordResetEmail(auth, email);
    } catch (e) {
      if (!form.isConnected || $("#modal").hidden) return;
      err.textContent = friendlyAuthError(e);
      err.hidden = false;
      err.focus();
      return;
    }
    if (!form.isConnected || $("#modal").hidden) return;
    $("#auth-email").value = email;
    const done = document.createElement("div");
    done.lang = language;
    done.className = "entry-form";
    done.innerHTML = `
      <p tabindex="-1">${t("resetPasswordSent", `<strong>${esc(email)}</strong>`)}</p>
      <p class="muted small">${t("resetPasswordSpam")}</p>
      <div class="form-actions"><button type="button" class="btn btn-primary" data-close>${t("resetPasswordBack")}</button></div>`;
    done.querySelector("[data-close]").addEventListener("click", () => {
      modal.close();
      $("#auth-password").focus();
    });
    modal.open(t("resetPasswordCheckEmail"), done);
    done.querySelector("p").focus();
  }, t("resetPasswordSending"));
  modal.open(t("resetPasswordTitle"), form, () => {
    queueMicrotask(() => {
      if ($("#modal").hidden) $("#auth-reset").focus();
    });
  });
  emailInput.focus();
}

function showLanding() {
  $("#app-loading").hidden = true;
  $("#shell").hidden = true;
  $("#auth-view").hidden = true;
  $("#landing").hidden = false;
  populateLandingMeta();
}

function showAuth(mode) {
  const tab = $$(".auth-tab").find((t) => t.dataset.mode === (mode === "signup" ? "signup" : "signin"));
  if (tab && !tab.classList.contains("is-active")) tab.click();
  $("#landing").hidden = true;
  $("#auth-view").hidden = false;
  $("#auth-email").focus();
}

let landingMetaDone = false;
async function populateLandingMeta() {
  if (landingMetaDone) return;
  landingMetaDone = true;
  try {
    const data = await meta.loadCurated();
    const top = (data.combos || [])
      .slice()
      .sort((a, b) => (b.score || 0) - (a.score || 0) || ("SABCD".indexOf(a.tier) - "SABCD".indexOf(b.tier)))
      .slice(0, 4);
    if (!top.length) return;
    $("#landing-combos").innerHTML = top.map((c) => `
      <li><span class="tier tier--${esc(c.tier || "B")}">${esc(c.tier || "B")}</span>
      <span>${esc([c.blade, c.ratchet, c.bit].filter(Boolean).join(" "))}</span>
      ${c.role ? `<span class="chip">${esc(c.role)}</span>` : ""}</li>`).join("");
    $("#landing-meta").hidden = false;
  } catch { /* teaser is optional */ }
}

function friendlyAuthError(err) {
  const code = (err && err.code) || "";
  const map = {
    "auth/invalid-email": "authInvalidEmail",
    "auth/missing-password": "authMissingPassword",
    "auth/weak-password": "authWeakPassword",
    "auth/email-already-in-use": "authExistingAccount",
    "auth/invalid-credential": "authWrongCredentials",
    "auth/wrong-password": "authWrongCredentials",
    "auth/user-not-found": "authMissingAccount",
    "auth/too-many-requests": "authTooManyAttempts",
    "auth/network-request-failed": "authNetworkError",
  };
  return localizedText(Object.hasOwn(map, code) ? map[code] : "authGenericError");
}

// ---------------------------------------------------------------------------
// App shell
// ---------------------------------------------------------------------------
function initShell() {
  $$("#tabs .tab").forEach((t) =>
    t.addEventListener("click", () => switchView(t.dataset.view))
  );
  initProfileMenu();
  initNet();
  initImagePreview();
}

// Hover a part photo anywhere in the app to float a larger preview near the
// cursor. Delegated on document so it works for every current/future
// .part-vis-img without per-instance wiring; mouse-only (see CSS) since
// hover isn't a touch pattern.
function initImagePreview() {
  const preview = document.createElement("div");
  preview.className = "img-preview";
  preview.hidden = true;
  document.body.append(preview);

  const PAD = 16, SIZE = 240;
  const place = (x, y) => {
    let left = x + PAD, top = y + PAD;
    if (left + SIZE > innerWidth - PAD) left = x - SIZE - PAD;
    if (top + SIZE > innerHeight - PAD) top = y - SIZE - PAD;
    preview.style.left = Math.max(PAD, left) + "px";
    preview.style.top = Math.max(PAD, top) + "px";
  };
  const hide = () => { preview.hidden = true; };

  document.addEventListener("mouseover", (e) => {
    const img = e.target.closest(".part-vis-img");
    if (!img || !img.complete || !img.naturalWidth) return;
    preview.style.backgroundImage = `url("${img.currentSrc || img.src}")`;
    place(e.clientX, e.clientY);
    preview.hidden = false;
  });
  document.addEventListener("mousemove", (e) => {
    if (!preview.hidden && e.target.closest(".part-vis-img")) place(e.clientX, e.clientY);
  });
  document.addEventListener("mouseout", (e) => {
    if (e.target.closest(".part-vis-img") && !e.relatedTarget?.closest(".part-vis-img")) hide();
  });
  document.addEventListener("scroll", hide, true);
}

function initNet() {
  const banner = $("#net-banner");
  const update = () => {
    const off = !navigator.onLine;
    banner.hidden = !off;
    banner.textContent = off
      ? "Offline — changes are saved on this device and sync when you reconnect."
      : "";
  };
  addEventListener("online", async () => {
    update();
    try {
      await waitForPendingWrites(db);
      if (state.loaded) { await refresh(); render(); }
    } catch { /* ignore */ }
  });
  addEventListener("offline", update);
  update();
}

// ---------------------------------------------------------------------------
// Profile menu
// ---------------------------------------------------------------------------
function initProfileMenu() {
  const btn = $("#profile-btn");
  const menu = $("#profile-menu");

  const setOpen = (open) => {
    menu.hidden = !open;
    btn.setAttribute("aria-expanded", String(open));
  };

  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    setOpen(menu.hidden);
  });
  document.addEventListener("click", (e) => {
    if (!menu.hidden && !menu.contains(e.target)) setOpen(false);
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !menu.hidden) setOpen(false);
  });

  menu.addEventListener("click", async (e) => {
    const act = e.target.closest("button")?.dataset.act;
    if (!act) return;
    setOpen(false);
    if (act === "edit") profileForm();
    else if (act === "export") exportData();
    else if (act === "import") importData();
    else if (act === "signout") signOut(auth);
    else if (act === "reset") {
      const email = auth.currentUser?.email;
      if (!email) return;
      try {
        await sendPasswordResetEmail(auth, email);
        toast("Password reset email sent to " + email);
      } catch (err) {
        toast(friendlyAuthError(err), "err");
      }
    }
  });
}

function profileForm() {
  const p = state.profile || {};
  let photo = p.photo || "";

  const photoField = () => {
    const box = document.createElement("div");
    box.className = "photo-field";
    const draw = () => {
      box.innerHTML = `
        <span class="field-span">Profile picture</span>
        <div class="photo-field-row">
          ${avatarHtml(displayName(), photo, "avatar--xl")}
          <div class="photo-field-actions">
            <button type="button" class="btn btn-ghost btn-sm" data-pick>${photo ? "Change" : "Upload"} photo</button>
            ${photo ? `<button type="button" class="btn btn-ghost btn-sm danger" data-clear>Remove</button>` : ""}
            <p class="muted small">Square works best. Stored resized to 256px.</p>
          </div>
        </div>
        <input type="file" accept="image/*" hidden data-file />`;
      box.querySelector("[data-pick]").addEventListener("click", () => box.querySelector("[data-file]").click());
      const clear = box.querySelector("[data-clear]");
      if (clear) clear.addEventListener("click", () => { photo = ""; draw(); });
      box.querySelector("[data-file]").addEventListener("change", async (e) => {
        const file = e.target.files[0];
        if (!file) return;
        try { photo = await fileToAvatarDataUrl(file); draw(); }
        catch (err) { toast(err.message, "err"); }
      });
    };
    draw();
    return box;
  };

  const { form, values } = buildForm([
    { type: "custom", render: photoField },
    { name: "bladerName", label: "Blader name", required: true, placeholder: "e.g. Bird", default: displayName() },
    { name: "region", label: "Region / city", placeholder: "Metro Manila" },
    { name: "homeStore", label: "Home store / club", placeholder: "Where you usually play" },
    { name: "mainBey", label: "Main Bey", placeholder: "e.g. Dran Sword 3-60F" },
    { name: "bio", label: "Bio / goals", type: "textarea", placeholder: "This season I want to…" },
    { name: "feedVisibility", label: "Match activity visibility", type: "select",
      default: p.feedVisibility || "private", options: [
        { value: "private", label: "Private — only you" },
        { value: "public", label: "Public — friends see your recent matches" },
      ] },
  ], p);

  bindSubmit(form, async () => {
    const v = values();
    const data = {
      bladerName: v.bladerName.trim(),
      region: v.region.trim(),
      homeStore: v.homeStore.trim(),
      mainBey: v.mainBey.trim(),
      bio: v.bio.trim(),
      photo: photo || "",
      feedVisibility: v.feedVisibility === "public" ? "public" : "private",
    };
    await store.setOne("profile", "main", data);
    if (data.bladerName && auth.currentUser && auth.currentUser.displayName !== data.bladerName) {
      try { await updateProfile(auth.currentUser, { displayName: data.bladerName }); } catch { /* non-fatal */ }
    }
    state.profile = { ...state.profile, ...data };
    syncProfileChrome();
    await publishPresence();
    modal.close();
    render();
    toast("Profile updated.");
  });
  modal.open("Edit profile", form);
}

function exportData() {
  const payload = {
    exportedAt: new Date().toISOString(),
    account: { email: auth.currentUser?.email || null, uid: auth.currentUser?.uid || null },
    profile: state.profile || {},
    tournaments: state.tournaments,
    matches: state.matches,
    beys: state.beys,
    decks: state.decks,
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `beyblade-x-journey-${today()}.json`;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  toast("Export downloaded.");
}

function importData() {
  const COLLS = ["tournaments", "matches", "beys", "decks"];
  const NOUN = { tournaments: "tournament", matches: "match", beys: "part", decks: "deck" };

  const reviveDate = (v) => {
    if (!v) return null;
    if (typeof v === "string") { const d = new Date(v); return isNaN(+d) ? null : d; }
    if (v && typeof v === "object") {
      const s = typeof v.seconds === "number" ? v.seconds
        : typeof v._seconds === "number" ? v._seconds : null;
      if (s != null) return new Date(s * 1000);
    }
    return null;
  };

  const box = document.createElement("div");
  box.className = "import-box";
  box.innerHTML = `
    <p class="muted">Restore from a file you saved with <b>Export my data</b>. Your current entries stay put — only items that aren't already in your account get added.</p>
    <label class="field">
      <span>Backup file (.json)</span>
      <input type="file" accept="application/json,.json" id="import-file" />
    </label>
    <div id="import-summary"></div>`;
  const summary = box.querySelector("#import-summary");

  box.querySelector("#import-file").addEventListener("change", async (e) => {
    const file = e.target.files[0];
    summary.innerHTML = "";
    if (!file) return;

    let payload;
    try {
      payload = JSON.parse(await file.text());
    } catch {
      summary.innerHTML = `<p class="form-error">That file isn't valid JSON.</p>`;
      return;
    }
    const hasColls = payload && typeof payload === "object" && COLLS.some((c) => Array.isArray(payload[c]));
    const hasProfile = payload && typeof payload === "object" && payload.profile
      && typeof payload.profile === "object" && Object.keys(payload.profile).length > 0;
    if (!hasColls && !hasProfile) {
      summary.innerHTML = `<p class="form-error">This doesn't look like a Beyblade X Journey export.</p>`;
      return;
    }

    const plan = {};
    let total = 0;
    for (const c of COLLS) {
      const rows = Array.isArray(payload[c]) ? payload[c].filter((r) => r && typeof r === "object") : [];
      const have = new Set((state[c] || []).map((x) => x.id));
      plan[c] = rows.filter((r) => !r.id || !have.has(r.id));
      total += plan[c].length;
    }
    const fromEmail = payload.account && payload.account.email;
    const otherAccount = fromEmail && fromEmail !== (auth.currentUser && auth.currentUser.email);

    if (!total && !hasProfile) {
      summary.innerHTML = `<p class="muted">Everything in this file is already in your account — nothing to import.</p>`;
      return;
    }

    const lines = COLLS.filter((c) => plan[c].length)
      .map((c) => `${plan[c].length} ${NOUN[c]}${plan[c].length === 1 ? "" : "s"}`);

    summary.innerHTML = `
      ${otherAccount ? `<p class="muted">⚠️ This export is from <b>${esc(fromEmail)}</b>, not the account you're signed in as.</p>` : ""}
      <p><b>Will add:</b> ${lines.length ? lines.join(" · ") : "nothing new"}.</p>
      ${hasProfile ? `<label class="field field--check"><input type="checkbox" id="import-profile" /> <span>Also overwrite my profile details (name, region, bio, main Bey…)</span></label>` : ""}
      <button class="btn btn-primary" id="import-go">Import${total ? ` ${total} item${total === 1 ? "" : "s"}` : " profile"}</button>`;

    summary.querySelector("#import-go").addEventListener("click", async (ev) => {
      if (!navigator.onLine) { toast("You're offline — reconnect to import.", "warn"); return; }
      await runBtn(ev.currentTarget, "Importing…", async () => {
        for (const c of COLLS) {
          if (!plan[c].length) continue;
          const rows = plan[c].map((r) => {
            const { updatedAt, createdAt, ...rest } = r;
            const cd = reviveDate(createdAt);
            return cd ? { ...rest, createdAt: cd } : rest;
          });
          await store.createManyAt(c, rows);
        }
        const wantProfile = !!summary.querySelector("#import-profile")?.checked;
        if (wantProfile && hasProfile) {
          const { updatedAt, createdAt, friendCode, ...p } = payload.profile;
          await store.setOne("profile", "main", p);
        }
        await refresh();
        modal.close();
        render();
        const msg = total
          ? `Imported ${total} item${total === 1 ? "" : "s"}${wantProfile ? " + profile" : ""}.`
          : "Profile imported.";
        toast(msg);
      });
    });
  });

  modal.open("Import / restore", box);
}

function switchView(view, hostedEventId) {
  state.view = view;
  state.openFriend = null;
  $$("#tabs .tab").forEach((t) => t.classList.toggle("is-active", t.dataset.view === view));
  render(hostedEventId);
  if (view === "team" && state.loaded) {
    refreshTeam().then(() => { if (state.view === "team" && state.loaded) render(); });
  }
}

async function openFriendProfile(uid) {
  state.view = "friends";
  state.openFriend = uid;
  state.friendProfile = { uid, loading: true };
  $$("#tabs .tab").forEach((t) => t.classList.toggle("is-active", t.dataset.view === "friends"));
  render();
  try {
    state.friendProfile = { ...(await friends.getProfile(uid)), loading: false };
  } catch (err) {
    console.error(err);
    state.friendProfile = { uid, card: null, items: null, loading: false };
  }
  if (state.openFriend === uid) render();
}

function updateTabBadges() {
  const tab = $('#tabs .tab[data-view="friends"]');
  if (!tab) return;
  const n = state.friendReqIn.length;
  tab.dataset.badge = n > 0 ? String(n) : "";
  tab.classList.toggle("has-badge", n > 0);
}

function tournamentDecks() {
  return state.decks.map((deck) => ({
    name: deck.name, combos: (deck.combos ?? []).filter((combo) => decks.comboKeys(combo).some(([key]) => combo[key]))
      .map((combo) => [...decks.comboKeys(combo).slice(0, -2).map(([key]) => combo[key]).filter(Boolean),
        combo.ratchet || (decks.ratchetIntegrated(combo, catalogPart) ? "Integrated" : ""), combo.bit].join(" · ")),
  }));
}

let stopTournamentLists;
let stopDashboardEvents;
let dashboardCalls = [];

function render(hostedEventId) {
  stopDashboardEvents?.();
  stopDashboardEvents = undefined;
  stopTournamentLists?.();
  stopTournamentLists = undefined;
  const main = $("#main");
  updateTabBadges();
  if (!state.loaded || state.view !== "hosted") leaveHostedTournaments();
  if (!state.loaded) { main.innerHTML = `<div class="empty">Loading your data…</div>`; return; }
  if (state.view === "friends" && state.openFriend) return renderFriendProfile(main);
  ({
    dashboard: renderDashboard,
    tournaments: renderTournaments,
    hosted: () => renderHostedTournaments(main, { modal, toast, eventId: hostedEventId, decks: tournamentDecks(), getFriendCards: () => state.friendCards }),
    matches: renderMatches,
    collection: renderCollection,
    decks: renderDecks,
    meta: renderMeta,
    stats: renderStats,
    team: renderTeam,
    friends: renderFriends,
  }[state.view] || renderDashboard)(main);
}

// ---------------------------------------------------------------------------
// Dashboard
// ---------------------------------------------------------------------------
function updateDashboardCalls() {
  const panel = $("#dashboard-match-calls");
  if (!panel) return;
  panel.lang = currentLanguage();
  panel.innerHTML = dashboardCalls.length ? `<div class="card-list">${dashboardCalls.map((call) => `
    <article class="card">
      <div class="card-main">
        <h3>${localizedText("venueStadium", esc(call.stadium))}</h3>
        <p class="muted">${esc(call.eventName)} · ${localizedText("venueRound", esc(call.round))} · ${localizedText("matchCallOpponent", esc(call.opponent))}</p>
      </div>
      <span class="chip chip--accent">${localizedText("matchCallCalled")}</span>
    </article>`).join("")}</div>` : `<p class="muted">${localizedText("matchCallEmpty")}</p>`;
}

function mountDashboardEvents(panel) {
  const events = new Map();
  const subscriptions = new Map();
  const ready = new Set();
  let renderPending = false;
  const draw = () => {
    if (ready.size < subscriptions.size) return;
    const joined = [...events.values()].filter(({ open }) => open);
    panel.innerHTML = joined.length ? `<div class="card-list">${joined.map(({ name, code, signupPaused }) => `
      <article class="card check-in-event"><div class="card-main"><h3>${esc(name)}</h3><p class="muted" data-i18n="${signupPaused ? "eventRegistrationPaused" : "eventRegistrationOpen"}"></p></div>
        <div class="head-actions check-in-actions">
          <button type="button" class="btn btn-ghost btn-sm" data-event-lineup="${esc(code)}" data-i18n="viewEventLineup"></button>
          <button type="button" class="btn btn-ghost btn-sm" data-event-pass="${esc(code)}" data-event-name="${esc(name ?? "")}" data-i18n="checkInPass"></button>
          <button type="button" class="btn btn-ghost btn-sm" data-event-payment="${esc(code)}" data-event-name="${esc(name)}" data-i18n="playerEntryFee"></button>
          <button type="button" class="btn btn-ghost btn-sm" data-event-chat="${esc(code)}" data-event-name="${esc(name)}" data-i18n="eventChat"></button>
        </div></article>
    `).join("")}</div>` : '<p class="muted" data-i18n="noUpcomingJoinedEvents"></p>';
    localizeLabels(panel);
    for (const button of panel.querySelectorAll("[data-event-pass]")) {
      button.onclick = () => openPlayerCheckInPass(modal, button.dataset.eventPass, button.dataset.eventName);
    }
    for (const button of panel.querySelectorAll("[data-event-chat]")) {
      button.onclick = () => openEventChat(modal, button.dataset.eventChat, button.dataset.eventName);
    }
    for (const button of panel.querySelectorAll("[data-event-payment]")) {
      button.onclick = () => openOwnPayment(modal, button.dataset.eventPayment, button.dataset.eventName);
    }
    for (const button of panel.querySelectorAll("[data-event-lineup]")) {
      button.onclick = () => openPlayerLineup(modal, tournamentDecks(), button.dataset.eventLineup);
    }
  };
  const paint = () => {
    if (renderPending) return;
    renderPending = true;
    queueMicrotask(() => {
      renderPending = false;
      if (panel.isConnected) draw();
    });
  };
  const stopEntries = watchMyTournamentEntries((entries) => {
    const codes = new Set(entries.map(({ code }) => code));
    for (const [code, stop] of subscriptions) {
      if (codes.has(code)) continue;
      stop();
      subscriptions.delete(code);
      ready.delete(code);
      events.delete(code);
    }
    for (const { name, code } of entries) {
      if (subscriptions.has(code)) continue;
      subscriptions.set(code, watchTournamentRegistration(code, (lobby) => {
        events.set(code, { name, code, open: lobby?.open, signupPaused: lobby?.signupPaused });
        ready.add(code);
        paint();
      }, () => {
        ready.add(code);
        paint();
      }));
    }
    paint();
  }, () => {
    panel.innerHTML = '<p class="muted" role="alert" data-i18n="joinedEventsLoadFailed"></p>';
    localizeLabels(panel);
  });
  return () => {
    stopEntries();
    for (const stop of subscriptions.values()) stop();
  };
}

function renderDashboard(main) {
  const { matches, tournaments, decks } = state;
  const played = matches.filter((m) => matchResult(m) !== "—");
  const wins = played.filter((m) => matchResult(m) === "W").length;
  const losses = played.length - wins;

  let gW = 0, gL = 0;
  const scored = {}; const conceded = {};
  for (const m of matches) for (const g of m.games || []) {
    if (g.winner === "me") { gW++; scored[g.finish] = (scored[g.finish] || 0) + 1; }
    else { gL++; conceded[g.finish] = (conceded[g.finish] || 0) + 1; }
  }

  const placements = tournaments
    .map((t) => Number(t.placement))
    .filter((n) => Number.isFinite(n) && n > 0);
  const best = placements.length ? Math.min(...placements) : null;
  const topBey = beyRecord(matches, 1)[0] || null;

  // win rate by deck
  const byDeck = {};
  for (const m of played) {
    const key = m.myDeck || "Unspecified";
    byDeck[key] = byDeck[key] || { w: 0, l: 0 };
    if (matchResult(m) === "W") byDeck[key].w++; else byDeck[key].l++;
  }
  const deckRows = Object.entries(byDeck)
    .map(([name, r]) => ({ name, ...r, total: r.w + r.l, rate: r.w / (r.w + r.l) }))
    .sort((a, b) => b.total - a.total);

  const recent = [...played]
    .sort((a, b) => (b.date || "").localeCompare(a.date || ""))
    .slice(0, 12);

  const pct = (n, d) => (d ? Math.round((n / d) * 100) : 0);

  const prof = state.profile || {};
  const teamTag = state.team ? (state.team.tag ? `[${state.team.tag}] ` : "") + state.team.name : "";
  const idMeta = [teamTag, prof.region, prof.homeStore].filter(Boolean).join(" · ");

  main.innerHTML = `
    <div class="view-head">
      <h1>Dashboard</h1>
      <div class="head-actions">
        <span class="muted">${matches.length} matches · ${tournaments.length} tournaments</span>
        <button class="btn btn-ghost btn-sm" id="share-stats">Share stats</button>
      </div>
    </div>

    <div class="identity">
      ${avatarHtml(displayName(), state.profile.photo, "avatar--lg")}
      <div>
        <div class="identity-name">${esc(displayName())}</div>
        <div class="identity-meta">${esc(idMeta || "Add your details from the profile menu")}</div>
      </div>
      ${prof.mainBey ? `<div class="identity-main"><span>Main Bey</span><b>${esc(prof.mainBey)}</b></div>` : ""}
    </div>

    <div class="panel-row">
      <section class="panel"><h2 id="match-calls" tabindex="-1" data-i18n="nextMatch">Next match</h2><div id="dashboard-match-calls" aria-live="polite"></div>
        <div class="form-actions"><button type="button" class="btn btn-ghost btn-sm" id="match-alert-toggle">Turn on match alerts</button></div>
        <p class="muted small" id="match-alert-status" role="status"></p>
      </section>
      <section class="panel"><h2 data-i18n="upcomingJoinedEvents"></h2><div id="dashboard-upcoming-events">
        <p class="muted" role="status" data-i18n="loadingJoinedEvents"></p></div>
        <div class="form-actions">
          <button type="button" class="btn btn-ghost btn-sm" id="dashboard-waitlists" data-i18n="myWaitlists"></button>
          <button type="button" class="btn btn-ghost btn-sm" id="dashboard-hosted-records" data-i18n="hostRecordsTitle">Hosted tournament records</button>
        </div>
      </section>
    </div>

    <div class="stat-grid">
      ${statCard("Match win rate", pct(wins, played.length) + "%", `${wins}W – ${losses}L`)}
      ${statCard("Game win rate", pct(gW, gW + gL) + "%", `${gW}W – ${gL}L games`)}
      ${statCard("Tournaments", tournaments.length, best ? `Best finish: ${ordinal(best)}` : "No placements yet")}
      ${statCard("Decks tracked", decks.length, `${state.beys.length} parts in collection`)}
      ${topBey ? statCard("Top bey", topBey.blade || topBey.name, `${Math.round(topBey.rate * 100)}% (${topBey.w}W – ${topBey.l}L)`) : ""}
    </div>

    ${feedPanel()}

    ${played.length === 0 ? onboardingPanel() : `
      <section class="panel">
        <div class="row-between" style="margin-bottom:.6rem">
          <h2 style="margin:0">Recent form</h2>
          <button class="btn btn-ghost btn-sm" id="go-stats">Full stats →</button>
        </div>
        <div class="form-pills">
          ${recent.map((m) => `<span class="pill pill--${matchResult(m) === "W" ? "w" : "l"}" title="${esc(m.opponent || "?")} · ${fmtDate(m.date)}">${matchResult(m)}</span>`).join("")}
        </div>
      </section>
      ${achvPanel(true)}`}
  `;

  updateDashboardCalls();
  const stopMatchAlertControls = bindMatchAlertControls($("#match-alert-toggle", main), $("#match-alert-status", main), auth.currentUser.uid);
  localizeLabels(main);
  const stopUpcomingEvents = mountDashboardEvents($("#dashboard-upcoming-events", main));
  stopDashboardEvents = () => {
    stopMatchAlertControls();
    stopUpcomingEvents?.();
  };
  $("#dashboard-waitlists", main).onclick = () => openMyWaitlists(modal);
  $("#dashboard-hosted-records", main).onclick = () => openHostedPlayerRecords(modal);
  wireFeedClicks(main);
  $("#share-stats").addEventListener("click", () => shareStatsCard());
  const gs = $("#go-stats");
  if (gs) gs.addEventListener("click", () => switchView("stats"));
  const ga = $("#go-achv");
  if (ga) ga.addEventListener("click", () => switchView("stats"));
  $$("[data-goto]", main).forEach((b) =>
    b.addEventListener("click", () => {
      const v = b.dataset.goto;
      if (v === "dashboard") profileForm();
      else switchView(v);
    })
  );
}

function onboardingPanel() {
  const done = {
    parts: state.beys.length > 0,
    deck: state.decks.length > 0,
    match: state.matches.length > 0,
    profile: !!(state.profile.bladerName || state.profile.region),
  };
  const step = (ok, label, view) =>
    `<li class="ob-step${ok ? " is-done" : ""}"><span class="ob-check">${ok ? "✓" : ""}</span>
      <button class="btn-link" data-goto="${view}">${esc(label)}</button></li>`;
  return `<section class="panel">
    <h2>Get started</h2>
    <ul class="ob-list">
      ${step(done.parts, "Add your beys to the Collection", "collection")}
      ${step(done.deck, "Build a deck", "decks")}
      ${step(done.match, "Log your first match", "matches")}
      ${step(done.profile, "Fill in your profile", "dashboard")}
    </ul>
  </section>`;
}

function wireFeedClicks(root) {
  $$("[data-open-friend]", root).forEach((el) => {
    const uid = el.dataset.openFriend;
    if (!uid) return;
    const go = () => openFriendProfile(uid);
    el.addEventListener("click", go);
    el.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); go(); } });
  });
}

function statCard(label, value, sub) {
  return `<div class="stat-card"><span class="stat-label">${esc(label)}</span>
    <span class="stat-value">${esc(value)}</span>
    <span class="stat-sub">${esc(sub)}</span></div>`;
}

function achvPanel(compact) {
  const list = state.achv || [];
  const done = list.filter((a) => a.done);
  const total = list.length;

  if (compact) {
    if (!done.length) return "";
    const recent = done.slice(-8);
    return `<section class="panel">
      <div class="row-between" style="margin-bottom:.6rem">
        <h2 style="margin:0">Achievements <span class="muted">${done.length}/${total}</span></h2>
        <button class="btn btn-ghost btn-sm" id="go-achv">See all →</button>
      </div>
      <div class="achv-row">${recent.map((a) => `<span class="achv-chip" title="${esc(a.name)} — ${esc(a.desc)}">${a.icon}</span>`).join("")}</div>
    </section>`;
  }

  return `<section class="panel">
    <h2>Achievements <span class="muted">${done.length}/${total}</span></h2>
    <div class="achv-grid">
      ${list.map((a) => `<div class="achv${a.done ? "" : " achv--locked"}">
        <span class="achv-icon">${a.icon}</span>
        <div class="achv-body">
          <div class="achv-name">${esc(a.name)}</div>
          <div class="muted small">${esc(a.desc)}</div>
          ${a.progress ? `<div class="achv-bar"><span style="width:${Math.round((a.progress.have / a.progress.need) * 100)}%"></span></div>
            <div class="muted small">${a.progress.have} / ${a.progress.need}</div>` : ""}
        </div>
        ${a.done ? `<span class="achv-tick">✓</span>` : ""}
      </div>`).join("")}
    </div>
  </section>`;
}

function feedPanel() {
  const f = state.feed || [];
  const vis = state.profile.feedVisibility === "public" ? "public" : "private";
  return `
    <section class="panel">
      <div class="row-between" style="margin-bottom:.7rem">
        <h2 style="margin:0">Friends activity</h2>
        <span class="chip${vis === "public" ? " chip--accent" : ""}">Your feed: ${vis}</span>
      </div>
      ${f.length === 0
        ? `<p class="muted small">Nothing here yet. Matches logged by friends who set their activity to <b>Public</b> (Edit profile) show up here.</p>`
        : `<ul class="feed">${f.map(feedItem).join("")}</ul>`}
    </section>`;
}

function feedItem(x) {
  const badge = x.kind === "match"
    ? `<span class="result-badge result-badge--${x.result === "W" ? "w" : "l"}">${x.result}</span>`
    : `<span class="result-badge result-badge--x">${x.placement ? ordinal(x.placement) : "—"}</span>`;
  return `<li class="feed-item is-clickable" data-open-friend="${esc(x.ownerUid || "")}" role="button" tabindex="0">
    ${avatarHtml(x.actorName, x.actorPhoto, "avatar--sm")}
    <div class="feed-body">
      <div class="feed-text">${feedText(x)}</div>
      <div class="muted small">${esc(relTime(x.createdAt))}${x.at ? " · " + fmtDate(x.at) : ""}</div>
    </div>
    ${badge}
  </li>`;
}

function feedText(x) {
  const who = `<b>${esc(x.actorName || "Blader")}</b>`;
  if (x.kind === "match") {
    const verb = x.result === "W" ? "beat" : "lost to";
    const score = (x.myScore || x.oppScore) ? ` ${x.myScore}–${x.oppScore}` : "";
    const deck = x.deck ? ` <span class="muted">· ${esc(x.deck)}</span>` : "";
    return `${who} ${verb} ${esc(x.opponent || "someone")}${score}${deck}`;
  }
  const rec = (x.wins != null || x.losses != null)
    ? ` <span class="muted">· ${Number(x.wins || 0)}–${Number(x.losses || 0)}</span>` : "";
  return `${who} placed ${esc(ordinal(x.placement || 0))} at ${esc(x.name || "a tournament")}${rec}`;
}

function finishBars(counts, total) {
  const rows = FINISHES.map((f) => {
    const n = counts[f.key] || 0;
    return `<div class="bar-row">
      <span class="bar-label">${esc(f.label)}</span>
      <div class="bar"><span style="width:${total ? Math.round((n / total) * 100) : 0}%"></span></div>
      <span class="bar-num">${n}</span></div>`;
  }).join("");
  return `<div class="bars">${rows}</div>`;
}

// ---------------------------------------------------------------------------
// Stats
// ---------------------------------------------------------------------------
function renderStats(main) {
  const played = state.matches
    .filter((m) => matchResult(m) !== "—")
    .sort((a, b) => (a.date || "").localeCompare(b.date || ""));

  if (played.length === 0) {
    main.innerHTML = `<div class="view-head"><h1>Stats</h1></div>
      <div class="empty">Log a few matches and your stats will build up here.</div>
      ${achvPanel(false)}`;
    return;
  }

  const wins = played.filter((m) => matchResult(m) === "W").length;
  const rate = Math.round((wins / played.length) * 100);

  let gW = 0, gL = 0;
  const scored = {}, conceded = {};
  for (const m of state.matches) for (const g of m.games || []) {
    if (g.winner === "me") { gW++; scored[g.finish] = (scored[g.finish] || 0) + 1; }
    else { gL++; conceded[g.finish] = (conceded[g.finish] || 0) + 1; }
  }

  const { current: cur, type: curType, longestWin: longestW } = streaks(played);

  // by month
  const months = {};
  for (const m of played) {
    const k = (m.date || "").slice(0, 7) || "unknown";
    months[k] = months[k] || { w: 0, n: 0 };
    months[k].n++;
    if (matchResult(m) === "W") months[k].w++;
  }
  const monthRows = Object.entries(months)
    .filter(([k]) => k !== "unknown")
    .sort((a, b) => a[0].localeCompare(b[0]))
    .slice(-12)
    .map(([k, v]) => ({ label: monthLabel(k), rate: v.w / v.n, n: v.n }));

  // head to head
  const h2h = groupRecord(played, (m) => (m.opponent || "").trim() || "Unknown");
  // matchup vs opponent deck
  const vsDeck = groupRecord(played, (m) => (m.opponentDeck || "").trim());
  const myDeck = groupRecord(played, (m) => (m.myDeck || "").trim() || "Unspecified");
  const beyRows = beyRecord(state.matches); // per-game, not per-match — a deck can mix beys

  main.innerHTML = `
    <div class="view-head">
      <h1>Stats</h1>
      <div class="head-actions">
        <span class="muted">${played.length} rated matches</span>
        <button class="btn btn-ghost btn-sm" id="share-stats">Share stats</button>
      </div>
    </div>

    <div class="stat-grid">
      ${statCard("Match win rate", rate + "%", `${wins}W – ${played.length - wins}L`)}
      ${statCard("Game win rate", (gW + gL ? Math.round((gW / (gW + gL)) * 100) : 0) + "%", `${gW}W – ${gL}L games`)}
      ${statCard("Current streak", cur ? cur + (curType === "win" ? " W" : " L") : "—", curType ? `on a ${curType} streak` : "even")}
      ${statCard("Longest win streak", longestW || "—", "best run of wins")}
    </div>

    <section class="panel">
      <h2>Win rate by month</h2>
      ${monthRows.length ? `<div class="bars">${monthRows.map((r) => `
        <div class="bar-row">
          <span class="bar-label">${esc(r.label)}</span>
          <div class="bar"><span style="width:${Math.round(r.rate * 100)}%"></span></div>
          <span class="bar-num">${Math.round(r.rate * 100)}%</span>
        </div>`).join("")}</div>
        <p class="muted small">${monthRows.map((r) => r.n).reduce((a, b) => a + b, 0)} matches across ${monthRows.length} month${monthRows.length === 1 ? "" : "s"}</p>`
        : `<p class="muted">Add dates to your matches to see a trend.</p>`}
    </section>

    <div class="panel-row">
      <section class="panel"><h2>Finishes you scored</h2>${finishBars(scored, gW)}</section>
      <section class="panel"><h2>Finishes scored on you</h2>${finishBars(conceded, gL)}</section>
    </div>

    ${recordTable("Your decks", myDeck, "Deck")}
    ${beyRows.length ? recordTable("Bey performance", beyRows, "Bey", (r) => comboKey(r.blade, r.ratchet, r.bit)) : `<section class="panel">
      <h2>Bey performance</h2>
      <p class="muted">Tag which bey played each game — in Log match or Live scoring, once a deck has combos — to see each bey's own record here.</p>
    </section>`}
    ${recordTable("Head-to-head", h2h, "Opponent")}
    ${vsDeck.length ? recordTable("Vs. opponent bey / deck", vsDeck, "Their bey") : ""}

    ${achvPanel(false)}
  `;
  $("#share-stats").addEventListener("click", () => shareStatsCard());
  $$("[data-bey]", main).forEach((el) => {
    const go = () => beyStatsModal(el.dataset.bey);
    el.addEventListener("click", go);
    el.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); go(); } });
  });
}

// Full breakdown for one Blade/Ratchet/Bit combo, from every game tagged with it.
function beyStatsModal(key) {
  const games = []; // { m, g }
  for (const m of state.matches) for (const g of m.games || []) {
    const c = g.combo;
    if (c && comboKey(c.blade, c.ratchet, c.bit) === key) games.push({ m, g });
  }
  if (!games.length) return;
  const c = games[0].g.combo;
  const name = [c.blade, c.ratchet, c.bit].filter(Boolean).join(" / ");

  let w = 0, l = 0, ptsFor = 0, ptsAgainst = 0;
  const scored = {}, conceded = {};
  const byMatch = new Map();
  const vsOpp = {}, vsBey = {};
  const tally = (bucket, k, won) => {
    if (!k) return;
    bucket[k] = bucket[k] || { name: k, w: 0, l: 0 };
    won ? bucket[k].w++ : bucket[k].l++;
  };
  for (const { m, g } of games) {
    const won = g.winner === "me";
    if (won) { w++; ptsFor += finishPts(g.finish); scored[g.finish] = (scored[g.finish] || 0) + 1; }
    else { l++; ptsAgainst += finishPts(g.finish); conceded[g.finish] = (conceded[g.finish] || 0) + 1; }
    if (!byMatch.has(m)) byMatch.set(m, []);
    byMatch.get(m).push(g);
    tally(vsOpp, (m.opponent || "").trim() || "Unknown", won);
    tally(vsBey, (m.opponentDeck || "").trim(), won);
  }
  const toRows = (bucket) => Object.values(bucket)
    .map((r) => ({ ...r, rate: r.w / (r.w + r.l) }))
    .sort((a, b) => (b.w + b.l) - (a.w + a.l) || b.rate - a.rate);
  const matches = [...byMatch.keys()].sort((a, b) => (b.date || "").localeCompare(a.date || ""));
  const matchWins = matches.filter((m) => matchResult(m) === "W").length;
  const rate = Math.round((w / (w + l)) * 100);
  const lastDate = matches.find((m) => m.date)?.date;

  const parts = [["Blade", c.blade], ["Ratchet", c.ratchet], ["Bit", c.bit]].filter(([, n]) => n);
  const miniTable = (title, rows, col) => rows.length ? `
    <h3>${esc(title)}</h3>
    <div class="table-wrap"><table class="data-table">
      <thead><tr><th>${esc(col)}</th><th>Games</th><th>Win rate</th></tr></thead>
      <tbody>${rows.map((r) => `<tr><td>${esc(r.name)}</td><td>${r.w}–${r.l}</td>
        <td><div class="mini-bar"><span style="width:${Math.round(r.rate * 100)}%"></span></div> ${Math.round(r.rate * 100)}%</td></tr>`).join("")}</tbody>
    </table></div>` : "";

  const box = document.createElement("div");
  box.className = "bey-detail";
  box.innerHTML = `
    <div class="bey-detail-parts">
      ${parts.map(([type, n]) => `<div class="bey-detail-part">
        ${partIcon(catalogPart(type, n) || { type, name: n }, 48)}
        <span class="muted small">${type}</span>
        <strong>${esc(n)}</strong>
      </div>`).join("")}
    </div>

    <div class="stat-grid">
      ${statCard("Game win rate", rate + "%", `${w}W – ${l}L games`)}
      ${statCard("Matches", String(matches.length), `${matchWins}W – ${matches.length - matchWins}L when used`)}
      ${statCard("Points", `${ptsFor}–${ptsAgainst}`, "scored – conceded")}
      ${statCard("Last used", lastDate ? fmtDate(lastDate) : "—", `${games.length} game${games.length === 1 ? "" : "s"} tagged`)}
    </div>

    <h3>Finishes it scored</h3>
    ${finishBars(scored, w)}
    <h3>Finishes scored on it</h3>
    ${finishBars(conceded, l)}

    ${miniTable("Vs. opponent bey / deck", toRows(vsBey), "Their bey")}
    ${miniTable("Vs. opponent", toRows(vsOpp), "Opponent")}

    <h3>Matches</h3>
    <ul class="bey-detail-matches">
      ${matches.slice(0, 15).map((m) => {
        const res = matchResult(m);
        const t = state.tournaments.find((x) => x.id === m.tournamentId);
        return `<li>
          <span class="result-badge result-badge--${res === "W" ? "w" : res === "L" ? "l" : "x"}">${res}</span>
          <div>
            <div>vs ${esc(m.opponent || "Unknown")}${m.opponentDeck ? ` <span class="muted">· ${esc(m.opponentDeck)}</span>` : ""}</div>
            <div class="muted small">${fmtDate(m.date)}${t ? " · " + esc(t.name) : ""}</div>
            <div class="game-line">${byMatch.get(m).map((g) => `<span class="game-tag game-tag--${g.winner === "me" ? "w" : "l"}">${g.winner === "me" ? "W" : "L"} · ${esc(finishLabel(g.finish))}</span>`).join("")}</div>
          </div>
        </li>`;
      }).join("")}
    </ul>
    ${matches.length > 15 ? `<p class="muted small">Showing the 15 most recent of ${matches.length} matches.</p>` : ""}
  `;
  modal.open(name, box);
}

function monthLabel(k) {
  const [y, m] = k.split("-");
  const d = new Date(Number(y), Number(m) - 1, 1);
  return isNaN(d) ? k : d.toLocaleDateString(undefined, { month: "short", year: "2-digit" });
}

// `rowKey` (optional) makes each row clickable, tagged with data-bey="<key>".
function recordTable(title, rows, col, rowKey) {
  if (!rows.length) return "";
  return `<section class="panel">
    <h2>${esc(title)}</h2>
    ${rowKey ? `<p class="muted small">Tap a bey for its full stats.</p>` : ""}
    <div class="table-wrap"><table class="data-table">
      <thead><tr><th>${esc(col)}</th><th>Record</th><th>Win rate</th></tr></thead>
      <tbody>${rows.map((r) => `<tr${rowKey ? ` class="is-clickable" data-bey="${esc(rowKey(r))}" role="button" tabindex="0"` : ""}>
        <td>${esc(r.name)}${rowKey ? ` <span class="row-chevron" aria-hidden="true">›</span>` : ""}</td>
        <td>${r.w}–${r.l}</td>
        <td><div class="mini-bar"><span style="width:${Math.round(r.rate * 100)}%"></span></div> ${Math.round(r.rate * 100)}%</td>
      </tr>`).join("")}</tbody>
    </table></div>
  </section>`;
}

// ---------------------------------------------------------------------------
// Share stats card — a generated PNG, shared via the OS share sheet
// (navigator.share, which is what reaches "every" social app on a phone)
// or downloaded/copied for the rest. No canvas libraries — plain 2D canvas.
// ---------------------------------------------------------------------------
const SHARE_COLORS = {
  bg: "#06080d", panel: "#182234", panel2: "#0c111b", line: "#26344a",
  text: "#eef2f8", muted: "#8a99b0", accent: "#bdec3f", accent2: "#38c6e8",
};

// Resolve after `ms` regardless of whether `promise` has settled, so a slow
// or hung platform API (font loading, canvas export…) can't freeze the UI.
function withTimeout(promise, ms, fallbackValue) {
  return Promise.race([
    promise,
    new Promise((resolve) => setTimeout(() => resolve(fallbackValue), ms)),
  ]);
}

async function ensureShareFontsLoaded() {
  const specs = [
    '700 56px "Chakra Petch"', '700 22px "Chakra Petch"', '700 42px "Chakra Petch"',
    '700 20px "Chakra Petch"', 'italic 700 54px "Chakra Petch"',
    '600 22px "Inter"', '500 22px "Inter"',
  ];
  const load = (async () => {
    try { await Promise.all(specs.map((s) => document.fonts.load(s))); } catch { /* best effort */ }
    try { await document.fonts.ready; } catch { /* ignore */ }
  })();
  await withTimeout(load, 2500, undefined);
}

function loadImageEl(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("image failed to load"));
    img.src = src;
  });
}

function shareSplitGradient(ctx, x0, y0, x1, y1) {
  const g = ctx.createLinearGradient(x0, y0, x1, y1);
  g.addColorStop(0, SHARE_COLORS.accent);
  g.addColorStop(0.46, SHARE_COLORS.accent);
  g.addColorStop(0.54, SHARE_COLORS.accent2);
  g.addColorStop(1, SHARE_COLORS.accent2);
  return g;
}

// angular corner-cut rect path — echoes the app's .notch cards
function shareNotchPath(ctx, x, y, w, h, cut) {
  ctx.beginPath();
  ctx.moveTo(x + cut, y);
  ctx.lineTo(x + w, y);
  ctx.lineTo(x + w, y + h - cut);
  ctx.lineTo(x + w - cut, y + h);
  ctx.lineTo(x, y + h);
  ctx.lineTo(x, y + cut);
  ctx.closePath();
}

function shareTruncate(ctx, text, maxWidth) {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let s = text;
  while (s.length > 1 && ctx.measureText(s + "…").width > maxWidth) s = s.slice(0, -1);
  return s + "…";
}

function shareTile(ctx, x, y, w, h, label, value, sub) {
  shareNotchPath(ctx, x, y, w, h, 14);
  const g = ctx.createLinearGradient(x, y, x, y + h);
  g.addColorStop(0, SHARE_COLORS.panel);
  g.addColorStop(1, SHARE_COLORS.panel2);
  ctx.fillStyle = g;
  ctx.fill();
  ctx.strokeStyle = SHARE_COLORS.line;
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = shareSplitGradient(ctx, x, y, x, y + 40);
  ctx.fillRect(x, y, 4, 40);

  const padX = 28;
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = SHARE_COLORS.muted;
  ctx.font = '700 20px "Chakra Petch"';
  ctx.fillText(shareTruncate(ctx, label, w - padX * 2), x + padX, y + 40);
  ctx.fillStyle = SHARE_COLORS.text;
  ctx.font = 'italic 700 54px "Chakra Petch"';
  ctx.fillText(shareTruncate(ctx, value, w - padX * 2), x + padX, y + 102);
  ctx.fillStyle = SHARE_COLORS.muted;
  ctx.font = '500 22px "Inter"';
  ctx.fillText(shareTruncate(ctx, sub, w - padX * 2), x + padX, y + 136);
}

/** Render the stats card to a fresh 1080x1080 canvas. */
async function drawShareCard(data, avatarSrc) {
  const SIZE = 1080, PAD = 64;
  const canvas = document.createElement("canvas");
  canvas.width = SIZE;
  canvas.height = SIZE;
  const ctx = canvas.getContext("2d");
  await ensureShareFontsLoaded();

  ctx.fillStyle = SHARE_COLORS.bg;
  ctx.fillRect(0, 0, SIZE, SIZE);
  let g = ctx.createRadialGradient(160, 60, 0, 160, 60, 640);
  g.addColorStop(0, "rgba(189,236,63,.10)");
  g.addColorStop(1, "rgba(189,236,63,0)");
  ctx.fillStyle = g; ctx.fillRect(0, 0, SIZE, SIZE);
  g = ctx.createRadialGradient(SIZE - 120, 20, 0, SIZE - 120, 20, 640);
  g.addColorStop(0, "rgba(56,198,232,.13)");
  g.addColorStop(1, "rgba(56,198,232,0)");
  ctx.fillStyle = g; ctx.fillRect(0, 0, SIZE, SIZE);

  ctx.save();
  ctx.globalAlpha = 0.05;
  ctx.fillStyle = "#ffffff";
  ctx.font = '700 640px "Chakra Petch"';
  ctx.textAlign = "left"; ctx.textBaseline = "alphabetic";
  ctx.fillText("X", SIZE - 420, SIZE + 140);
  ctx.restore();

  // header: avatar + name + meta, brand mark top-right
  const avatarSize = 108;
  let headX = PAD;
  ctx.save();
  ctx.beginPath();
  ctx.arc(PAD + avatarSize / 2, PAD + avatarSize / 2, avatarSize / 2, 0, Math.PI * 2);
  ctx.closePath();
  ctx.clip();
  let drewPhoto = false;
  if (avatarSrc) {
    try {
      const img = await loadImageEl(avatarSrc);
      ctx.drawImage(img, PAD, PAD, avatarSize, avatarSize);
      drewPhoto = true;
    } catch { /* fall through to initials */ }
  }
  if (!drewPhoto) {
    ctx.fillStyle = shareSplitGradient(ctx, PAD, PAD, PAD + avatarSize, PAD + avatarSize);
    ctx.fillRect(PAD, PAD, avatarSize, avatarSize);
    ctx.fillStyle = "#06080d";
    ctx.font = '700 40px "Chakra Petch"';
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    const ini = (data.name || "?").trim().split(/\s+/).map((w) => w[0]).filter(Boolean).slice(0, 2).join("").toUpperCase() || "?";
    ctx.fillText(ini, PAD + avatarSize / 2, PAD + avatarSize / 2 + 3);
  }
  ctx.restore();
  headX = PAD + avatarSize + 28;

  ctx.textAlign = "left"; ctx.textBaseline = "alphabetic";
  ctx.fillStyle = SHARE_COLORS.text;
  ctx.font = '700 50px "Chakra Petch"';
  ctx.fillText(shareTruncate(ctx, (data.name || "Blader").toUpperCase(), SIZE - headX - PAD - 260), headX, PAD + 48);

  const metaParts = [data.team ? (data.team.tag ? `[${data.team.tag}] ${data.team.name}` : data.team.name) : "", data.region].filter(Boolean);
  if (metaParts.length) {
    ctx.fillStyle = SHARE_COLORS.muted;
    ctx.font = '600 24px "Inter"';
    ctx.fillText(shareTruncate(ctx, metaParts.join("   ·   "), SIZE - headX - PAD), headX, PAD + 86);
  }

  ctx.textAlign = "right";
  ctx.fillStyle = SHARE_COLORS.muted;
  ctx.font = '700 22px "Chakra Petch"';
  ctx.fillText("BEYBLADE X", SIZE - PAD, PAD + 16);
  ctx.fillStyle = SHARE_COLORS.accent2;
  ctx.fillText("JOURNEY", SIZE - PAD, PAD + 42);
  ctx.textAlign = "left";

  const divY = PAD + avatarSize + 26;
  ctx.fillStyle = shareSplitGradient(ctx, PAD, divY, SIZE - PAD, divY);
  ctx.fillRect(PAD, divY, SIZE - PAD * 2, 3);

  // 3x2 stat grid
  const tiles = [
    { label: "MATCH WIN RATE", value: Math.round(data.matches.rate * 100) + "%", sub: `${data.matches.wins}W – ${data.matches.losses}L` },
    { label: "GAME WIN RATE", value: Math.round(data.games.rate * 100) + "%", sub: `${data.games.w}W – ${data.games.l}L games` },
  ];
  tiles.push(data.bestPlacement
    ? { label: "BEST FINISH", value: ordinal(data.bestPlacement), sub: `${data.tournaments} tournament${data.tournaments === 1 ? "" : "s"}` }
    : { label: "TOURNAMENTS", value: String(data.tournaments), sub: data.tournaments ? "logged" : "none yet" });
  tiles.push({ label: "ACHIEVEMENTS", value: `${data.achv.done}/${data.achv.total}`, sub: "badges unlocked" });
  tiles.push(data.streak
    ? { label: "CURRENT STREAK", value: `${data.streak.current}${data.streak.type === "win" ? "W" : "L"}`, sub: data.streak.type === "win" ? "win streak" : "loss streak" }
    : { label: "CURRENT STREAK", value: "—", sub: "no matches yet" });
  tiles.push(data.topDeck
    ? { label: "TOP DECK", value: data.topDeck.name, sub: `${data.topDeck.w}-${data.topDeck.l} record` }
    : { label: "DECKS BUILT", value: String(data.decksCount), sub: data.decksCount ? "in your binder" : "none yet" });

  const gridY = divY + 44, gap = 24;
  const tileW = (SIZE - PAD * 2 - gap) / 2, tileH = 168;
  tiles.forEach((t, i) => {
    const col = i % 2, row = Math.floor(i / 2);
    shareTile(ctx, PAD + col * (tileW + gap), gridY + row * (tileH + gap), tileW, tileH, t.label, t.value, t.sub);
  });

  // footer
  const footY = SIZE - 56;
  ctx.strokeStyle = SHARE_COLORS.line;
  ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(PAD, footY - 34); ctx.lineTo(SIZE - PAD, footY - 34); ctx.stroke();
  ctx.font = '600 22px "Inter"';
  ctx.fillStyle = SHARE_COLORS.muted;
  const prefix = "Track your Beyblade X journey free — ";
  ctx.fillText(prefix, PAD, footY);
  const prefixW = ctx.measureText(prefix).width;
  ctx.font = '600 22px "Inter"';
  ctx.fillStyle = SHARE_COLORS.accent;
  const urlText = location.host + (location.pathname === "/" ? "" : location.pathname.replace(/\/$/, ""));
  ctx.fillText(shareTruncate(ctx, urlText, SIZE - PAD - (PAD + prefixW)), PAD + prefixW, footY);

  return canvas;
}

// Preview + Share / Download / Copy / social links for a generated PNG.
function presentShareImage(box, { blob, fileName, text, shareUrl, shareTitle, alt }) {
  const file = new File([blob], fileName, { type: "image/png" });
  const objectUrl = URL.createObjectURL(blob);
  const canNativeShare = !!navigator.share;
  const canCopyImage = !!(navigator.clipboard && window.ClipboardItem);

  const download = () => {
    const a = document.createElement("a");
    a.href = objectUrl;
    a.download = fileName;
    document.body.append(a);
    a.click();
    a.remove();
  };

  // Instagram and TikTok don't accept posts from a web page at all — the
  // OS share sheet (Share… below, on a phone with the app installed) is
  // the only direct route; otherwise it's download-then-post-from-gallery.
  box.innerHTML = `
    <div class="share-card-preview"><img src="${objectUrl}" alt="${esc(alt)}" /></div>
    <div class="share-card-actions">
      ${canNativeShare ? `<button class="btn btn-primary" id="sc-share">Share…</button>` : ""}
      <button class="btn ${canNativeShare ? "btn-ghost" : "btn-primary"}" id="sc-download">Download image</button>
      <button class="btn btn-ghost" id="sc-copy"${canCopyImage ? "" : ` disabled title="Copying images isn't supported in this browser"`}>Copy image</button>
    </div>
    <div class="share-card-links">
      <p class="muted small">Share directly:</p>
      <div class="share-card-chips">
        <a class="btn-link" target="_blank" rel="noopener" href="https://twitter.com/intent/tweet?text=${encodeURIComponent(text)}&url=${encodeURIComponent(shareUrl)}">X / Twitter</a>
        <a class="btn-link" target="_blank" rel="noopener" href="https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(shareUrl)}">Facebook</a>
        <a class="btn-link" target="_blank" rel="noopener" href="https://api.whatsapp.com/send?text=${encodeURIComponent(text + " " + shareUrl)}">WhatsApp</a>
        <a class="btn-link" target="_blank" rel="noopener" href="https://www.reddit.com/submit?url=${encodeURIComponent(shareUrl)}&title=${encodeURIComponent(text)}">Reddit</a>
        <button type="button" class="btn-link" id="sc-ig">Instagram</button>
        <button type="button" class="btn-link" id="sc-tt">TikTok</button>
      </div>
      <p class="muted small">Instagram and TikTok don't accept posts from a web page — <b>Share…</b> opens them directly if you're on your phone with the app installed; otherwise Instagram/TikTok above downloads the image so you can post it from your gallery.</p>
    </div>
  `;

  box.querySelector("#sc-download").addEventListener("click", download);
  box.querySelector("#sc-ig").addEventListener("click", () => { download(); toast("Image downloaded — open Instagram and post it from your gallery."); });
  box.querySelector("#sc-tt").addEventListener("click", () => { download(); toast("Image downloaded — open TikTok and post it from your gallery."); });

  const copyBtn = box.querySelector("#sc-copy");
  if (canCopyImage) {
    copyBtn.addEventListener("click", () => runBtn(copyBtn, "Copying…", async () => {
      await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
      toast("Image copied — paste it anywhere.");
    }));
  }

  const shareBtn = box.querySelector("#sc-share");
  if (shareBtn) {
    shareBtn.addEventListener("click", () => runBtn(shareBtn, "Sharing…", async () => {
      let canFiles = false;
      try { canFiles = !!(navigator.canShare && navigator.canShare({ files: [file] })); } catch { canFiles = false; }
      try {
        if (canFiles) {
          await navigator.share({ files: [file], title: shareTitle, text });
        } else {
          download();
          await navigator.share({ title: shareTitle, text, url: shareUrl });
          toast("Image downloaded — attach it in the share sheet if it doesn't already have one.");
        }
      } catch (err) {
        if (err && err.name === "AbortError") return; // user closed the sheet — not an error
        console.error(err);
        toast(`Couldn't open the share sheet${err && err.message ? ": " + err.message : ""}. Try Download or Copy instead.`, "err");
      }
    }));
  }
}

async function shareStatsCard() {
  const box = document.createElement("div");
  box.className = "share-card-modal";
  box.innerHTML = `<p class="muted">Building your card…</p>`;
  modal.open("Share your stats", box);

  try {
    const data = sharecard.buildCardData({
      matches: state.matches, tournaments: state.tournaments, decks: state.decks,
      achv: state.achv, profile: state.profile, team: state.team,
    });

    const canvas = await withTimeout(drawShareCard(data, state.profile.photo || ""), 8000, null);
    if (!canvas) throw new Error("Timed out building the card");
    const blob = await withTimeout(
      new Promise((resolve) => canvas.toBlob(resolve, "image/png")), 5000, null
    );
    if (!blob) throw new Error("Couldn't export the card as an image");

    presentShareImage(box, {
      blob,
      fileName: `beyblade-x-stats-${today()}.png`,
      text: sharecard.shareText(data),
      shareUrl: location.origin + location.pathname,
      shareTitle: "My Beyblade X Journey",
      alt: "Your Beyblade X stats card",
    });
  } catch (err) {
    console.error(err);
    box.innerHTML = `<p class="form-error">Couldn't build the card (${esc(err.message || "unknown error")}). Try again, or use Export my data instead.</p>`;
  }
}

// ---------------------------------------------------------------------------
// Tournaments
// ---------------------------------------------------------------------------
let tournamentQuery = "";

function renderTournaments(main) {
  const all = [...state.tournaments].sort((a, b) => (b.date || "").localeCompare(a.date || ""));
  const q = tournamentQuery.trim().toLowerCase();
  const rows = q
    ? all.filter((t) => `${t.name || ""} ${t.location || ""} ${t.format || ""} ${t.notes || ""}`.toLowerCase().includes(q))
    : all;
  main.innerHTML = `
    <div class="view-head">
      <h1>Tournaments</h1>
      <div class="head-actions">
        <button type="button" class="btn btn-ghost" id="find-public-events">Find public events</button>
        <button class="btn btn-ghost" id="import-challonge" data-i18n="challongeImportTitle" lang="${currentLanguage()}">${localizedText("challongeImportTitle")}</button>
        <button class="btn btn-primary" id="add-tournament">+ Add tournament</button>
      </div>
    </div>
    <div class="filter-bar">
      <input id="tq" aria-label="Search tournaments" placeholder="Search tournaments" value="${esc(tournamentQuery)}" />
      ${q ? `<button class="btn-link" id="tq-clear">clear</button>` : ""}
    </div>
    <section class="panel" aria-labelledby="hosted-tournaments-heading">
      <h2 id="hosted-tournaments-heading">Hosted tournaments</h2>
      <div id="hosted-tournament-list"></div>
    </section>
    <section class="panel" aria-labelledby="joined-tournaments-heading">
      <h2 id="joined-tournaments-heading">Joined tournaments</h2>
      <div id="joined-tournament-list"></div>
    </section>
    <section aria-labelledby="logged-tournaments-heading">
      <h2 id="logged-tournaments-heading">Logged tournaments</h2>
    ${all.length === 0 ? `<div class="empty">No logged tournaments yet.</div>`
      : rows.length === 0 ? `<div class="empty">No tournaments match that search.</div>` : `
    <div class="card-list">
      ${rows.map((t) => {
        const mCount = state.matches.filter((m) => m.tournamentId === t.id).length;
        return `<article class="card">
          <div class="card-main">
            <h3>${esc(t.name || "Untitled tournament")}</h3>
            <p class="muted">${fmtDate(t.date)}${t.location ? " · " + esc(t.location) : ""}${t.format ? " · " + esc(t.format) : ""}</p>
            <div class="chips">
              ${t.placement ? `<span class="chip chip--accent">${esc(ordinalMaybe(t.placement))}</span>` : ""}
              ${t.wins != null || t.losses != null ? `<span class="chip">${Number(t.wins || 0)}–${Number(t.losses || 0)}</span>` : ""}
              <span class="chip">${mCount} match${mCount === 1 ? "" : "es"}</span>
            </div>
            ${t.notes ? `<p class="card-notes">${esc(t.notes)}</p>` : ""}
          </div>
          <div class="card-actions">
            <button class="btn btn-ghost btn-sm" data-edit="${t.id}">Edit</button>
            <button class="btn btn-ghost btn-sm danger" data-del="${t.id}">Delete</button>
          </div>
        </article>`;
      }).join("")}
    </div>`}
    </section>
  `;
  const stopHosted = mountHostedTournamentList(
    $("#hosted-tournament-list", main), q, (id) => switchView("hosted", id)
  );
  const stopJoined = mountJoinedTournamentList(
    $("#joined-tournament-list", main), q, (code) => openPlayerLineup(modal, tournamentDecks(), code),
    (code, name) => openEventChat(modal, code, name),
    (code, name) => openOwnPayment(modal, code, name)
  );
  stopTournamentLists = () => { stopHosted(); stopJoined(); };
  const findEvents = $("#find-public-events", main);
  setLocalizedText(findEvents, "findEvents");
  findEvents.onclick = () => openPublicEvents(modal, (code) => openJoinTournament(modal, code));
  $("#add-tournament").addEventListener("click", () => tournamentForm());
  $("#import-challonge").addEventListener("click", () => challongeImport());
  $$("[data-edit]", main).forEach((b) =>
    b.addEventListener("click", () => tournamentForm(state.tournaments.find((t) => t.id === b.dataset.edit)))
  );
  $$("[data-del]", main).forEach((b) =>
    b.addEventListener("click", () => confirmDelete("tournaments", b.dataset.del, "tournament"))
  );
  const tq = $("#tq");
  if (tq) tq.addEventListener("input", debounce((e) => {
    tournamentQuery = e.target.value; render();
    const el = $("#tq"); if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
  }, 200));
  const tqc = $("#tq-clear");
  if (tqc) tqc.addEventListener("click", () => { tournamentQuery = ""; render(); });
}

function ordinalMaybe(p) {
  const n = Number(p);
  return Number.isFinite(n) && n > 0 ? ordinal(n) : p;
}

function tournamentForm(existing) {
  const { form, values } = buildForm([
    { name: "name", label: "Tournament name", required: true, placeholder: "Local Store Challenge #4" },
    { name: "date", label: "Date", type: "date", default: today() },
    { name: "location", label: "Location", placeholder: "Hobby shop, city…" },
    { name: "format", label: "Format", type: "select", options: [
      "Swiss", "Single elimination", "Double elimination", "Round robin", "Swiss + Top cut", "Other",
    ].map((v) => ({ value: v, label: v })) },
    { name: "placement", label: "Final placement (number)", type: "number", min: 1, placeholder: "1" },
    { name: "wins", label: "Wins", type: "number", min: 0 },
    { name: "losses", label: "Losses", type: "number", min: 0 },
    { name: "notes", label: "Notes", type: "textarea", placeholder: "What worked, what to change…" },
  ], existing || {});

  bindSubmit(form, async () => {
    const v = values();
    const data = {
      name: v.name.trim(),
      date: v.date || "",
      location: v.location.trim(),
      format: v.format,
      placement: v.placement === "" ? null : Number(v.placement),
      wins: v.wins === "" ? null : Number(v.wins),
      losses: v.losses === "" ? null : Number(v.losses),
      notes: v.notes.trim(),
    };
    await save("tournaments", existing, data);
  });
  modal.open(existing ? "Edit tournament" : "Add tournament", form);
}

const CHALLONGE_FORMAT_LABEL = {
  "single elimination": ["Single elimination", "challongeFormatSingleElimination"],
  "double elimination": ["Double elimination", "challongeFormatDoubleElimination"],
  "round robin": ["Round robin", "challongeFormatRoundRobin"],
  "swiss": ["Swiss", "challongeFormatSwiss"],
};

// Pull a tournament + this player's matches in from Challonge. A direct
// cross-origin fetch is tried first; Challonge's API doesn't send CORS
// headers on the real response (only on the preflight), so browsers block
// it in practice — the fallback has the user open the same URL themselves
// (a normal navigation, not subject to CORS) and upload what they save.
async function challongeImport() {
  const box = document.createElement("div");
  box.className = "challonge-import entry-form";
  box.lang = currentLanguage();
  const tr = (key, value) => localizedText(key, value, box.lang);
  modal.open(tr("challongeImportTitle"), box);
  let tournamentLink = "";

  const showError = (msg) => {
    const err = box.querySelector("#ch-error");
    if (!err) return;
    err.textContent = msg;
    err.hidden = false;
  };

  const openPayload = (raw, goBack = stepLink) => {
    let normalized = null;
    try { normalized = challonge.normalizeTournament(raw); } catch { /* stays null */ }
    if (!normalized || !normalized.participants.length) {
      showError(tr("challongeNoParticipants"));
      return false;
    }
    stepPick(normalized, goBack);
    return true;
  };

  const stepLink = () => {
    box.innerHTML = `
      <form id="ch-link-form">
      <p class="muted">${tr("challongeLinkHelp")}</p>
      <label class="field"><span>${tr("challongeLinkLabel")}</span><input id="ch-url" aria-describedby="ch-error" placeholder="https://challonge.com/abc123" autocomplete="off" /></label>
      <label class="field"><span><span id="ch-key-label">${tr("challongeKeyLabel")}</span> <span class="muted" id="ch-key-help">— ${tr("challongeKeyHelp")}</span></span><input id="ch-key" aria-labelledby="ch-key-label" aria-describedby="ch-key-help ch-error" type="password" placeholder="${tr("challongeOptional")}" autocomplete="off" /></label>
      <p id="ch-error" class="form-error" role="alert" hidden></p>
      <div class="form-actions">
        <button type="button" class="btn btn-ghost" data-cancel>${tr("challongeCancel")}</button>
        <button type="button" class="btn btn-ghost" id="ch-upload">${tr("challongeUploadSaved")}</button>
        <button type="submit" class="btn btn-primary" id="ch-fetch">${tr("challongeFetch")}</button>
      </div>
      </form>`;
    const linkInput = box.querySelector("#ch-url");
    linkInput.value = tournamentLink;
    const error = box.querySelector("#ch-error");
    const keyInput = box.querySelector("#ch-key");
    const showFieldError = (field, message) => {
      showError(message);
      field.setAttribute("aria-invalid", "true");
      field.focus();
    };
    keyInput.addEventListener("input", () => {
      if (!keyInput.hasAttribute("aria-invalid")) return;
      keyInput.removeAttribute("aria-invalid");
      error.hidden = true;
      error.textContent = "";
    });
    linkInput.addEventListener("input", () => {
      tournamentLink = linkInput.value;
      if (!linkInput.hasAttribute("aria-invalid")) return;
      linkInput.removeAttribute("aria-invalid");
      error.hidden = true;
      error.textContent = "";
    });
    box.querySelector("[data-cancel]").addEventListener("click", modal.close);
    box.querySelector("#ch-upload").addEventListener("click", () => stepFile());
    const button = box.querySelector("#ch-fetch");
    box.querySelector("#ch-link-form").addEventListener("submit", (e) => {
      e.preventDefault();
      if (button.disabled) return;
      error.hidden = true;
      error.textContent = "";
      keyInput.removeAttribute("aria-invalid");
      linkInput.removeAttribute("aria-invalid");
      runBtn(button, tr("challongeFetching"), async () => {
        const id = challonge.parseChallongeInput(linkInput.value);
        if (!id) {
          showFieldError(linkInput, tr("challongeInputRequired"));
          return;
        }
        const key = keyInput.value.trim();
        const url = challonge.apiUrl(id, key);
        let res;
        try {
          res = await fetch(url, { mode: "cors" });
        } catch {
          if (button.isConnected) stepFile(url);
          return;
        }
        if (!button.isConnected) return;
        if (!res.ok) {
          if (res.status === 401) showFieldError(keyInput, tr("challongePrivateTournament"));
          else if (res.status === 404) showFieldError(linkInput, tr("challongeNotFound"));
          else if (res.status === 429) showError(tr("challongeRateLimited"));
          else showError(tr("challongeHttpError", res.status));
          return;
        }
        let raw;
        try {
          raw = await res.json();
        } catch {
          if (button.isConnected) showError(tr("challongeInvalidResponse"));
          return;
        }
        if (button.isConnected) openPayload(raw);
      });
    });
  };

  const stepFile = (url) => {
    box.innerHTML = `
      ${url ? `<p class="muted">${tr("challongeFileFallback")}</p>
      <ol class="ch-steps">
        <li><a href="${esc(url)}" target="_blank" rel="noopener">${tr("challongeOpenData")}</a> ${tr("challongeNewTab")}</li>
        <li>${tr("challongeSaveData")}</li>
        <li>${tr("challongeUseFile")}</li>
      </ol>` : ""}
      <label class="field"><span>${tr("challongeSavedFile")}</span><input type="file" id="ch-file" aria-describedby="ch-error" accept="application/json,.json" /></label>
      <p id="ch-error" class="form-error" role="alert" hidden></p>
      <div class="form-actions"><button type="button" class="btn btn-ghost" id="ch-back">${tr("challongeBack")}</button></div>`;
    box.querySelector("#ch-back").addEventListener("click", stepLink);
    box.querySelector("#ch-file").focus();
    box.querySelector("#ch-file").addEventListener("change", async (e) => {
      const input = e.currentTarget;
      const file = input.files[0];
      if (!file) return;
      input.removeAttribute("aria-invalid");
      const error = box.querySelector("#ch-error");
      error.hidden = true;
      error.textContent = "";
      input.disabled = true;
      try {
        const raw = JSON.parse(await file.text());
        if (input.isConnected && !openPayload(raw, () => stepFile(url))) {
          input.setAttribute("aria-invalid", "true");
        }
      } catch {
        if (input.isConnected) {
          input.setAttribute("aria-invalid", "true");
          showError(tr("challongeInvalidFile"));
        }
      } finally {
        input.value = "";
        input.disabled = false;
        if (input.isConnected && input.hasAttribute("aria-invalid")) input.focus();
      }
    });
  };

  const stepPick = (normalized, goBack, selectedPlayer = "", searchQuery = "") => {
    const sorted = [...normalized.participants].sort((a, b) => a.name.localeCompare(b.name));
    box.innerHTML = `
      <p><b>${esc(normalized.name)}</b>${normalized.completedAt ? ` <span class="muted">· ${fmtDate(String(normalized.completedAt).slice(0, 10), box.lang)}</span>` : ""}</p>
      <label class="field"><span>${tr("challongeFindPlayer")}</span><input type="search" id="ch-player-search"></label>
      <p class="muted" data-player-search-empty role="status" hidden>${tr("challongeNoMatchingPlayers")}</p>
      <label class="field"><span>${tr("challongePickPlayer")}</span>
        <select id="ch-me" aria-describedby="ch-error">
          <option value="">${tr("challongeSelectName")}</option>
          ${sorted.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}${p.finalRank ? ` — ${esc(tr("challongePlacement", p.finalRank))}` : ""}</option>`).join("")}
        </select>
      </label>
      <p id="ch-error" class="form-error" hidden></p>
      <div class="form-actions">
        <button type="button" class="btn btn-ghost" id="ch-back">${tr("challongeBack")}</button>
        <button type="button" class="btn btn-primary" id="ch-next">${tr("challongeContinue")}</button>
      </div>`;
    box.querySelector("#ch-back").addEventListener("click", goBack);
    const participant = box.querySelector("#ch-me");
    participant.value = selectedPlayer;
    const search = box.querySelector("#ch-player-search");
    const empty = box.querySelector("[data-player-search-empty]");
    const [placeholder, ...options] = participant.options;
    const names = sorted.map(({ name }) => normalizeEventSearch(name));
    const filterParticipants = () => {
      const terms = normalizeEventSearch(search.value).match(/\S+/g) ?? [];
      const matches = options.filter((_, index) => terms.every((term) => names[index].includes(term)));
      const previous = participant.value;
      participant.replaceChildren(placeholder, ...matches);
      participant.value = matches.some((option) => option.value === previous) ? previous : "";
      empty.hidden = Boolean(matches.length);
    };
    search.value = searchQuery;
    filterParticipants();
    search.addEventListener("input", filterParticipants);
    const error = box.querySelector("#ch-error");
    participant.addEventListener("change", () => {
      if (!participant.value) return;
      error.hidden = true;
      error.textContent = "";
      participant.removeAttribute("aria-invalid");
    });
    const initialField = selectedPlayer ? participant : search;
    initialField.focus();
    box.querySelector("#ch-next").addEventListener("click", () => {
      const pid = participant.value;
      if (!pid) {
        showError(tr("challongePickRequired"));
        participant.setAttribute("aria-invalid", "true");
        participant.focus();
        return;
      }
      stepPreview(normalized, pid, search.value, goBack);
    });
  };

  const stepPreview = (normalized, pid, searchQuery, goBack) => {
    const plan = challonge.buildImportPlan(normalized, pid);
    const format = Object.hasOwn(CHALLONGE_FORMAT_LABEL, plan.tournament.format)
      ? CHALLONGE_FORMAT_LABEL[plan.tournament.format] : null;
    if (format) plan.tournament.format = format[0];
    const previewFormat = format ? tr(format[1]) : plan.tournament.format;
    const t = plan.tournament;
    const player = normalized.participants.find(({ id }) => String(id) === pid);
    box.innerHTML = `
      <p tabindex="-1" id="ch-preview-summary"><b>${esc(t.name)}</b> · ${esc(player.name)}</p>
      <p class="muted">${fmtDate(t.date, box.lang)}${t.placement ? " · " + esc(tr("challongePlacement", t.placement)) : ""} · ${tr("challongeWinLossRecord", t.wins).replace("{losses}", String(t.losses))}${previewFormat ? " · " + esc(previewFormat) : ""}</p>
      ${plan.matches.length ? `<p class="muted">${tr("challongePreviewCount", plan.matches.length)}</p>
      <ul class="ch-match-list">
        ${plan.matches.map((m) => `<li><span class="pill pill--${m.result === "W" ? "w" : "l"}">${tr(m.result === "W" ? "challongeMatchWon" : "challongeMatchLost")}</span> ${tr("challongeVersus")} ${esc(m.opponent)}${m.date ? ` <span class="muted">· ${fmtDate(m.date, box.lang)}</span>` : ""}${m.notes ? ` <span class="muted">(${esc(m.notes.replace("Challonge score: ", ""))})</span>` : ""}</li>`).join("")}
      </ul>` : `<p class="muted">${tr("challongeNoMatches")}</p>`}
      <p id="ch-error" class="form-error" role="alert" tabindex="-1" hidden></p>
      <div class="form-actions">
        <button type="button" class="btn btn-ghost" id="ch-back">${tr("challongeBack")}</button>
        <button type="button" class="btn btn-primary" id="ch-import">${tr(plan.matches.length ? "challongeImport" : "challongeImportTournamentOnly")}</button>
      </div>`;
    box.querySelector("#ch-preview-summary").focus();
    const error = box.querySelector("#ch-error");
    let tournamentId;
    let matchesSaved = false;
    const back = box.querySelector("#ch-back");
    back.addEventListener("click", () => stepPick(normalized, goBack, pid, searchQuery));
    const importButton = box.querySelector("#ch-import");
    importButton.addEventListener("click", async () => {
      const progress = matchesSaved ? "challongeRefreshingImport"
        : tournamentId ? "challongeSavingMatches" : "challongeImporting";
      await runBtn(importButton, tr(progress), async () => {
        back.disabled = true;
        error.hidden = true;
        error.textContent = "";
        try {
          tournamentId ??= await store.create("tournaments", plan.tournament);
          if (!matchesSaved && plan.matches.length) {
            await store.createMany("matches", plan.matches.map((m) => ({ ...m, tournamentId })));
          }
          matchesSaved = true;
          await refresh();
          if (box.isConnected) {
            modal.close();
            render();
          }
          toast(tr("challongeImported", plan.matches.length).replace("{event}", () => plan.tournament.name));
        } catch (err) {
          if (!box.isConnected) throw err;
          console.error(err);
          const message = matchesSaved ? "challongeImportRefreshFailed"
            : tournamentId ? "challongeMatchSaveFailed" : "challongeImportSaveFailed";
          showError(tr(message));
        } finally {
          back.disabled = false;
        }
      });
      if (importButton.isConnected && !error.hidden) {
        if (matchesSaved) importButton.textContent = tr("challongeRetryImportRefresh");
        else if (tournamentId) importButton.textContent = tr("challongeRetryMatchSave");
        error.focus();
      }
    });
  };

  stepLink();
}

// ---------------------------------------------------------------------------
// Matches
// ---------------------------------------------------------------------------
const matchFilter = { q: "", result: "", deck: "" };

function renderMatches(main) {
  const all = [...state.matches].sort((a, b) => (b.date || "").localeCompare(a.date || ""));
  const decks = [...new Set(all.map((m) => m.myDeck).filter(Boolean))];
  const f = matchFilter;
  const q = f.q.trim().toLowerCase();
  const rows = all.filter((m) => {
    if (f.result && matchResult(m) !== f.result) return false;
    if (f.deck && (m.myDeck || "") !== f.deck) return false;
    if (q) {
      const hay = `${m.opponent || ""} ${m.opponentDeck || ""} ${m.notes || ""}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
  const last = all[0];

  main.innerHTML = `
    <div class="view-head">
      <h1>Matches</h1>
      <div class="head-actions">
        ${last ? `<button class="btn btn-ghost" id="repeat-match">Repeat last</button>` : ""}
        <button class="btn btn-ghost" id="live-score">⚡ Score live</button>
        <button class="btn btn-primary" id="add-match">+ Log match</button>
      </div>
    </div>
    ${all.length === 0 ? "" : `
    <div class="filter-bar">
      <input id="mf-q" placeholder="Search opponent / deck / notes" value="${esc(f.q)}" />
      <select id="mf-result">
        <option value="">All results</option>
        <option value="W"${f.result === "W" ? " selected" : ""}>Wins</option>
        <option value="L"${f.result === "L" ? " selected" : ""}>Losses</option>
      </select>
      ${decks.length ? `<select id="mf-deck">
        <option value="">All decks</option>
        ${decks.map((d) => `<option value="${esc(d)}"${f.deck === d ? " selected" : ""}>${esc(d)}</option>`).join("")}
      </select>` : ""}
      ${(f.q || f.result || f.deck) ? `<button class="btn-link" id="mf-clear">clear</button>` : ""}
    </div>`}
    ${all.length === 0 ? `<div class="empty">No matches logged yet.</div>`
      : rows.length === 0 ? `<div class="empty">No matches match that filter.</div>` : `
    <p class="muted small">${rows.length} of ${all.length} match${all.length === 1 ? "" : "es"}</p>
    <div class="card-list">
      ${rows.map((m) => {
        const res = matchResult(m);
        const { mine, opp } = matchScore(m);
        const tourney = state.tournaments.find((t) => t.id === m.tournamentId);
        return `<article class="card">
          <div class="card-main">
            <div class="match-top">
              <span class="result-badge result-badge--${res === "W" ? "w" : res === "L" ? "l" : "x"}">${res}</span>
              <h3>vs ${esc(m.opponent || "Unknown")}</h3>
              ${(mine || opp) ? `<span class="score">${mine}–${opp}</span>` : ""}
            </div>
            <p class="muted">${fmtDate(m.date)}${tourney ? " · " + esc(tourney.name) : ""}${m.myDeck ? " · " + esc(m.myDeck) : ""}${m.opponentDeck ? " vs " + esc(m.opponentDeck) : ""}</p>
            ${(m.games || []).length ? `<div class="game-line">
              ${m.games.map((g) => `<span class="game-tag game-tag--${g.winner === "me" ? "w" : "l"}">${g.winner === "me" ? "W" : "L"} · ${esc(finishLabel(g.finish))}</span>`).join("")}
            </div>` : ""}
            ${m.notes ? `<p class="card-notes">${esc(m.notes)}</p>` : ""}
          </div>
          <div class="card-actions">
            <button class="btn btn-ghost btn-sm" data-edit="${m.id}">Edit</button>
            <button class="btn btn-ghost btn-sm danger" data-del="${m.id}">Delete</button>
          </div>
        </article>`;
      }).join("")}
    </div>`}
  `;
  $("#add-match").addEventListener("click", () => matchForm());
  $("#live-score").addEventListener("click", () => liveScoring(last));
  const rep = $("#repeat-match");
  if (rep) rep.addEventListener("click", () => matchForm(null, last));
  $$("[data-edit]", main).forEach((b) =>
    b.addEventListener("click", () => matchForm(state.matches.find((m) => m.id === b.dataset.edit)))
  );
  $$("[data-del]", main).forEach((b) =>
    b.addEventListener("click", () => confirmDelete("matches", b.dataset.del, "match"))
  );

  const rerender = () => { render(); };
  const qEl = $("#mf-q");
  if (qEl) qEl.addEventListener("input", debounce((e) => { matchFilter.q = e.target.value; rerender(); const el = $("#mf-q"); if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } }, 200));
  const rEl = $("#mf-result");
  if (rEl) rEl.addEventListener("change", (e) => { matchFilter.result = e.target.value; rerender(); });
  const dEl = $("#mf-deck");
  if (dEl) dEl.addEventListener("change", (e) => { matchFilter.deck = e.target.value; rerender(); });
  const cEl = $("#mf-clear");
  if (cEl) cEl.addEventListener("click", () => { matchFilter.q = ""; matchFilter.result = ""; matchFilter.deck = ""; rerender(); });
}

function debounce(fn, ms) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

/** A deck's non-empty combo slots, for "which bey did you use this game" pickers. */
function deckComboOptions(deckName) {
  const deck = state.decks.find((d) => d.name === deckName);
  return (deck?.combos || [])
    .map((c, i) => ({ idx: i, combo: c }))
    .filter((o) => o.combo && (o.combo.blade || o.combo.ratchet || o.combo.bit));
}

function comboLabel(c) {
  return [c.blade, c.ratchet, c.bit].filter(Boolean).join(" / ") || "—";
}

function sameCombo(a, b) {
  return !!a && !!b && comboKey(a.blade, a.ratchet, a.bit) === comboKey(b.blade, b.ratchet, b.bit);
}

function matchForm(existing, template) {
  const base = existing || (template
    ? { date: today(), tournamentId: template.tournamentId || null, myDeck: template.myDeck || "" }
    : {});
  const games = structuredClone(existing?.games || []);
  let deckName = base.myDeck || "";

  const deckOptions = [
    { value: "", label: "— none —" },
    ...state.decks.map((d) => ({ value: d.name, label: d.name })),
  ];

  const gamesBox = document.createElement("div");
  gamesBox.className = "games-editor";
  const drawGames = () => {
    const comboOpts = deckComboOptions(deckName);
    gamesBox.innerHTML = `<div class="field"><span>Games</span></div>`;
    games.forEach((g, i) => {
      const row = document.createElement("div");
      row.className = "game-edit-row";
      row.innerHTML = `
        <select data-k="winner">
          <option value="me"${g.winner === "me" ? " selected" : ""}>I won</option>
          <option value="opp"${g.winner === "opp" ? " selected" : ""}>Opponent won</option>
        </select>
        <select data-k="finish">
          ${FINISHES.map((f) => `<option value="${f.key}"${g.finish === f.key ? " selected" : ""}>${f.label} (${f.pts}pt)</option>`).join("")}
        </select>
        ${comboOpts.length ? `<select data-k="combo">
          <option value="">Bey used — skip</option>
          ${comboOpts.map((o) => `<option value="${o.idx}"${sameCombo(g.combo, o.combo) ? " selected" : ""}>${esc(comboLabel(o.combo))}</option>`).join("")}
        </select>` : ""}
        <button type="button" class="btn btn-ghost btn-sm danger" data-rm="${i}">✕</button>`;
      row.querySelector('[data-k="winner"]').addEventListener("change", (e) => (games[i].winner = e.target.value));
      row.querySelector('[data-k="finish"]').addEventListener("change", (e) => (games[i].finish = e.target.value));
      const comboSel = row.querySelector('[data-k="combo"]');
      if (comboSel) comboSel.addEventListener("change", (e) => {
        games[i].combo = e.target.value === "" ? null : { ...comboOpts[Number(e.target.value)].combo };
      });
      row.querySelector("[data-rm]").addEventListener("click", () => { games.splice(i, 1); drawGames(); });
      gamesBox.append(row);
    });
    const add = document.createElement("button");
    add.type = "button";
    add.className = "btn btn-ghost btn-sm";
    add.textContent = "+ Add game";
    add.addEventListener("click", () => { games.push({ winner: "me", finish: "Spin" }); drawGames(); });
    gamesBox.append(add);
    const hint = document.createElement("p");
    hint.className = "muted small";
    hint.textContent = comboOpts.length
      ? "First to 4 points wins. Tag which bey played each game to track its own record in Stats."
      : "First to 4 points wins. Leave empty and set the result manually below. Give your deck combos (Decks tab) to tag which bey played each game.";
    gamesBox.append(hint);
  };
  drawGames();

  const { form, values } = buildForm([
    { name: "date", label: "Date", type: "date", default: today() },
    { name: "tournamentId", label: "Tournament", type: "select", options: [
      { value: "", label: "— none / casual —" },
      ...state.tournaments.map((t) => ({ value: t.id, label: t.name || "Untitled" })),
    ] },
    { name: "opponent", label: "Opponent", required: true, placeholder: "Blader name" },
    { name: "myDeck", label: "My deck", type: "select", options: deckOptions },
    { name: "opponentDeck", label: "Opponent deck (optional)", placeholder: "e.g. Dran Sword" },
    { type: "custom", render: () => gamesBox },
    { name: "result", label: "Result (if no games above)", type: "select", options: [
      { value: "", label: "Auto from games" }, { value: "W", label: "Win" }, { value: "L", label: "Loss" },
    ] },
    { name: "notes", label: "Notes", type: "textarea" },
  ], base);

  form.querySelector('[name="myDeck"]').addEventListener("change", (e) => {
    deckName = e.target.value;
    drawGames();
  });

  bindSubmit(form, async () => {
    const v = values();
    const clean = games.filter((g) => g.winner && g.finish);
    const data = {
      date: v.date || "",
      tournamentId: v.tournamentId || null,
      opponent: v.opponent.trim(),
      myDeck: v.myDeck || "",
      opponentDeck: v.opponentDeck.trim(),
      games: clean.map((g) => ({ winner: g.winner, finish: g.finish, combo: g.combo || null })),
      result: clean.length ? "" : v.result,
      notes: v.notes.trim(),
    };
    await save("matches", existing, data);
  });
  modal.open(existing ? "Edit match" : template ? "Log match (repeat)" : "Log match", form);
}

// ---------------------------------------------------------------------------
// Live scoring — full-screen, big-button, score a match at the table
// ---------------------------------------------------------------------------
const TARGET_POINTS = 4;

function liveScoring(template) {
  const s = {
    opponent: "",
    myDeck: template?.myDeck || "",
    tournamentId: template?.tournamentId || "",
    games: [],
  };

  const root = document.createElement("div");
  root.className = "live";
  document.body.append(root);
  document.body.style.overflow = "hidden";
  const close = () => { root.remove(); document.body.style.overflow = ""; };

  const points = () => {
    let me = 0, opp = 0;
    for (const g of s.games) (g.winner === "me" ? (me += finishPts(g.finish)) : (opp += finishPts(g.finish)));
    return { me, opp };
  };
  const done = () => {
    if (s.forceOpen) return false;
    const p = points();
    return p.me >= TARGET_POINTS || p.opp >= TARGET_POINTS;
  };

  const setup = () => {
    root.innerHTML = `
      <div class="live-inner">
        <div class="live-top"><h2>Score a match</h2><button class="btn btn-ghost btn-sm" data-x>Close</button></div>
        <form class="entry-form" id="live-setup">
          <label class="field"><span>Opponent</span><input id="l-opp" required placeholder="Blader name" autocomplete="off" /></label>
          <label class="field"><span>My deck</span>
            <select id="l-deck">
              <option value="">— none —</option>
              ${state.decks.map((d) => `<option value="${esc(d.name)}"${s.myDeck === d.name ? " selected" : ""}>${esc(d.name)}</option>`).join("")}
            </select>
          </label>
          <label class="field"><span>Tournament</span>
            <select id="l-tourney">
              <option value="">— casual —</option>
              ${state.tournaments.map((t) => `<option value="${esc(t.id)}"${s.tournamentId === t.id ? " selected" : ""}>${esc(t.name || "Untitled")}</option>`).join("")}
            </select>
          </label>
          <div class="form-actions">
            <button type="button" class="btn btn-ghost" data-x>Cancel</button>
            <button class="btn btn-primary">Start scoring</button>
          </div>
        </form>
      </div>`;
    root.querySelectorAll("[data-x]").forEach((b) => b.addEventListener("click", close));
    root.querySelector("#live-setup").addEventListener("submit", (e) => {
      e.preventDefault();
      s.opponent = root.querySelector("#l-opp").value.trim();
      s.myDeck = root.querySelector("#l-deck").value;
      s.tournamentId = root.querySelector("#l-tourney").value;
      board();
    });
  };

  const board = () => {
    const p = points();
    const finished = done();
    const res = p.me === p.opp ? "—" : p.me > p.opp ? "W" : "L";
    root.innerHTML = `
      <div class="live-inner live-board">
        <div class="live-top">
          <span class="muted">${esc(s.opponent || "Opponent")}${s.myDeck ? " · " + esc(s.myDeck) : ""}</span>
          <button class="btn btn-ghost btn-sm" data-x>Close</button>
        </div>

        <div class="live-score">
          <div class="live-side live-side--me"><span>YOU</span><b>${p.me}</b></div>
          <span class="live-dash">–</span>
          <div class="live-side live-side--opp"><span>OPP</span><b>${p.opp}</b></div>
        </div>

        ${finished
          ? `<div class="live-result live-result--${res === "W" ? "w" : "l"}">
              ${res === "W" ? "You win" : res === "L" ? "You lose" : "Tied"} ${p.me}–${p.opp}
             </div>
             <div class="live-actions">
               <button class="btn btn-primary btn-block" data-save>Save match</button>
               <button class="btn btn-ghost btn-block" data-continue>Keep scoring</button>
               <button class="btn btn-ghost btn-block danger" data-x>Discard</button>
             </div>`
          : `<p class="live-hint">First to ${TARGET_POINTS} points. Tap who won each game.</p>
             <div class="live-zones">
               <button class="live-zone live-zone--me" data-win="me">I won a game</button>
               <button class="live-zone live-zone--opp" data-win="opp">Opponent won</button>
             </div>
             ${(p.me >= TARGET_POINTS || p.opp >= TARGET_POINTS) ? `<button class="btn btn-primary btn-block" data-finish>Finish &amp; review</button>` : ""}`}

        ${s.games.length ? `<div class="live-games">
          ${s.games.map((g, i) => `<button class="live-game live-game--${g.winner === "me" ? "me" : "opp"}" data-undo="${i}" title="Tap to remove">
            ${g.winner === "me" ? "You" : "Opp"} · ${esc(finishLabel(g.finish))} +${finishPts(g.finish)}${g.combo?.blade ? " · " + esc(g.combo.blade) : ""}
          </button>`).join("")}
        </div>` : ""}
      </div>`;

    root.querySelectorAll("[data-x]").forEach((b) => b.addEventListener("click", close));
    root.querySelectorAll("[data-win]").forEach((b) =>
      b.addEventListener("click", () => finishPicker(b.dataset.win))
    );
    root.querySelectorAll("[data-undo]").forEach((b) =>
      b.addEventListener("click", () => { s.games.splice(Number(b.dataset.undo), 1); board(); })
    );
    const cont = root.querySelector("[data-continue]");
    if (cont) cont.addEventListener("click", () => { s.forceOpen = true; board(); });
    const fin = root.querySelector("[data-finish]");
    if (fin) fin.addEventListener("click", () => { s.forceOpen = false; board(); });
    const saveBtn = root.querySelector("[data-save]");
    if (saveBtn) saveBtn.addEventListener("click", (e) => runBtn(e.currentTarget, "Saving…", async () => {
      await save_(); close();
    }));
  };

  const finishPicker = (winner) => {
    const sheet = document.createElement("div");
    sheet.className = "live-picker";
    sheet.innerHTML = `
      <div class="live-picker-card">
        <h3>${winner === "me" ? "You won" : "Opponent won"} — how?</h3>
        <div class="live-picker-grid">
          ${FINISHES.map((f) => `<button class="btn btn-ghost" data-f="${f.key}">${f.label}<br><span class="muted">+${f.pts}</span></button>`).join("")}
          <button class="btn btn-ghost danger" data-cancel>Cancel</button>
        </div>
      </div>`;
    root.append(sheet);
    sheet.querySelector("[data-cancel]").addEventListener("click", () => sheet.remove());
    sheet.querySelectorAll("[data-f]").forEach((b) =>
      b.addEventListener("click", () => {
        const finish = b.dataset.f;
        sheet.remove();
        const comboOpts = deckComboOptions(s.myDeck);
        if (comboOpts.length) beyPicker(winner, finish, comboOpts);
        else { s.games.push({ winner, finish }); board(); }
      })
    );
  };

  const beyPicker = (winner, finish, comboOpts) => {
    const sheet = document.createElement("div");
    sheet.className = "live-picker";
    sheet.innerHTML = `
      <div class="live-picker-card">
        <h3>Which bey?</h3>
        <div class="live-picker-grid">
          ${comboOpts.map((o) => `<button class="btn btn-ghost" data-combo="${o.idx}">${esc(o.combo.blade || "Combo " + (o.idx + 1))}</button>`).join("")}
          <button class="btn btn-ghost" data-skip>Skip</button>
        </div>
      </div>`;
    root.append(sheet);
    const push = (combo) => { s.games.push({ winner, finish, combo }); sheet.remove(); board(); };
    sheet.querySelector("[data-skip]").addEventListener("click", () => push(null));
    sheet.querySelectorAll("[data-combo]").forEach((b) =>
      b.addEventListener("click", () => push({ ...comboOpts[Number(b.dataset.combo)].combo }))
    );
  };

  const save_ = async () => {
    const data = {
      date: today(),
      tournamentId: s.tournamentId || null,
      opponent: s.opponent.trim(),
      myDeck: s.myDeck || "",
      opponentDeck: "",
      games: s.games.map((g) => ({ winner: g.winner, finish: g.finish, combo: g.combo || null })),
      result: "",
      notes: "",
    };
    const id = store.newId("matches");
    try {
      await commit(store.createAt("matches", id, data));
    } catch (err) {
      toast(err.message || "Could not save.", "err");
      return;
    }
    patchLocalDoc("matches", id, data, true);
    postActivity("matches", id, data);
    publishPresence();
    if (state.view === "matches") render();
    toast("Match saved.");
  };

  setup();
}

// ---------------------------------------------------------------------------
// Collection
// ---------------------------------------------------------------------------
const PART_TYPES = catalog.PART_TYPES;

/** Find a loaded-catalog entry for an owned part, by type + name. Ignores
 *  case, spaces and punctuation, so "MummyCurse" / "mummy-curse" find
 *  "Mummy Curse" and "7–55" finds "7-55". */
const partKey = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "");
function catalogPart(type, name) {
  const n = partKey(name);
  if (!n) return null;
  const all = (state.catalog && state.catalog.parts) || [];
  return all.find((p) => p.type === type && partKey(p.name) === n) || null;
}

function renderCollection(main) {
  main.innerHTML = `
    <div class="view-head">
      <h1>Collection</h1>
      <div class="head-actions">
        <button class="btn btn-ghost" id="cat-bey">Browse catalog</button>
        <button class="btn btn-ghost" id="bulk-bey">Bulk add</button>
        <button class="btn btn-primary" id="add-bey">+ Add part</button>
      </div>
    </div>
    ${state.beys.length === 0 ? `<div class="empty">No parts yet. <button class="btn-link" id="cat-bey-empty" type="button">Browse the catalog</button> or add them manually.</div>` : `
    <div class="collection-grid">
      ${PART_TYPES.map((type) => {
        const items = state.beys.filter((b) => b.type === type);
        // the CX part types only get a panel once you own one
        if (!items.length && !["Blade", "Ratchet", "Bit"].includes(type)) return "";
        return `<section class="panel">
          <h2>${type}s <span class="muted">(${items.length})</span></h2>
          ${items.length ? `<ul class="part-list">
            ${items.map((b) => `<li>
              <div class="part-row-main">
                ${partIcon(catalogPart(type, b.name) || { type, name: b.name }, 26)}
                <span><b>${esc(b.name)}</b>${b.notes ? `<span class="muted"> — ${esc(b.notes)}</span>` : ""}</span>
              </div>
              <span class="row-actions">
                <button class="btn-link" data-edit="${b.id}">edit</button>
                <button class="btn-link danger" data-del="${b.id}">delete</button>
              </span>
            </li>`).join("")}
          </ul>` : `<p class="muted">—</p>`}
        </section>`;
      }).join("")}
    </div>`}
  `;
  $("#add-bey").addEventListener("click", () => beyForm());
  $("#bulk-bey").addEventListener("click", () => bulkBeyForm());
  $("#cat-bey").addEventListener("click", () => catalogPicker());
  $("#cat-bey-empty", main)?.addEventListener("click", () => catalogPicker());
  $$("[data-edit]", main).forEach((b) =>
    b.addEventListener("click", () => beyForm(state.beys.find((x) => x.id === b.dataset.edit)))
  );
  $$("[data-del]", main).forEach((b) =>
    b.addEventListener("click", () => confirmDelete("beys", b.dataset.del, "part"))
  );
}

function beyForm(existing) {
  const { form, values } = buildForm([
    { name: "type", label: "Part type", type: "select", options: PART_TYPES.map((v) => ({ value: v, label: v })) },
    { name: "name", label: "Name", required: true, placeholder: "Dran Sword / 3-60 / Flat / Dran (lock chip)" },
    { name: "notes", label: "Notes", type: "textarea", placeholder: "Condition, source, weight…" },
  ], existing || {});

  // autocomplete the name from the canonical parts list for the chosen type
  const nameInput = form.querySelector('[name="name"]');
  const typeSel = form.querySelector('[name="type"]');
  attachAutocomplete(nameInput, () => mergedPartNames(typeSel.value));

  bindSubmit(form, async () => {
    const v = values();
    await save("beys", existing, { type: v.type, name: v.name.trim(), notes: v.notes.trim() });
  });
  modal.open(existing ? "Edit part" : "Add part", form);
}

function bulkBeyForm() {
  const examples = {
    Blade: "Dran Sword\nHells Scythe\nWizard Arrow",
    Ratchet: "3-60\n9-60\n1-60",
    Bit: "Flat\nBall\nTaper",
  };
  const { form, values } = buildForm([
    ...PART_TYPES.map((type) => ({ name: type, label: `${type}s — one per line`, type: "textarea", placeholder: examples[type] || "" })),
    { name: "skipExisting", label: "Skip names already in my collection", type: "checkbox", default: true },
  ]);

  bindSubmit(form, async () => {
    const v = values();
    const skip = v.skipExisting === "on";
    const have = new Set(state.beys.map((b) => (b.type + "|" + (b.name || "")).toLowerCase()));
    const seen = new Set();
    const rows = [];
    let skipped = 0;
    for (const type of PART_TYPES) {
      const lines = (v[type] || "").split("\n").map((s) => s.trim()).filter(Boolean);
      for (const name of lines) {
        const key = (type + "|" + name).toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        if (skip && have.has(key)) { skipped++; continue; }
        rows.push({ type, name, notes: "" });
      }
    }
    if (!rows.length) {
      toast(skipped ? "Nothing new to add — those parts are already in your collection." : "Add at least one part name.", "warn");
      return;
    }
    await store.createMany("beys", rows);
    await refresh();
    modal.close();
    render();
    toast(`Added ${rows.length} part${rows.length === 1 ? "" : "s"}${skipped ? ` · ${skipped} skipped` : ""}.`);
  });
  modal.open("Bulk add parts", form);
}

// A part's visual: a real photo if the catalog entry has an `image` URL
// (with the generated icon as a fallback if it fails to load), otherwise
// just the generated icon — shape by type, tint by role.
function partIcon(part, size = 40) {
  const svg = partSvg(part, size);
  if (part && part.image) {
    // icon underneath, photo on top; if the photo 404s it removes itself
    return `<span class="part-vis" style="width:${size}px;height:${size}px">` +
      `<span class="part-vis-svg">${svg}</span>` +
      `<img class="part-vis-img" src="${esc(part.image)}" alt="" loading="lazy" decoding="async" ` +
      `style="opacity:0" onload="this.style.opacity=1" onerror="this.remove()" />` +
      `</span>`;
  }
  return svg;
}

function partSvg(part, size = 40) {
  const col = catalog.roleColor(part && part.role, state.catalog);
  const stroke = "rgba(255,255,255,.22)";
  let inner = "";
  part = part || {};
  if (part.type === "Blade") {
    const cx = 20, cy = 20, R = 15, r = 9, n = 6, pts = [];
    for (let i = 0; i < n * 2; i++) {
      const ang = (Math.PI / n) * i - Math.PI / 2;
      const rad = i % 2 ? r : R;
      pts.push(`${(cx + rad * Math.cos(ang)).toFixed(1)},${(cy + rad * Math.sin(ang)).toFixed(1)}`);
    }
    const spin = part.spin === "Left" ? "↺" : part.spin === "Right" ? "↻" : "";
    inner = `<polygon points="${pts.join(" ")}" fill="${col}" stroke="${stroke}"/>
      <circle cx="20" cy="20" r="4.5" fill="#0b0f17"/>
      ${spin ? `<text x="20" y="24.6" text-anchor="middle" font-size="9" font-weight="700" fill="${col}">${spin}</text>` : ""}`;
  } else if (part.type === "Lock Chip") {
    inner = `<circle cx="20" cy="20" r="11" fill="#141b28" stroke="${col}" stroke-width="2.4"/>
      <path d="M15.5 20 L20 14.5 L24.5 20 L20 25.5 Z" fill="${col}"/>`;
  } else if (part.type === "Main Blade" || part.type === "Over Blade" || part.type === "Metal Blade") {
    // a blade ring with an open centre (the lock chip sits there)
    const cx = 20, cy = 20, n = part.type === "Over Blade" ? 3 : 5, pts = [];
    const R = part.type === "Over Blade" ? 13 : 16, r = part.type === "Over Blade" ? 9 : 10;
    for (let i = 0; i < n * 2; i++) {
      const ang = (Math.PI / n) * i - Math.PI / 2;
      const rad = i % 2 ? r : R;
      pts.push(`${(cx + rad * Math.cos(ang)).toFixed(1)},${(cy + rad * Math.sin(ang)).toFixed(1)}`);
    }
    inner = `<polygon points="${pts.join(" ")}" fill="${col}" stroke="${stroke}"/>
      <circle cx="20" cy="20" r="6.5" fill="#0b0f17" stroke="${stroke}"/>`;
  } else if (part.type === "Assist Blade") {
    const tabs = [];
    for (let i = 0; i < 4; i++) {
      const a = (Math.PI / 2) * i + Math.PI / 4;
      tabs.push(`<rect x="17" y="2.5" width="6" height="6" rx="1.2" fill="${col}" transform="rotate(${(a * 180 / Math.PI).toFixed(0)} 20 20)"/>`);
    }
    inner = `<circle cx="20" cy="20" r="13" fill="none" stroke="${col}" stroke-width="4"/>
      ${tabs.join("")}
      <circle cx="20" cy="20" r="7" fill="#141b28" stroke="${stroke}"/>`;
  } else if (part.type === "Ratchet") {
    const n = Math.max(3, Math.min(12, part.peaks || 6)), ticks = [];
    for (let i = 0; i < n; i++) {
      const a = (2 * Math.PI / n) * i;
      ticks.push(`<line x1="${(20 + 10 * Math.cos(a)).toFixed(1)}" y1="${(20 + 10 * Math.sin(a)).toFixed(1)}" x2="${(20 + 15 * Math.cos(a)).toFixed(1)}" y2="${(20 + 15 * Math.sin(a)).toFixed(1)}" stroke="#8aa0bf" stroke-width="2.3"/>`);
    }
    inner = `<circle cx="20" cy="20" r="15" fill="none" stroke="#8aa0bf" stroke-width="1.5"/>
      <circle cx="20" cy="20" r="9.5" fill="#141b28" stroke="#8aa0bf" stroke-width="1.3"/>
      ${ticks.join("")}
      ${part.height ? `<text x="20" y="23.5" text-anchor="middle" font-size="8.5" font-weight="700" fill="#c9d6ea">${part.height}</text>` : ""}`;
  } else {
    inner = `<path d="M8 12 H32 L26 24 Q20 34 14 24 Z" fill="${col}" stroke="${stroke}"/>
      <circle cx="20" cy="26.5" r="3.1" fill="#0b0f17"/>`;
  }
  return `<svg class="part-icon" viewBox="0 0 40 40" width="${size}" height="${size}" aria-hidden="true">${inner}</svg>`;
}

// Browse the Beyblade X parts catalog and add several to your collection at once.
async function catalogPicker() {
  const box = document.createElement("div");
  box.className = "catalog-picker";
  box.innerHTML = `<p class="muted">Loading catalog…</p>`;
  modal.open("Parts catalog", box);

  let cat;
  try {
    cat = await catalog.loadCatalog();
    state.catalog = cat;
  } catch {
    box.innerHTML = `<p class="form-error">Couldn't load the catalog.</p>
      <button class="btn btn-ghost" id="cat-manual">Add a part manually</button>`;
    box.querySelector("#cat-manual").addEventListener("click", () => beyForm());
    return;
  }

  const key = (p) => (p.type + "|" + p.name).toLowerCase();
  const owned = new Set(state.beys.map((b) => (b.type + "|" + (b.name || "")).toLowerCase()));
  const picked = new Set();
  const f = { q: "", type: "", role: "", system: "" };

  box.innerHTML = `
    <div class="catalog-controls">
      <input type="search" id="cat-q" placeholder="Search parts…" autocomplete="off" />
      <div class="catalog-chips" id="cat-type"></div>
      <div class="catalog-chips" id="cat-role"></div>
      <div class="catalog-chips" id="cat-system"></div>
    </div>
    <div class="catalog-results" id="cat-results"></div>
    <div class="catalog-foot">
      <span class="muted small" id="cat-count"></span>
      <button class="btn btn-primary" id="cat-add" disabled>Add selected</button>
    </div>
    <p class="muted small">Missing a part? <a href="https://github.com/gelob8t/beyblade-x-tournament-standing/edit/main/data/parts.json" target="_blank" rel="noopener">Add it on GitHub</a> or <button class="btn-link" id="cat-manual" type="button">type it in</button>.</p>`;

  const chip = (label, val, k) => `<button type="button" class="chip-btn" data-key="${k}" data-val="${esc(val)}">${esc(label)}</button>`;
  box.querySelector("#cat-type").innerHTML =
    [chip("All", "", "type"), ...PART_TYPES.map((t) => chip(t + "s", t, "type"))].join("");
  box.querySelector("#cat-role").innerHTML =
    [chip("Any role", "", "role"), ...["Attack", "Stamina", "Defense", "Balance"].map((r) => chip(r, r, "role"))].join("");
  box.querySelector("#cat-system").innerHTML =
    [chip("Any system", "", "system"), ...["BX", "UX", "CX"].map((s) => chip(s, s, "system"))].join("");

  const results = box.querySelector("#cat-results");
  const countEl = box.querySelector("#cat-count");
  const addBtn = box.querySelector("#cat-add");
  const roleRow = box.querySelector("#cat-role");
  const sysRow = box.querySelector("#cat-system");

  const draw = () => {
    roleRow.hidden = !!f.type && !catalog.ROLE_TYPES.includes(f.type);
    sysRow.hidden = !(f.type === "" || f.type === "Blade");
    if (roleRow.hidden) f.role = "";
    if (sysRow.hidden) f.system = "";
    for (const row of [box.querySelector("#cat-type"), roleRow, sysRow]) {
      row.querySelectorAll(".chip-btn").forEach((c) =>
        c.classList.toggle("is-active", f[c.dataset.key] === c.dataset.val));
    }

    const list = catalog.queryCatalog(cat.parts, f);
    results.innerHTML = list.length ? list.map((p) => {
      const k = key(p);
      const have = owned.has(k);
      const sel = picked.has(k);
      const metaLine = [p.system, p.role, p.spin && p.spin + "-spin", p.height && p.height + "mm"]
        .filter(Boolean).join(" · ");
      return `<button type="button" class="catalog-card${sel ? " is-picked" : ""}${have ? " is-owned" : ""}" data-k="${esc(k)}"${have ? " disabled" : ""}>
        ${partIcon(p, 38)}
        <span class="catalog-card-main">
          <b>${esc(p.name)}</b>
          <span class="muted small">${esc(metaLine || p.type)}</span>
        </span>
        <span class="catalog-card-tag">${have ? "Owned" : sel ? "✓" : "+"}</span>
      </button>`;
    }).join("") : `<p class="muted">No parts match.</p>`;

    results.querySelectorAll(".catalog-card:not([disabled])").forEach((el) => {
      el.addEventListener("click", () => {
        const k = el.dataset.k;
        picked.has(k) ? picked.delete(k) : picked.add(k);
        draw();
      });
    });

    countEl.textContent = picked.size
      ? `${picked.size} selected`
      : `${list.length} part${list.length === 1 ? "" : "s"}`;
    addBtn.disabled = picked.size === 0;
    addBtn.textContent = picked.size ? `Add ${picked.size} to collection` : "Add selected";
  };

  box.querySelector("#cat-q").addEventListener("input", (e) => { f.q = e.target.value; draw(); });
  box.querySelectorAll(".catalog-chips").forEach((row) =>
    row.addEventListener("click", (e) => {
      const b = e.target.closest("[data-key]");
      if (!b) return;
      f[b.dataset.key] = b.dataset.val;
      draw();
    }));
  box.querySelectorAll("#cat-manual").forEach((b) => b.addEventListener("click", () => beyForm()));
  addBtn.addEventListener("click", () => runBtn(addBtn, "Adding…", async () => {
    const rows = cat.parts
      .filter((p) => picked.has(key(p)))
      .map((p) => ({ type: p.type, name: p.name, notes: "" }));
    if (!rows.length) return;
    await store.createMany("beys", rows);
    await refresh();
    modal.close();
    render();
    toast(`Added ${rows.length} part${rows.length === 1 ? "" : "s"} to your collection.`);
  }));

  draw();
}

// ---------------------------------------------------------------------------
// Decks
// ---------------------------------------------------------------------------
// Saved decks, plus the deck builder (state.deckDraft) — formats checked live,
// randomizer, share links and a deck image. Rules/encoding live in decks.js.
const RAND_SRC_KEY = "bbx.deckRandomSource";

function deckCheck(d) {
  return decks.validateDeck(d, catalogPart, { budget: state.catalog?.limitedBudget ?? null });
}

function deckBladeLabel(c) {
  if (decks.isCx(c)) return decks.cxKeys(c).map(([k]) => c[k]).filter(Boolean).join(" ");
  const mode = decks.comboMode(c, catalogPart);
  return c.blade && mode ? `${c.blade} (${mode})` : c.blade || "";
}

/** "blade", "cx" (Main Blade build) or "metal" (Metal Blade build). */
function comboKind(c) {
  return decks.isMetal(c) ? "metal" : decks.isCx(c) ? "cx" : "blade";
}

function deckComboLabel(c) {
  return [deckBladeLabel(c), c.ratchet, c.bit].filter(Boolean).join(" ") || "—";
}

function renderDecks(main) {
  if (state.deckDraft) return renderDeckBuilder(main);
  main.innerHTML = `
    <div class="view-head">
      <h1>Decks</h1>
      <button class="btn btn-primary" id="add-deck">+ Build deck</button>
    </div>
    ${state.decks.length === 0 ? `<div class="empty">No decks yet. Build a 3-Bey deck — pick parts with photos, check it against a format, then share it.</div>` : `
    <div class="card-list">
      ${state.decks.map((d) => {
        const used = state.matches.filter((m) => m.myDeck === d.name);
        const w = used.filter((m) => matchResult(m) === "W").length;
        const l = used.filter((m) => matchResult(m) === "L").length;
        const combos = (d.combos || []).filter((c) => decks.comboKeys(c).some(([k]) => c[k]));
        const f = decks.formatOf(d.format);
        const check = state.catalog ? deckCheck({ ...d, combos }) : null;
        return `<article class="card">
          <div class="card-main">
            <h3>${esc(d.name)}</h3>
            <div class="deck-mini">
              ${combos.map((c) => `<div class="deck-mini-row">
                <span class="deck-mini-icons">${decks.comboKeys(c).map(([k, type]) => c[k] ? partIcon(catalogPart(type, c[k]) || { type, name: c[k] }, 24) : "").join("")}</span>
                <span>${esc(deckComboLabel(c))}</span>
              </div>`).join("") || `<p class="muted">No combos set</p>`}
            </div>
            <div class="chips">
              <span class="chip">${esc(f.label)}</span>
              ${check && combos.length ? `<span class="chip ${check.ok ? "chip--accent" : "chip--danger"}" title="${esc(check.errors.join(" "))}">${check.ok ? "✓ legal" : `✕ ${check.errors.length} issue${check.errors.length === 1 ? "" : "s"}`}</span>` : ""}
              <span class="chip">${used.length} match${used.length === 1 ? "" : "es"}</span>
              ${used.length ? `<span class="chip chip--accent">${w}–${l}</span>` : ""}
            </div>
            ${d.notes ? `<p class="card-notes">${esc(d.notes)}</p>` : ""}
          </div>
          <div class="card-actions">
            <button class="btn btn-ghost btn-sm" data-edit="${d.id}">Edit</button>
            <button class="btn btn-ghost btn-sm" data-share="${d.id}">Share</button>
            <button class="btn btn-ghost btn-sm danger" data-del="${d.id}">Delete</button>
          </div>
        </article>`;
      }).join("")}
    </div>`}
  `;
  $("#add-deck").addEventListener("click", () => openDeckBuilder());
  $$("[data-edit]", main).forEach((b) =>
    b.addEventListener("click", () => openDeckBuilder(state.decks.find((d) => d.id === b.dataset.edit)))
  );
  $$("[data-share]", main).forEach((b) =>
    b.addEventListener("click", () => shareDeckLink(state.decks.find((d) => d.id === b.dataset.share)))
  );
  $$("[data-del]", main).forEach((b) =>
    b.addEventListener("click", () => confirmDelete("decks", b.dataset.del, "deck"))
  );
  // the legal/issues chip needs the catalog; draw again once it's in
  if (!state.catalog && state.decks.length) {
    catalog.loadCatalog().then((c) => { state.catalog = c; if (state.view === "decks" && !state.deckDraft) render(); }).catch(() => {});
  }
}

/** Open the builder on a saved deck, a single seed combo, or a blank 3-bey deck. */
function openDeckBuilder(existing, seed, shared) {
  const src = shared || existing;
  let combos = (src?.combos || []).map((c) => decks.cleanCombo(c));
  if (!combos.length) combos = seed ? [{ blade: seed.blade || "", ratchet: seed.ratchet || "", bit: seed.bit || "" }] : [];
  while (combos.length < 3 && !src) combos.push({ blade: "", ratchet: "", bit: "" });
  state.deckDraft = {
    id: existing?.id || null,
    name: src?.name || (seed?.blade ? `${seed.blade} deck` : ""),
    format: decks.formatOf(src?.format).key,
    notes: existing?.notes || "",
    combos,
    dirty: !!(seed || shared),
  };
  modal.close();
  if (state.view !== "decks") switchView("decks"); else render();
  scrollTo({ top: 0 });
}

function closeDeckBuilder() {
  state.deckDraft = null;
  render();
}

function randSource() {
  try { return localStorage.getItem(RAND_SRC_KEY) === "mine" ? "mine" : "all"; } catch { return "all"; }
}

/** Parts the randomizer may use: the whole catalog, or just what you own. */
function deckPool(source) {
  const pool = Object.fromEntries(PART_TYPES.map((t) => [t, []]));
  const parts = state.catalog?.parts || [];
  if (source !== "mine") {
    for (const p of parts) pool[p.type]?.push(p);
    return pool;
  }
  for (const b of state.beys) {
    if (!pool[b.type] || !b.name) continue;
    const p = catalogPart(b.type, b.name) || { type: b.type, name: b.name, role: "", points: null, stats: null };
    if (!pool[b.type].some((x) => x.name === p.name)) pool[b.type].push(p);
  }
  return pool;
}

// Stat bars render at their previous values (`prev`, or 0 for a bey that had
// none) and animateStatBars() then slides them to the new ones, with a
// short-lived +n / -n badge on each stat that changed.
function statBars(stats, max, prev) {
  const pct = (v) => Math.min(100, Math.round(((v || 0) / max) * 100));
  return `<div class="bars deck-stats">${decks.STAT_KEYS.map(([k, label]) => {
    const to = stats[k] || 0;
    const from = prev ? prev[k] || 0 : 0;
    const delta = prev ? to - from : 0;
    return `<div class="bar-row">
      <span class="bar-label">${esc(label)}</span>
      <div class="bar"><span style="width:${pct(from)}%" data-to="${pct(to)}"></span></div>
      <span class="bar-num" data-from="${from}" data-to="${to}">${from}${delta ? `<span class="stat-delta ${delta > 0 ? "is-up" : "is-down"}">${delta > 0 ? "+" : "−"}${Math.abs(delta)}</span>` : ""}</span>
    </div>`;
  }).join("")}</div>`;
}

function animateStatBars(root) {
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const nums = $$(".deck-stats .bar-num[data-to]", root);
  const setNum = (el, v) => {
    const badge = el.querySelector(".stat-delta");
    el.textContent = String(v);
    if (badge) el.append(badge);
  };
  if (reduce) {
    $$(".deck-stats .bar > span[data-to]", root).forEach((b) => (b.style.width = b.dataset.to + "%"));
    nums.forEach((el) => setNum(el, Number(el.dataset.to)));
    return;
  }
  // two frames so the old width is painted before the transition starts
  requestAnimationFrame(() => requestAnimationFrame(() => {
    $$(".deck-stats .bar > span[data-to]", root).forEach((b) => (b.style.width = b.dataset.to + "%"));
  }));
  const moving = nums.filter((el) => el.dataset.from !== el.dataset.to);
  if (!moving.length) return;
  const DUR = 450, t0 = performance.now();
  const step = (now) => {
    const t = Math.min(1, (now - t0) / DUR);
    const ease = 1 - Math.pow(1 - t, 3);
    for (const el of moving) {
      if (!el.isConnected) continue;
      const a = Number(el.dataset.from), b = Number(el.dataset.to);
      setNum(el, Math.round(a + (b - a) * ease));
    }
    if (t < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

function renderDeckBuilder(main) {
  const d = state.deckDraft;
  if (!state.catalog) {
    main.innerHTML = `<div class="view-head"><h1>Deck builder</h1></div><div class="empty">Loading the parts catalog…</div>`;
    catalog.loadCatalog()
      .then((c) => { state.catalog = c; if (state.deckDraft) render(); })
      .catch(() => { main.innerHTML = `<div class="view-head"><h1>Deck builder</h1></div><div class="empty">Couldn't load the parts catalog.</div>`; });
    return;
  }
  const cat = state.catalog;
  const f = decks.formatOf(d.format);
  const check = deckCheck(d);
  const budget = cat.limitedBudget;
  const anyPoints = cat.parts.some((p) => p.points != null);
  const statsFor = d.combos.map((c) => decks.comboStats(c, catalogPart));
  const anyStats = statsFor.some(Boolean);
  const src = randSource();

  const slot = (c, i, k, type) => {
    const name = c[k];
    if (k === "ratchet" && !name && decks.ratchetIntegrated(c, catalogPart)) {
      return `<div class="deck-slot is-integrated" title="${esc(c.blade)} has a built-in ratchet">
        <span class="deck-slot-plus" aria-hidden="true">✓</span>
        <span class="deck-slot-main">
          <span class="deck-slot-type">${type}</span>
          <b>Built into blade</b>
          <span class="muted small">no ratchet needed</span>
        </span>
      </div>`;
    }
    const part = name ? catalogPart(type, name) : null;
    const dupe = name && check.dupes.has(type + "|" + name.trim().toLowerCase());
    const optional = decks.isCx(c) && decks.CX_OPTIONAL.includes(k);
    const metaBits = [part?.role, part?.points != null ? `${part.points} pts` : ""].filter(Boolean).join(" · ");
    return `<button type="button" class="deck-slot${dupe ? " is-dupe" : ""}${name ? "" : " is-empty"}" data-slot="${i}|${k}">
      ${name ? partIcon(part || { type, name }, 44) : `<span class="deck-slot-plus" aria-hidden="true">+</span>`}
      <span class="deck-slot-main">
        <span class="deck-slot-type">${type}</span>
        <b>${name ? esc(name) : optional ? "Optional" : "Choose…"}</b>
        ${metaBits ? `<span class="muted small">${esc(metaBits)}</span>` : ""}
      </span>
    </button>`;
  };

  const modeSwitch = (c, i) => {
    if (decks.isCx(c)) return "";
    const modes = (c.blade && catalogPart("Blade", c.blade)?.modes) || [];
    if (modes.length < 2) return "";
    const active = decks.comboMode(c, catalogPart);
    return `<div class="deck-modes">
      <span class="muted small">${esc(c.blade)} mode</span>
      <div class="seg">${modes.map((m) => `<button type="button" class="seg-btn${m === active ? " is-active" : ""}" data-mode="${i}" data-mode-val="${esc(m)}">${esc(m)}</button>`).join("")}</div>
    </div>`;
  };

  main.innerHTML = `
    <div class="view-head">
      <h1>${d.id ? "Edit deck" : "Build a deck"}</h1>
      <div class="head-actions">
        <button class="btn btn-ghost" id="db-cancel">Cancel</button>
        <button class="btn btn-primary" id="db-save">Save deck</button>
      </div>
    </div>

    <section class="panel deck-setup">
      <label class="field deck-setup-name"><span>Deck name</span>
        <input id="db-name" maxlength="60" placeholder="e.g. Attack Aggro" value="${esc(d.name)}" /></label>
      <div class="field"><span>Beys</span>
        <div class="stepper">
          <button type="button" class="btn btn-ghost btn-sm" id="db-minus" aria-label="Fewer beys"${f.size || d.combos.length <= decks.MIN_BEYS ? " disabled" : ""}>−</button>
          <b>${d.combos.length}</b>
          <button type="button" class="btn btn-ghost btn-sm" id="db-plus" aria-label="More beys"${f.size || d.combos.length >= decks.MAX_BEYS ? " disabled" : ""}>+</button>
        </div>
      </div>
      <label class="field"><span>Format</span>
        <select id="db-format">${decks.FORMATS.map((x) => `<option value="${x.key}"${x.key === f.key ? " selected" : ""}>${esc(x.label)}</option>`).join("")}</select></label>
      <p class="muted small deck-setup-desc">${esc(f.desc)}</p>
    </section>

    ${d.combos.map((c, i) => `
      <section class="panel deck-combo">
        <div class="deck-combo-head">
          <h2>Bey ${i + 1}</h2>
          <span class="muted small deck-combo-name">${esc(deckComboLabel(c))}</span>
          <button type="button" class="btn btn-ghost btn-sm" data-rand="${i}">Randomize</button>
        </div>
        <div class="seg deck-kind" role="group" aria-label="Blade kind">${[["blade", "Blade"], ["cx", "CX · Main"], ["metal", "CX · Metal"]].map(([v, label]) =>
          `<button type="button" class="seg-btn${comboKind(c) === v ? " is-active" : ""}" data-kind="${i}" data-kind-val="${v}">${label}</button>`).join("")}
        </div>
        <div class="deck-slots${decks.isCx(c) ? " is-cx" : ""}">${decks.comboKeys(c).map(([k, type]) => slot(c, i, k, type)).join("")}</div>
        ${modeSwitch(c, i)}
        ${statsFor[i] ? statBars(statsFor[i], cat.statMax, (d.prevStats || [])[i]) : ""}
      </section>`).join("")}

    <section class="panel deck-summary">
      <h2>Lineup</h2>
      ${check.ok
        ? `<p class="deck-ok">✓ Legal for ${esc(f.label)}</p>`
        : `<ul class="deck-errors">${check.errors.map((e) => `<li>${esc(e)}</li>`).join("")}</ul>`}
      ${check.warnings.length ? `<ul class="deck-warnings muted small">${check.warnings.map((w) => `<li>${esc(w)}</li>`).join("")}</ul>` : ""}
      ${f.limited || anyPoints ? `<p>Points: <b>${check.points.total}</b>${f.limited && budget != null ? ` / ${budget}` : ""}</p>` : ""}
      ${anyStats ? `<div class="table-wrap"><table class="data-table">
        <thead><tr><th>Combo</th>${decks.STAT_KEYS.map(([, l]) => `<th>${esc(l)}</th>`).join("")}</tr></thead>
        <tbody>${d.combos.map((c, i) => `<tr><td>${esc(deckComboLabel(c))}</td>${decks.STAT_KEYS.map(([k]) => `<td>${statsFor[i] ? statsFor[i][k] : "—"}</td>`).join("")}</tr>`).join("")}</tbody>
      </table></div>` : `<p class="muted small">Stat bars appear once part stats are filled in (data/part-stats.json).</p>`}
      <div class="deck-actions">
        <button type="button" class="btn btn-ghost" id="db-rand-all">Randomize all</button>
        <label class="deck-rand-src muted small">from
          <select id="db-rand-src">
            <option value="all"${src === "all" ? " selected" : ""}>whole catalog</option>
            <option value="mine"${src === "mine" ? " selected" : ""}>my collection</option>
          </select></label>
        <span class="deck-actions-spacer"></span>
        <button type="button" class="btn btn-ghost" id="db-share">Share link</button>
        <button type="button" class="btn btn-ghost" id="db-image">Deck image</button>
      </div>
      <label class="field"><span>Notes</span><textarea id="db-notes" rows="2">${esc(d.notes)}</textarea></label>
    </section>
  `;

  animateStatBars(main);
  d.prevStats = statsFor;

  const redraw = () => { d.dirty = true; render(); };
  $("#db-name").addEventListener("input", (e) => { d.name = e.target.value; d.dirty = true; });
  $("#db-notes").addEventListener("input", (e) => { d.notes = e.target.value; d.dirty = true; });
  $("#db-minus").addEventListener("click", () => { d.combos.pop(); redraw(); });
  $("#db-plus").addEventListener("click", () => { d.combos.push({ blade: "", ratchet: "", bit: "" }); redraw(); });
  $("#db-format").addEventListener("change", (e) => {
    d.format = e.target.value;
    const size = decks.formatOf(d.format).size;
    if (size) {
      d.combos = d.combos.slice(0, size);
      while (d.combos.length < size) d.combos.push({ blade: "", ratchet: "", bit: "" });
    }
    redraw();
  });
  $$("[data-mode]", main).forEach((b) => b.addEventListener("click", () => {
    const c = d.combos[Number(b.dataset.mode)];
    if (c.mode === b.dataset.modeVal) return;
    c.mode = b.dataset.modeVal;
    redraw();
  }));
  // whole blade <-> CX build (Lock Chip + Main or Metal Blade + Over Blade +
  // Assist Blade); the ratchet and bit carry over, and so do the shared CX
  // parts when switching between Main and Metal
  $$("[data-kind]", main).forEach((b) => b.addEventListener("click", () => {
    const i = Number(b.dataset.kind);
    const c = d.combos[i];
    const to = b.dataset.kindVal;
    if (to === comboKind(c)) return;
    const keep = { blade: "", ratchet: c.ratchet || "", bit: c.bit || "" };
    const shared = { lockChip: c.lockChip || "", overBlade: c.overBlade || "", assistBlade: c.assistBlade || "" };
    d.combos[i] = to === "blade" ? keep
      : to === "metal" ? { ...keep, cx: true, metal: true, ...shared, metalBlade: "" }
      : { ...keep, cx: true, ...shared, mainBlade: "" };
    redraw();
  }));
  $$("[data-slot]", main).forEach((b) => b.addEventListener("click", () => {
    const [i, k] = b.dataset.slot.split("|");
    openPartPicker(Number(i), k);
  }));

  const randomize = (only) => {
    const source = randSource();
    const locked = d.combos.map((_, i) => only != null && i !== only);
    const out = decks.randomizeDeck(d, deckPool(source), { locked, budget: f.limited ? budget : null });
    if (!out) {
      toast(`Couldn't make a legal ${f.label} deck from ${source === "mine" ? "your collection" : "the catalog"}${source === "mine" ? " — try the whole catalog" : ""}.`, "warn");
      return;
    }
    d.combos = out.combos;
    redraw();
  };
  $$("[data-rand]", main).forEach((b) => b.addEventListener("click", () => randomize(Number(b.dataset.rand))));
  $("#db-rand-all").addEventListener("click", () => randomize(null));
  $("#db-rand-src").addEventListener("change", (e) => {
    try { localStorage.setItem(RAND_SRC_KEY, e.target.value); } catch { /* per-viewer nicety only */ }
  });

  $("#db-share").addEventListener("click", () => shareDeckLink(d));
  $("#db-image").addEventListener("click", () => shareDeckImage(d));
  $("#db-cancel").addEventListener("click", () => {
    if (d.dirty && !confirm("Discard the changes to this deck?")) return;
    closeDeckBuilder();
  });
  $("#db-save").addEventListener("click", async () => {
    const name = d.name.trim();
    if (!name) { toast("Give the deck a name first.", "warn"); $("#db-name").focus(); return; }
    const existing = d.id ? state.decks.find((x) => x.id === d.id) : null;
    state.deckDraft = null;
    const ok = await save("decks", existing, {
      name,
      format: d.format,
      combos: d.combos.map((c) => decks.cleanCombo(c, decks.comboMode(c, catalogPart))),
      notes: d.notes.trim(),
    });
    if (!ok) { state.deckDraft = d; render(); }
  });
}

/** Choose a part for one slot: catalog parts (photos, roles, owned) plus your own custom names. */
function openPartPicker(i, k) {
  const d = state.deckDraft;
  const type = decks.comboKeys(d.combos[i]).find(([x]) => x === k)?.[1] || "Blade";
  const key = (n) => String(n || "").trim().toLowerCase();
  const usedIn = new Map();
  d.combos.forEach((c, j) => { if (j !== i && c[k]) usedIn.set(key(c[k]), j + 1); });
  const owns = (n) => state.beys.some((b) => b.type === type && partKey(b.name) === partKey(n));

  const all = [...(state.catalog?.parts || []).filter((p) => p.type === type)];
  for (const b of state.beys) {
    if (b.type === type && b.name && !catalogPart(type, b.name) && !all.some((p) => key(p.name) === key(b.name))) {
      all.push({ type, name: b.name, role: "", points: null, stats: null, custom: true });
    }
  }
  all.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));

  const f = { q: "", role: "", owned: false };
  const box = document.createElement("div");
  box.className = "catalog-picker";
  box.innerHTML = `
    <div class="catalog-controls">
      <input type="search" id="pp-q" placeholder="Search ${type.toLowerCase()}s…" autocomplete="off" />
      <div class="catalog-chips" id="pp-chips"></div>
    </div>
    <div class="catalog-results" id="pp-results"></div>
    <div class="catalog-foot">
      <span class="muted small" id="pp-count"></span>
      ${d.combos[i][k] ? `<button type="button" class="btn btn-ghost btn-sm" id="pp-clear">Clear slot</button>` : ""}
    </div>`;
  const chips = box.querySelector("#pp-chips");
  const results = box.querySelector("#pp-results");

  const choose = (name) => {
    if (k === "blade" && d.combos[i].blade !== name) delete d.combos[i].mode;
    d.combos[i][k] = name;
    if (k === "blade" && decks.ratchetIntegrated(d.combos[i], catalogPart)) d.combos[i].ratchet = "";
    d.dirty = true;
    modal.close();
    render();
  };

  const draw = () => {
    const roles = catalog.ROLE_TYPES.includes(type) ? ["Attack", "Stamina", "Defense", "Balance"] : [];
    chips.innerHTML = [
      `<button type="button" class="chip-btn${!f.role && !f.owned ? " is-active" : ""}" data-r="">All</button>`,
      ...roles.map((r) => `<button type="button" class="chip-btn${f.role === r ? " is-active" : ""}" data-r="${r}">${r}</button>`),
      `<button type="button" class="chip-btn${f.owned ? " is-active" : ""}" data-owned>Owned</button>`,
    ].join("");
    const q = f.q.trim().toLowerCase();
    const list = all.filter((p) =>
      (!q || p.name.toLowerCase().includes(q)) && (!f.role || p.role === f.role) && (!f.owned || owns(p.name)));
    const exact = all.some((p) => key(p.name) === key(f.q));
    results.innerHTML = (list.map((p) => {
      const inBey = usedIn.get(key(p.name));
      const sel = key(d.combos[i][k]) === key(p.name);
      const metaLine = [p.role, p.points != null ? `${p.points} pts` : "", p.custom ? "not in catalog" : ""].filter(Boolean).join(" · ");
      const tag = sel ? "✓" : inBey ? `Bey ${inBey}` : owns(p.name) ? "Owned" : "";
      return `<button type="button" class="catalog-card${sel ? " is-picked" : ""}${inBey ? " is-owned" : ""}" data-name="${esc(p.name)}"${inBey ? ` disabled title="Already used in bey ${inBey}"` : ""}>
        ${partIcon(p, 38)}
        <span class="catalog-card-main"><b>${esc(p.name)}</b><span class="muted small">${esc(metaLine || type)}</span></span>
        <span class="catalog-card-tag">${tag}</span>
      </button>`;
    }).join("") || `<p class="muted">No ${type.toLowerCase()}s match.</p>`) +
      (f.q.trim() && !exact ? `<button type="button" class="btn btn-ghost btn-sm pp-custom" id="pp-custom">Use “${esc(f.q.trim())}”</button>` : "");
    box.querySelector("#pp-count").textContent = `${list.length} ${type.toLowerCase()}${list.length === 1 ? "" : "s"}`;
    results.querySelectorAll("[data-name]").forEach((el) => el.addEventListener("click", () => choose(el.dataset.name)));
    results.querySelector("#pp-custom")?.addEventListener("click", () => choose(f.q.trim().slice(0, 40)));
  };

  box.querySelector("#pp-q").addEventListener("input", (e) => { f.q = e.target.value; draw(); });
  chips.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.hasAttribute("data-owned")) f.owned = !f.owned;
    else { f.role = b.dataset.r; if (!f.role) f.owned = false; }
    draw();
  });
  box.querySelector("#pp-clear")?.addEventListener("click", () => choose(""));
  draw();
  modal.open(`Bey ${i + 1} — choose a ${type.toLowerCase()}`, box);
  setTimeout(() => box.querySelector("#pp-q").focus(), 50);
}

// ---- share link ------------------------------------------------------------

function deckShareUrl(d) {
  return location.origin + location.pathname + "?deck=" + decks.encodeDeck(d);
}

function shareDeckLink(d) {
  if (!d) return;
  const url = deckShareUrl(d);
  const box = document.createElement("div");
  box.className = "entry-form";
  box.innerHTML = `
    <p class="muted small">Anyone with this link sees the deck with its photos and format check, and can save a copy once signed in.</p>
    <input type="text" readonly value="${esc(url)}" id="ds-url" />
    <div class="form-actions">
      ${navigator.share ? `<button type="button" class="btn btn-ghost" id="ds-native">Share…</button>` : ""}
      <button type="button" class="btn btn-primary" id="ds-copy">Copy link</button>
    </div>`;
  const input = box.querySelector("#ds-url");
  input.addEventListener("focus", () => input.select());
  box.querySelector("#ds-copy").addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(url); toast("Link copied."); }
    catch { input.focus(); input.select(); toast("Press Ctrl+C (or ⌘C) to copy.", "warn"); }
  });
  box.querySelector("#ds-native")?.addEventListener("click", async () => {
    try { await navigator.share({ title: d.name || "Beyblade X deck", text: d.combos.map(deckComboLabel).join(" / "), url }); }
    catch (err) { if (err?.name !== "AbortError") toast("Couldn't open the share sheet — copy the link instead.", "err"); }
  });
  modal.open(`Share ${d.name ? "“" + d.name + "”" : "deck"}`, box);
}

/** A deck someone shared (?deck=…): read-only preview with photos + format check. */
function sharedDeckPreview(shared, { signedIn }) {
  const box = document.createElement("div");
  box.className = "bey-detail";
  const draw = () => {
    const f = decks.formatOf(shared.format);
    const check = state.catalog ? deckCheck(shared) : null;
    box.innerHTML = `
      <p class="muted small">${esc(f.label)} · ${shared.combos.length} bey${shared.combos.length === 1 ? "" : "s"}
        ${check ? (check.ok ? " · <b class=\"deck-ok\">✓ legal</b>" : ` · <b class="danger-text">✕ ${check.errors.length} issue${check.errors.length === 1 ? "" : "s"}</b>`) : ""}</p>
      ${shared.combos.map((c, i) => `<div class="deck-preview-row${decks.isCx(c) ? " is-cx" : ""}">
        <span class="rank-num">${i + 1}</span>
        ${decks.comboKeys(c).filter(([k]) => c[k] || !decks.CX_OPTIONAL.includes(k) || !decks.isCx(c)).map(([k, type]) => `<span class="deck-preview-part">
          ${c[k] ? partIcon(catalogPart(type, c[k]) || { type, name: c[k] }, 44) : ""}
          <span class="small">${esc((k === "blade" ? deckBladeLabel(c) : c[k]) || (k === "ratchet" && decks.ratchetIntegrated(c, catalogPart) ? "Built-in ratchet" : "—"))}</span>
        </span>`).join("")}
      </div>`).join("")}
      <div class="form-actions">
        ${signedIn
          ? `<button type="button" class="btn btn-primary" id="sd-open">Open in deck builder</button>`
          : `<button type="button" class="btn btn-primary" id="sd-signin">Sign in to save a copy</button>`}
      </div>`;
    box.querySelector("#sd-open")?.addEventListener("click", () => openDeckBuilder(null, null, shared));
    box.querySelector("#sd-signin")?.addEventListener("click", () => { modal.close(); showAuth("signin"); });
  };
  draw();
  modal.open(shared.name || "Shared deck", box);
  if (!state.catalog) catalog.loadCatalog().then((c) => { state.catalog = c; draw(); }).catch(() => {});
}

// A ?deck= link: decode it once at startup, drop it from the address bar,
// and keep it for the session so it survives signing in.
const SHARED_DECK_KEY = "bbx.sharedDeck";
function takeSharedDeck() {
  const params = new URLSearchParams(location.search);
  const raw = params.get("deck");
  if (raw) {
    params.delete("deck");
    const qs = params.toString();
    history.replaceState(null, "", location.pathname + (qs ? "?" + qs : "") + location.hash);
    try { sessionStorage.setItem(SHARED_DECK_KEY, raw); } catch { /* fine, we still have it now */ }
    return decks.decodeDeck(raw);
  }
  try { return decks.decodeDeck(sessionStorage.getItem(SHARED_DECK_KEY) || ""); } catch { return null; }
}
function forgetSharedDeck() {
  try { sessionStorage.removeItem(SHARED_DECK_KEY); } catch { /* ignore */ }
}

// ---- deck image -------------------------------------------------------------

function drawContain(ctx, img, x, y, w, h) {
  const s = Math.min(w / img.naturalWidth, h / img.naturalHeight);
  const dw = img.naturalWidth * s, dh = img.naturalHeight * s;
  ctx.drawImage(img, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
}

async function partImageEl(type, name) {
  const part = catalogPart(type, name);
  if (part?.image) {
    try { return await withTimeout(loadImageEl(part.image), 4000, null); } catch { /* fall back to the icon */ }
  }
  const svg = partSvg(part || { type, name }, 160).replace("<svg ", '<svg xmlns="http://www.w3.org/2000/svg" ');
  try { return await loadImageEl("data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg)); } catch { return null; }
}

async function drawDeckImage(d) {
  const W = 1080, PAD = 56, HEAD = 210, ROW = 270, FOOT = 96;
  const combos = d.combos;
  const H = HEAD + combos.length * ROW + FOOT;
  const canvas = document.createElement("canvas");
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext("2d");
  await ensureShareFontsLoaded();

  ctx.fillStyle = SHARE_COLORS.bg;
  ctx.fillRect(0, 0, W, H);
  let g = ctx.createRadialGradient(160, 40, 0, 160, 40, 620);
  g.addColorStop(0, "rgba(189,236,63,.10)"); g.addColorStop(1, "rgba(189,236,63,0)");
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  g = ctx.createRadialGradient(W - 120, 0, 0, W - 120, 0, 620);
  g.addColorStop(0, "rgba(56,198,232,.13)"); g.addColorStop(1, "rgba(56,198,232,0)");
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);

  const f = decks.formatOf(d.format);
  const check = deckCheck(d);
  ctx.textAlign = "left"; ctx.textBaseline = "alphabetic";
  ctx.fillStyle = SHARE_COLORS.text;
  ctx.font = '700 56px "Chakra Petch"';
  ctx.fillText(shareTruncate(ctx, (d.name || "My deck").toUpperCase(), W - PAD * 2), PAD, PAD + 52);
  ctx.font = '600 24px "Inter"';
  ctx.fillStyle = SHARE_COLORS.muted;
  const sub = [`${f.label} format`, `${combos.length} bey${combos.length === 1 ? "" : "s"}`,
    check.points.total ? `${check.points.total} pts` : "", check.ok ? "✓ legal" : ""].filter(Boolean).join("  ·  ");
  ctx.fillText(sub, PAD, PAD + 98);
  ctx.fillStyle = shareSplitGradient(ctx, PAD, 0, W - PAD, 0);
  ctx.fillRect(PAD, HEAD - 44, W - PAD * 2, 4);

  const statsFor = combos.map((c) => decks.comboStats(c, catalogPart));
  const anyStats = statsFor.some(Boolean);
  const statMax = state.catalog?.statMax || 150;
  const partsW = anyStats ? 640 : W - PAD * 2 - 90;

  for (let i = 0; i < combos.length; i++) {
    const c = combos[i];
    const y0 = HEAD + i * ROW;
    shareNotchPath(ctx, PAD, y0, W - PAD * 2, ROW - 26, 18);
    ctx.fillStyle = SHARE_COLORS.panel2; ctx.fill();
    ctx.strokeStyle = SHARE_COLORS.line; ctx.lineWidth = 2; ctx.stroke();

    ctx.fillStyle = SHARE_COLORS.accent;
    ctx.font = 'italic 700 54px "Chakra Petch"';
    ctx.textAlign = "center";
    ctx.fillText(String(i + 1), PAD + 46, y0 + 72);

    // a CX build shows each blade part; an empty (optional) Over Blade is skipped
    const slots = decks.comboKeys(c).filter(([k]) => c[k] || !decks.isCx(c) || !decks.CX_OPTIONAL.includes(k));
    const colW = partsW / slots.length;
    const imgS = Math.min(140, colW - 12);
    const x0 = PAD + 90;
    for (let p = 0; p < slots.length; p++) {
      const [k, type] = slots[p];
      const cx = x0 + colW * p;
      if (c[k]) {
        const img = await partImageEl(type, c[k]);
        if (img) drawContain(ctx, img, cx + (colW - imgS) / 2, y0 + 22 + (140 - imgS) / 2, imgS, imgS);
      }
      ctx.textAlign = "center";
      ctx.fillStyle = SHARE_COLORS.muted;
      ctx.font = `600 ${slots.length > 3 ? 14 : 18}px "Inter"`;
      ctx.fillText(shareTruncate(ctx, type.toUpperCase(), colW - 8), cx + colW / 2, y0 + 190);
      ctx.fillStyle = SHARE_COLORS.text;
      ctx.font = `700 ${slots.length > 3 ? 20 : 26}px "Chakra Petch"`;
      const label = (k === "blade" ? deckBladeLabel(c) : c[k]) || (k === "ratchet" && decks.ratchetIntegrated(c, catalogPart) ? "Built-in" : "—");
      ctx.fillText(shareTruncate(ctx, label, colW - 16), cx + colW / 2, y0 + 222);
    }

    if (statsFor[i]) {
      const sx = PAD + 90 + partsW + 24, sw = W - PAD - 28 - sx;
      decks.STAT_KEYS.forEach(([k, label], r) => {
        const yy = y0 + 40 + r * 38;
        ctx.textAlign = "left";
        ctx.fillStyle = SHARE_COLORS.muted;
        ctx.font = '600 16px "Inter"';
        ctx.fillText(label.toUpperCase(), sx, yy);
        ctx.textAlign = "right";
        ctx.fillStyle = SHARE_COLORS.text;
        ctx.font = '700 18px "Chakra Petch"';
        ctx.fillText(String(statsFor[i][k] || 0), sx + sw, yy);
        ctx.fillStyle = SHARE_COLORS.panel;
        ctx.fillRect(sx, yy + 8, sw, 8);
        ctx.fillStyle = shareSplitGradient(ctx, sx, 0, sx + sw, 0);
        ctx.fillRect(sx, yy + 8, sw * Math.min(1, (statsFor[i][k] || 0) / statMax), 8);
      });
    }
  }

  ctx.textAlign = "left";
  ctx.fillStyle = SHARE_COLORS.text;
  ctx.font = '700 22px "Chakra Petch"';
  ctx.fillText("BEYBLADE X JOURNEY", PAD, H - 40);
  ctx.textAlign = "right";
  ctx.fillStyle = SHARE_COLORS.muted;
  ctx.font = '500 20px "Inter"';
  ctx.fillText(location.host + location.pathname.replace(/\/$/, ""), W - PAD, H - 40);
  return canvas;
}

async function shareDeckImage(d) {
  const box = document.createElement("div");
  box.className = "share-card-modal";
  box.innerHTML = `<p class="muted">Drawing your deck…</p>`;
  modal.open("Deck image", box);
  try {
    const canvas = await withTimeout(drawDeckImage(d), 15000, null);
    if (!canvas) throw new Error("Timed out drawing the deck");
    const blob = await withTimeout(new Promise((resolve) => canvas.toBlob(resolve, "image/png")), 5000, null);
    if (!blob) throw new Error("Couldn't export the image");
    const slug = catalog.slugify(d.name || "deck") || "deck";
    presentShareImage(box, {
      blob,
      fileName: `beyblade-x-${slug}.png`,
      text: `${d.name || "My Beyblade X deck"}: ${d.combos.map(deckComboLabel).join(" / ")}`,
      shareUrl: deckShareUrl(d),
      shareTitle: d.name || "My Beyblade X deck",
      alt: `Deck image for ${d.name || "this deck"}`,
    });
  } catch (err) {
    console.error(err);
    box.innerHTML = `<p class="form-error">Couldn't draw the deck image (${esc(err.message || "unknown error")}).</p>`;
  }
}

/** Known names for a part type: your own collection first, then the canonical meta list — deduped, case-insensitive. */
function mergedPartNames(type) {
  const mine = state.beys.filter((b) => b.type === type).map((b) => b.name);
  const mp = state.metaParts || {};
  const seen = new Set();
  const out = [];
  for (const raw of [...mine, ...(mp[type] || [])]) {
    const n = String(raw || "").trim();
    if (!n) continue;
    const k = n.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(n);
  }
  return out;
}

/**
 * A small filterable suggestion dropdown attached to a text input — a
 * from-scratch replacement for the native <datalist>, whose popup is
 * unreliable across browsers (notably Safari/mobile: no popup at all in
 * many versions even with options present). `getOptions()` is called fresh
 * every time the list opens, so it always reflects current state.
 */
function attachAutocomplete(input, getOptions) {
  let list = null;
  let items = [];
  let activeIndex = -1;
  let suppress = false;

  const close = () => {
    if (list) { list.remove(); list = null; }
    items = [];
    activeIndex = -1;
  };

  const place = () => {
    if (!list) return;
    const r = input.getBoundingClientRect();
    list.style.left = r.left + "px";
    list.style.top = (r.bottom + 4) + "px";
    list.style.width = r.width + "px";
  };

  const highlight = () => {
    if (!list) return;
    [...list.children].forEach((el, i) => el.classList.toggle("is-active", i === activeIndex));
    if (activeIndex >= 0) list.children[activeIndex]?.scrollIntoView({ block: "nearest" });
  };

  const select = (value) => {
    suppress = true;
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
    suppress = false;
    close();
  };

  const open = () => {
    if (suppress) return;
    const all = getOptions() || [];
    const q = input.value.trim().toLowerCase();
    items = (q ? all.filter((o) => o.toLowerCase().includes(q)) : all).slice(0, 30);
    if (!items.length) { close(); return; }
    if (!list) {
      list = document.createElement("div");
      list.className = "autocomplete-list";
      document.body.append(list);
    }
    activeIndex = -1;
    list.innerHTML = items.map((v) => `<button type="button" class="autocomplete-item">${esc(v)}</button>`).join("");
    [...list.children].forEach((el, i) =>
      el.addEventListener("pointerdown", (e) => { e.preventDefault(); select(items[i]); })
    );
    place();
  };

  input.addEventListener("focus", open);
  input.addEventListener("input", open);
  input.addEventListener("keydown", (e) => {
    if (!list) { if (e.key === "ArrowDown") open(); return; }
    if (e.key === "ArrowDown") { e.preventDefault(); activeIndex = Math.min(activeIndex + 1, items.length - 1); highlight(); }
    else if (e.key === "ArrowUp") { e.preventDefault(); activeIndex = Math.max(activeIndex - 1, 0); highlight(); }
    else if (e.key === "Enter") { if (activeIndex >= 0) { e.preventDefault(); select(items[activeIndex]); } }
    else if (e.key === "Escape") close();
  });
  input.addEventListener("blur", () => setTimeout(close, 150));
  addEventListener("resize", place);
  document.addEventListener("scroll", place, true);
}

// ---------------------------------------------------------------------------
// Meta — curated tier list + community combo ratings
// ---------------------------------------------------------------------------
function ownsPart(name) {
  const n = String(name || "").trim().toLowerCase();
  return !!n && state.beys.some((b) => (b.name || "").trim().toLowerCase() === n);
}

async function loadMeta() {
  const [curated, community, votes] = await Promise.all([
    meta.loadCurated(),
    meta.listCombos().catch(() => []),
    store.list("metaVotes").catch(() => []),
  ]);
  state.myVotes = {};
  for (const v of votes) state.myVotes[v.id] = v.tier;

  const byKey = new Map();
  for (const c of curated.combos || []) {
    const key = meta.comboKey(c.blade, c.ratchet, c.bit);
    byKey.set(key, {
      key, blade: c.blade, ratchet: c.ratchet, bit: c.bit, role: c.role || "",
      officialTier: c.tier || null, trend: c.trend || null, note: c.note || "",
      tally: {}, count: 0,
    });
  }
  for (const c of community) {
    const cur = byKey.get(c.key);
    if (cur) { cur.tally = c.tally || {}; cur.count = c.count || 0; }
    else byKey.set(c.key, {
      key: c.key, blade: c.blade, ratchet: c.ratchet, bit: c.bit, role: c.role || "",
      officialTier: null, trend: "new", note: "",
      tally: c.tally || {}, count: c.count || 0, addedByName: c.addedByName,
    });
  }

  state.meta = {
    updated: curated.updated,
    refreshedAt: curated.refreshedAt || null,
    note: curated.note,
    roles: curated.roles || ["Attack", "Stamina", "Defense", "Balance"],
    partsSource: curated.partsSource || null,
    blades: curated.blades || [],
    ratchets: curated.ratchets || [],
    bits: curated.bits || [],
    combos: [...byKey.values()].map((c) => ({
      ...c,
      cons: meta.consensus(c.tally, c.count),
      owned: [c.blade, c.ratchet, c.bit].filter(ownsPart).length,
    })),
  };
}

const TIER_RANK = { S: 0, A: 1, B: 2, C: 3, D: 4 };

function renderMeta(main) {
  if (!state.meta) {
    main.innerHTML = `<div class="view-head"><h1>Meta</h1></div><div class="empty">Loading the meta…</div>`;
    loadMeta().then(() => { if (state.view === "meta") renderMeta(main); })
      .catch((err) => { main.innerHTML = `<div class="view-head"><h1>Meta</h1></div><div class="empty">${esc(err.message || "Couldn't load the meta.")}</div>`; });
    return;
  }

  const m = state.meta;
  const tabs = [["combos", "Combos"], ["blades", "Blades"], ["ratchets", "Ratchets"], ["bits", "Bits"]];

  main.innerHTML = `
    <div class="view-head">
      <h1>Meta</h1>
      <button class="btn btn-primary" id="add-combo">+ Add combo</button>
    </div>
    <p class="muted small">${esc(m.note)}
      <b>${m.refreshedAt ? `Combos refreshed weekly — last: ${fmtDate((m.refreshedAt || "").slice(0, 10))}.` : `Snapshot: ${esc(m.updated)}.`}</b></p>
    <div class="seg" id="meta-tabs">
      ${tabs.map(([k, l]) => `<button class="seg-btn${state.metaTab === k ? " is-active" : ""}" data-mt="${k}">${l}</button>`).join("")}
    </div>
    <div id="meta-panel"></div>
  `;

  $("#add-combo").addEventListener("click", () => addComboForm());
  $$("#meta-tabs .seg-btn").forEach((b) =>
    b.addEventListener("click", () => { state.metaTab = b.dataset.mt; renderMeta(main); })
  );

  const panel = $("#meta-panel");
  if (state.metaTab === "combos") metaCombosPanel(panel);
  else metaPartsPanel(panel, state.metaTab);
}

const TREND_MARK = { up: "▲", down: "▼", new: "★", same: "" };

function metaTierRank(c) {
  return TIER_RANK[c.officialTier] ?? (c.cons.letter ? TIER_RANK[c.cons.letter] : 9);
}

function metaCombosPanel(panel) {
  const rows = [...state.meta.combos];
  const sort = state.metaSort;
  rows.sort((a, b) => {
    if (sort === "tier") return metaTierRank(a) - metaTierRank(b) || b.cons.score - a.cons.score;
    if (sort === "votes") return b.cons.count - a.cons.count;
    if (sort === "owned") return b.owned - a.owned || metaTierRank(a) - metaTierRank(b);
    return b.cons.score - a.cons.score || metaTierRank(a) - metaTierRank(b);
  });

  panel.innerHTML = `
    <div class="filter-bar">
      <label class="muted small">Sort</label>
      <select id="meta-sort">
        <option value="community"${sort === "community" ? " selected" : ""}>Live community rating</option>
        <option value="tier"${sort === "tier" ? " selected" : ""}>This week's tier</option>
        <option value="votes"${sort === "votes" ? " selected" : ""}>Most votes</option>
        <option value="owned"${sort === "owned" ? " selected" : ""}>Parts I own</option>
      </select>
    </div>
    <div class="card-list">
      ${rows.map((c) => {
        const mine = state.myVotes[c.key];
        const trend = TREND_MARK[c.trend] || "";
        return `<article class="card meta-combo">
          <div class="card-main">
            <div class="match-top">
              ${c.officialTier ? `<span class="tier tier--${c.officialTier}">${c.officialTier}</span>` : ""}
              ${trend ? `<span class="trend trend--${c.trend}" title="${c.trend === "up" ? "moved up this week" : c.trend === "down" ? "moved down this week" : "new this week"}">${trend}</span>` : ""}
              <h3>${esc([c.blade, c.ratchet, c.bit].filter(Boolean).join(" "))}</h3>
            </div>
            <div class="chips">
              ${c.role ? `<span class="chip">${esc(c.role)}</span>` : ""}
              ${c.cons.letter ? `<span class="chip chip--accent">Live ${c.cons.letter} · ${c.cons.score.toFixed(1)} (${c.cons.count})</span>` : `<span class="chip">Unrated</span>`}
              <span class="chip${c.owned === 3 ? " chip--accent" : ""}">Own ${c.owned}/3</span>
            </div>
            ${c.note ? `<p class="card-notes">${esc(c.note)}</p>` : ""}
            <div class="tier-vote" data-key="${esc(c.key)}">
              <span class="muted small">Your rating:</span>
              ${meta.TIERS.map((t) => `<button class="tier-btn${mine === t ? " is-mine" : ""}" data-tier="${t}">${t}</button>`).join("")}
            </div>
          </div>
          <div class="card-actions">
            <button class="btn btn-ghost btn-sm" data-deck='${esc(JSON.stringify({ blade: c.blade, ratchet: c.ratchet, bit: c.bit }))}'>+ Deck</button>
          </div>
        </article>`;
      }).join("")}
    </div>`;

  $("#meta-sort").addEventListener("change", (e) => { state.metaSort = e.target.value; renderMeta($("#main")); });

  $$(".tier-vote .tier-btn", panel).forEach((b) =>
    b.addEventListener("click", (e) => {
      const key = e.target.closest(".tier-vote").dataset.key;
      const combo = state.meta.combos.find((c) => c.key === key);
      const tier = b.dataset.tier;
      runBtn(b, tier, async () => {
        await meta.castVote(combo, tier);
        await store.setOne("metaVotes", key, { tier });
        await loadMeta();
        renderMeta($("#main"));
        toast(`Rated ${combo.blade} ${tier}.`);
      });
    })
  );

  $$("[data-deck]", panel).forEach((b) =>
    b.addEventListener("click", () => {
      try { openDeckBuilder(null, JSON.parse(b.dataset.deck)); } catch { openDeckBuilder(); }
    })
  );
}

// Blade / Ratchet / Bit rankings, snapshotted from BBX Weekly (see
// data/meta.json → partsSource). Role and line come from the parts catalog.
function metaPartsPanel(panel, kind) {
  const type = { blades: "Blade", ratchets: "Ratchet", bits: "Bit" }[kind];
  const src = state.meta.partsSource;
  const items = (state.meta[kind] || []).map((i) => {
    const part = catalogPart(type, i.name);
    return { ...i, part, role: i.role || part?.role || "", line: i.line || part?.system || "" };
  });
  const roles = ["", ...state.meta.roles];
  state.metaRoleFilter = state.metaRoleFilter || "";
  const rf = state.metaRoleFilter;
  const hasRoles = items.some((i) => i.role);
  const filtered = rf ? items.filter((i) => i.role === rf) : items;
  const top = Math.max(1, ...items.map((i) => i.score || 0));

  panel.innerHTML = `
    ${hasRoles ? `<div class="filter-bar">
      ${roles.map((r) => `<button class="chip${rf === r ? " chip--accent" : ""}" data-role="${esc(r)}">${r || "All"}</button>`).join("")}
    </div>` : ""}
    <section class="panel">
      <h2>Top ${items.length} ${esc(kind)}</h2>
      ${src ? `<p class="muted small">${esc(src.metric)}: ${esc(src.basis)} —
        ${esc(src.events)} events, ${fmtDate(src.start)} – ${fmtDate(src.end)}.
        Source: <a href="${esc(src.url)}" target="_blank" rel="noopener">${esc(src.name)}</a> (${esc(src.week)}).</p>` : ""}
      ${filtered.length ? `<ol class="rank-list">
        ${filtered.map((i) => `<li>
          <span class="rank-num">#${i.rank}</span>
          ${partIcon(i.part || { type, name: i.name }, 32)}
          <div class="rank-main">
            <div><b>${esc(i.name)}</b>${i.line ? ` <span class="chip">${esc(i.line)}</span>` : ""}${i.role ? ` <span class="chip">${esc(i.role)}</span>` : ""}
              ${ownsPart(i.name) ? ` <span class="chip chip--accent">owned</span>` : ""}</div>
            <div class="bar"><span style="width:${Math.round(((i.score || 0) / top) * 100)}%"></span></div>
          </div>
          <span class="rank-score" title="${esc(src ? src.metric : "Score")}">${i.score ?? "—"}</span>
          <span class="trend trend--${esc(i.trend || "same")}" title="${i.trend === "up" ? "moved up" : i.trend === "down" ? "moved down" : "no change"}">${TREND_MARK[i.trend] || ""}</span>
        </li>`).join("")}
      </ol>` : `<p class="muted">No ${esc(kind)} with that role in the top ${items.length}.</p>`}
    </section>
  `;

  $$("[data-role]", panel).forEach((b) =>
    b.addEventListener("click", () => { state.metaRoleFilter = b.dataset.role; renderMeta($("#main")); })
  );
}

function addComboForm() {
  const { form, values } = buildForm([
    { name: "blade", label: "Blade", required: true, placeholder: "e.g. Dran Buster" },
    { name: "ratchet", label: "Ratchet", required: true, placeholder: "e.g. 3-60" },
    { name: "bit", label: "Bit", required: true, placeholder: "e.g. Flat" },
    { name: "role", label: "Role", type: "select", options: ["Attack", "Stamina", "Defense", "Balance"].map((v) => ({ value: v, label: v })) },
  ], {});
  attachAutocomplete(form.querySelector('[name="blade"]'), () => mergedPartNames("Blade"));
  attachAutocomplete(form.querySelector('[name="ratchet"]'), () => mergedPartNames("Ratchet"));
  attachAutocomplete(form.querySelector('[name="bit"]'), () => mergedPartNames("Bit"));

  bindSubmit(form, async () => {
    const v = values();
    const combo = { blade: v.blade.trim(), ratchet: v.ratchet.trim(), bit: v.bit.trim(), role: v.role };
    await meta.addCombo(combo);
    await loadMeta();
    modal.close();
    state.metaTab = "combos";
    renderMeta($("#main"));
    toast("Combo added — rate it to seed the tier.");
  });
  modal.open("Add a combo to the meta list", form);
}

// ---------------------------------------------------------------------------
// Team
// ---------------------------------------------------------------------------
function isTeamOwner() {
  return state.team && auth.currentUser && state.team.ownerUid === auth.currentUser.uid;
}

function myMemberRow() {
  return auth.currentUser
    ? state.teamMembers.find((m) => m.uid === auth.currentUser.uid) || null
    : null;
}

/** Owner, or a member the owner promoted to "editor". */
function canManageTeam() {
  if (isTeamOwner()) return true;
  const me = myMemberRow();
  return !!me && me.role === "editor";
}

function renderTeam(main) {
  if (!state.team) return renderTeamJoin(main);

  const t = state.team;
  const tabs = [
    ["roster", "Roster"],
    ["battles", "Team battles"],
    ["events", "Team events"],
    ["about", "About / settings"],
  ];

  main.innerHTML = `
    <div class="view-head">
      <h1>${esc(t.name)}${t.tag ? ` <span class="muted">[${esc(t.tag)}]</span>` : ""}</h1>
      <button class="btn btn-ghost btn-sm" id="copy-code">Invite code: ${esc(t.inviteCode)}</button>
    </div>

    ${state.availableTeams?.length > 1 ? `
      <label class="field"><span>Active team</span><select id="select-team">
        ${state.availableTeams.map((item) => `<option value="${esc(item.id)}" ${item.id === t.id ? "selected" : ""}>${esc(item.name)}</option>`).join("")}
      </select></label>` : ""}
    <div class="team-banner" style="--team:${cssColor(t.color)}">
      <div class="team-crest">${esc((t.tag || t.name || "T").slice(0, 3).toUpperCase())}</div>
      <div>
        <div class="identity-meta">${esc([t.region, t.founded ? "est. " + t.founded : ""].filter(Boolean).join(" · ") || "—")}</div>
        ${t.bio ? `<p class="card-notes">${esc(t.bio)}</p>` : ""}
      </div>
      <div class="identity-main"><span>Members</span><b>${state.teamMembers.length}</b></div>
    </div>

    <div class="seg" id="team-tabs">
      ${tabs.map(([k, label]) => `<button class="seg-btn${state.teamTab === k ? " is-active" : ""}" data-tt="${k}">${label}</button>`).join("")}
    </div>

    <div id="team-panel"></div>
  `;

  $("#select-team")?.addEventListener("change", async (event) => {
    const select = event.currentTarget;
    const teamId = select.value;
    select.disabled = true;
    try {
      await store.setOne("profile", "main", { teamId });
      state.profile.teamId = teamId;
      state.teamTab = "roster";
      await refreshTeam();
      if (state.view === "team") renderTeam(main);
    } catch (error) {
      select.value = t.id;
      toast(error.message || "Could not switch teams.", "err");
    } finally {
      select.disabled = false;
    }
  });
  $("#copy-code").addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(t.inviteCode); toast("Invite code copied."); }
    catch { toast(t.inviteCode, "warn"); }
  });
  $$("#team-tabs .seg-btn").forEach((b) =>
    b.addEventListener("click", () => { state.teamTab = b.dataset.tt; renderTeam(main); })
  );

  const panel = $("#team-panel");
  ({
    roster: teamRoster,
    battles: teamBattles,
    events: teamEvents,
    about: teamAbout,
  }[state.teamTab] || teamRoster)(panel);
}

function cssColor(c) {
  return /^#[0-9a-f]{3,8}$/i.test(String(c || "")) ? c : "#2b7dff";
}

function teamRoster(panel) {
  const rows = [...state.teamMembers].map((m) => {
    const s = m.stats || {};
    const mw = Number(s.matchW || 0), ml = Number(s.matchL || 0);
    return { ...m, mw, ml, total: mw + ml, rate: mw + ml ? mw / (mw + ml) : 0,
      gw: Number(s.gameW || 0), gl: Number(s.gameL || 0), tn: Number(s.tournaments || 0), best: s.bestPlacement };
  }).sort((a, b) => b.rate - a.rate || b.total - a.total);

  const owner = isTeamOwner();
  panel.innerHTML = `
    <div class="row-between">
      <p class="muted small">Ranked by match win rate. Records update when each member logs matches.</p>
      <div class="head-actions" style="flex-wrap:wrap">
        <button class="btn btn-ghost btn-sm" id="sync-stats">Sync my record</button>
        ${owner ? '<button class="btn btn-primary btn-sm" id="add-team-member">Add member</button>' : ""}
      </div>
    </div>
    <section class="panel">
      <div class="table-wrap"><table class="data-table">
        <thead><tr><th>#</th><th>Blader</th><th>Matches</th><th>Win rate</th><th>Games</th><th>Events</th><th>Best</th>${owner ? "<th>Manage</th>" : ""}</tr></thead>
        <tbody>
          ${rows.map((r, i) => `<tr>
            <td>${i + 1}</td>
            <td><span class="roster-name">${avatarHtml(r.bladerName, r.photo, "avatar--sm")}<span>${esc(r.bladerName || "Blader")}</span></span>${r.role === "owner" ? ` <span class="chip chip--accent">owner</span>` : ""}${r.role === "editor" ? ` <span class="chip chip--accent">editor</span>` : ""}${r.uid === auth.currentUser.uid ? ` <span class="chip">you</span>` : ""}</td>
            <td>${r.mw}–${r.ml}</td>
            <td><div class="mini-bar"><span style="width:${Math.round(r.rate * 100)}%"></span></div> ${Math.round(r.rate * 100)}%</td>
            <td>${r.gw}–${r.gl}</td>
            <td>${r.tn}</td>
            <td>${r.best ? ordinal(r.best) : "—"}</td>
            ${owner ? `<td class="row-actions">${r.uid === state.team.ownerUid ? "<span class='muted'>—</span>" : `
              <button class="btn-link" data-role="${r.uid}" data-to="${r.role === "editor" ? "member" : "editor"}">${r.role === "editor" ? "revoke editor" : "make editor"}</button>
              <button class="btn-link danger" data-kick="${r.uid}">remove</button>`}</td>` : ""}
          </tr>`).join("")}
        </tbody>
      </table></div>
      ${owner ? `<p class="muted small">Editors can change team info and regenerate the invite code. Only you can remove members or delete the team.</p>` : ""}
    </section>
  `;
  $("#add-team-member")?.addEventListener("click", () => teamMemberForm(state.team.id));
  $("#sync-stats").addEventListener("click", (e) =>
    runBtn(e.currentTarget, "Syncing…", async () => {
      await publishMyStats();
      await refreshTeam();
      renderTeam($("#main"));
      toast("Your record is up to date.");
    })
  );
  $$("[data-role]", panel).forEach((b) =>
    b.addEventListener("click", (e) =>
      runBtn(e.currentTarget, "…", async () => {
        await teams.setMemberRole(state.team.id, b.dataset.role, b.dataset.to);
        await refreshTeam();
        renderTeam($("#main"));
        toast(b.dataset.to === "editor" ? "Member can now edit team info." : "Editor access removed.");
      })
    )
  );
  $$("[data-kick]", panel).forEach((b) =>
    b.addEventListener("click", () => confirmTeamAction(
      "Remove member", "Remove this blader from the team?",
      async () => { await teams.removeMember(state.team.id, b.dataset.kick); await refreshTeam(); renderTeam($("#main")); toast("Member removed."); }
    ))
  );
}

function teamMemberForm(teamId) {
  const { form, values } = buildForm([
    { name: "code", label: "Player’s friend code", required: true, placeholder: "ABC123" },
  ]);
  const input = form.elements.code;
  input.maxLength = 6;
  input.autocapitalize = "characters";
  input.autocomplete = "off";
  const button = form.querySelector(".form-actions button");
  button.textContent = "Add member";
  const error = document.createElement("p");
  error.className = "form-error";
  error.setAttribute("role", "alert");
  error.hidden = true;
  form.querySelector(".form-actions").before(error);
  bindSubmit(form, async () => {
    error.hidden = true;
    try {
      const name = await teams.addMemberByFriendCode(teamId, values().code);
      await refreshTeam();
      if (state.view === "team") renderTeam($("#main"));
      if (form.isConnected && !form.closest("[hidden]")) modal.close();
      toast(`${name} added to the team.`);
    } catch (err) {
      error.textContent = err.message || "Could not add this player.";
      error.hidden = false;
    }
  });
  modal.open("Add team member", form);
}

function teamBattles(panel) {
  const rows = state.teamBattles;
  panel.innerHTML = `
    <div class="row-between">
      <p class="muted small">3v3 and squad battles against other teams.</p>
      <button class="btn btn-primary btn-sm" id="add-battle">+ Log team battle</button>
    </div>
    ${rows.length === 0 ? `<div class="empty">No team battles logged yet.</div>` : `
    <div class="card-list">
      ${rows.map((b) => {
        const res = b.teamResult || autoTeamResult(b);
        return `<article class="card">
          <div class="card-main">
            <div class="match-top">
              <span class="result-badge result-badge--${res === "W" ? "w" : res === "L" ? "l" : "x"}">${res || "—"}</span>
              <h3>vs ${esc(b.opponentTeam || "Unknown team")}</h3>
              ${b.format ? `<span class="score">${esc(b.format)}</span>` : ""}
            </div>
            <p class="muted">${fmtDate(b.date)}${b.event ? " · " + esc(b.event) : ""}${b.createdByName ? " · logged by " + esc(b.createdByName) : ""}</p>
            ${(b.lineup || []).length ? `<div class="game-line">
              ${b.lineup.map((l) => `<span class="game-tag game-tag--${l.result === "W" ? "w" : "l"}">${esc(l.player || "?")} ${l.result || "?"}${l.opponent ? " vs " + esc(l.opponent) : ""}</span>`).join("")}
            </div>` : ""}
            ${b.notes ? `<p class="card-notes">${esc(b.notes)}</p>` : ""}
          </div>
          <div class="card-actions">
            <button class="btn btn-ghost btn-sm" data-edit="${b.id}">Edit</button>
            <button class="btn btn-ghost btn-sm danger" data-del="${b.id}">Delete</button>
          </div>
        </article>`;
      }).join("")}
    </div>`}
  `;
  $("#add-battle").addEventListener("click", () => battleForm());
  $$("[data-edit]", panel).forEach((b) =>
    b.addEventListener("click", () => battleForm(state.teamBattles.find((x) => x.id === b.dataset.edit)))
  );
  $$("[data-del]", panel).forEach((b) =>
    b.addEventListener("click", () => confirmTeamAction(
      "Delete battle", "Delete this team battle?",
      async () => { await teams.removeBattle(state.team.id, b.dataset.del); await refreshTeam(); renderTeam($("#main")); toast("Battle deleted."); }
    ))
  );
}

function autoTeamResult(b) {
  const w = (b.lineup || []).filter((l) => l.result === "W").length;
  const l = (b.lineup || []).filter((l) => l.result === "L").length;
  if (!w && !l) return "";
  return w === l ? "D" : w > l ? "W" : "L";
}

function battleForm(existing) {
  const lineup = structuredClone(existing?.lineup || [{}, {}, {}]);
  const memberNames = state.teamMembers.map((m) => m.bladerName || "Blader");

  const lineupSection = () => {
    const box = document.createElement("div");
    box.className = "games-editor";
    const draw = () => {
      box.innerHTML = `<div class="field"><span>Line-up (your blader · result · their blader)</span></div>`;
      lineup.forEach((l, i) => {
        const row = document.createElement("div");
        row.className = "lineup-edit-row";
        row.innerHTML = `
          <input placeholder="Your blader" value="${esc(l.player || "")}" data-k="player" list="team-members-list" />
          <select data-k="result">
            <option value="">?</option>
            <option value="W"${l.result === "W" ? " selected" : ""}>Win</option>
            <option value="L"${l.result === "L" ? " selected" : ""}>Loss</option>
          </select>
          <input placeholder="Their blader" value="${esc(l.opponent || "")}" data-k="opponent" />
          <button type="button" class="btn btn-ghost btn-sm danger" data-rm="${i}">✕</button>`;
        row.querySelectorAll("[data-k]").forEach((inp) =>
          inp.addEventListener("input", (e) => (lineup[i][e.target.dataset.k] = e.target.value)));
        row.querySelector("[data-rm]").addEventListener("click", () => { lineup.splice(i, 1); draw(); });
        box.append(row);
      });
      const add = document.createElement("button");
      add.type = "button"; add.className = "btn btn-ghost btn-sm"; add.textContent = "+ Add blader";
      add.addEventListener("click", () => { lineup.push({}); draw(); });
      box.append(add);
      const dl = document.createElement("datalist");
      dl.id = "team-members-list";
      memberNames.forEach((n) => { const o = document.createElement("option"); o.value = n; dl.append(o); });
      box.append(dl);
    };
    draw();
    return box;
  };

  const { form, values } = buildForm([
    { name: "date", label: "Date", type: "date", default: today() },
    { name: "opponentTeam", label: "Opponent team", required: true, placeholder: "Team name" },
    { name: "format", label: "Format", type: "select", options: ["3v3", "5v5", "1v1", "2v2", "Other"].map((v) => ({ value: v, label: v })) },
    { name: "event", label: "Event (optional)", placeholder: "League night, regional…" },
    { type: "custom", render: lineupSection },
    { name: "teamResult", label: "Team result", type: "select", options: [
      { value: "", label: "Auto from line-up" }, { value: "W", label: "Win" }, { value: "L", label: "Loss" }, { value: "D", label: "Draw" },
    ] },
    { name: "notes", label: "Notes", type: "textarea" },
  ], existing || {});

  bindSubmit(form, async () => {
    const v = values();
    const clean = lineup.filter((l) => (l.player || "").trim() || l.result);
    const data = {
      date: v.date || "",
      opponentTeam: v.opponentTeam.trim(),
      format: v.format,
      event: v.event.trim(),
      lineup: clean.map((l) => ({ player: (l.player || "").trim(), result: l.result || "", opponent: (l.opponent || "").trim() })),
      teamResult: v.teamResult,
      notes: v.notes.trim(),
      createdByName: displayName(),
    };
    try {
      if (existing) await teams.updateBattle(state.team.id, existing.id, data);
      else await teams.addBattle(state.team.id, data);
      await refreshTeam();
      modal.close();
      renderTeam($("#main"));
      toast("Saved.");
    } catch (err) { console.error(err); toast(err.message || "Could not save.", "err"); }
  });
  modal.open(existing ? "Edit team battle" : "Log team battle", form);
}

function teamEvents(panel) {
  const rows = state.teamEvents;
  panel.innerHTML = `
    <div class="row-between">
      <p class="muted small">Tournaments your team entered as a squad.</p>
      <button class="btn btn-primary btn-sm" id="add-event">+ Add team event</button>
    </div>
    ${rows.length === 0 ? `<div class="empty">No team events yet.</div>` : `
    <div class="card-list">
      ${rows.map((ev) => `<article class="card">
        <div class="card-main">
          <h3>${esc(ev.name || "Untitled event")}</h3>
          <p class="muted">${fmtDate(ev.date)}${ev.location ? " · " + esc(ev.location) : ""}${ev.format ? " · " + esc(ev.format) : ""}</p>
          <div class="chips">
            ${ev.placement ? `<span class="chip chip--accent">${esc(ordinalMaybe(ev.placement))}</span>` : ""}
            ${ev.wins != null || ev.losses != null ? `<span class="chip">${Number(ev.wins || 0)}–${Number(ev.losses || 0)}</span>` : ""}
            ${ev.roster ? `<span class="chip">${esc(ev.roster)}</span>` : ""}
          </div>
          ${ev.notes ? `<p class="card-notes">${esc(ev.notes)}</p>` : ""}
        </div>
        <div class="card-actions">
          <button class="btn btn-ghost btn-sm" data-edit="${ev.id}">Edit</button>
          <button class="btn btn-ghost btn-sm danger" data-del="${ev.id}">Delete</button>
        </div>
      </article>`).join("")}
    </div>`}
  `;
  $("#add-event").addEventListener("click", () => teamEventForm());
  $$("[data-edit]", panel).forEach((b) =>
    b.addEventListener("click", () => teamEventForm(state.teamEvents.find((x) => x.id === b.dataset.edit)))
  );
  $$("[data-del]", panel).forEach((b) =>
    b.addEventListener("click", () => confirmTeamAction(
      "Delete event", "Delete this team event?",
      async () => { await teams.removeEvent(state.team.id, b.dataset.del); await refreshTeam(); renderTeam($("#main")); toast("Event deleted."); }
    ))
  );
}

function teamEventForm(existing) {
  const { form, values } = buildForm([
    { name: "name", label: "Event name", required: true, placeholder: "Regional Team Cup" },
    { name: "date", label: "Date", type: "date", default: today() },
    { name: "location", label: "Location" },
    { name: "format", label: "Format", type: "select", options: ["3v3", "5v5", "Team Swiss", "Other"].map((v) => ({ value: v, label: v })) },
    { name: "placement", label: "Team placement (number)", type: "number", min: 1 },
    { name: "wins", label: "Wins", type: "number", min: 0 },
    { name: "losses", label: "Losses", type: "number", min: 0 },
    { name: "roster", label: "Roster (names)", placeholder: "Bird, Rin, Ohtori" },
    { name: "notes", label: "Notes", type: "textarea" },
  ], existing || {});
  bindSubmit(form, async () => {
    const v = values();
    const data = {
      name: v.name.trim(), date: v.date || "", location: v.location.trim(), format: v.format,
      placement: v.placement === "" ? null : Number(v.placement),
      wins: v.wins === "" ? null : Number(v.wins),
      losses: v.losses === "" ? null : Number(v.losses),
      roster: v.roster.trim(), notes: v.notes.trim(), createdByName: displayName(),
    };
    try {
      if (existing) await teams.updateEvent(state.team.id, existing.id, data);
      else await teams.addEvent(state.team.id, data);
      await refreshTeam();
      modal.close();
      renderTeam($("#main"));
      toast("Saved.");
    } catch (err) { console.error(err); toast(err.message || "Could not save.", "err"); }
  });
  modal.open(existing ? "Edit team event" : "Add team event", form);
}

function teamAbout(panel) {
  const t = state.team;
  const owner = isTeamOwner();
  const manage = canManageTeam();
  const editors = state.teamMembers.filter((m) => m.role === "editor").map((m) => m.bladerName || "Blader");
  panel.innerHTML = `
    <section class="panel">
      <h2>Team info</h2>
      <dl class="kv">
        <dt>Name</dt><dd>${esc(t.name)}</dd>
        <dt>Tag</dt><dd>${esc(t.tag || "—")}</dd>
        <dt>Region</dt><dd>${esc(t.region || "—")}</dd>
        <dt>Founded</dt><dd>${esc(t.founded || "—")}</dd>
        <dt>Invite code</dt><dd><code>${esc(t.inviteCode)}</code></dd>
        <dt>Editors</dt><dd>${editors.length ? esc(editors.join(", ")) : "<span class='muted'>none — owner only</span>"}</dd>
      </dl>
      ${t.bio ? `<p class="card-notes">${esc(t.bio)}</p>` : ""}
      ${!manage ? `<p class="muted small">Only the owner${editors.length ? " and editors" : ""} can change team info. ${owner ? "" : "Ask the owner to make you an editor from the Roster tab."}</p>` : ""}
    </section>
    <div class="row-between">
      ${manage ? `<button class="btn btn-ghost btn-sm" id="edit-team">Edit team</button>
                  <button class="btn btn-ghost btn-sm" id="new-code">Regenerate invite code</button>` : ""}
      ${owner ? `<button class="btn btn-ghost btn-sm danger" id="del-team">Delete team</button>` : ""}
      ${!owner ? `<button class="btn btn-ghost btn-sm danger" id="leave-team">Leave team</button>` : ""}
    </div>
  `;
  if (manage) {
    $("#edit-team").addEventListener("click", () => teamForm(t));
    $("#new-code").addEventListener("click", () => confirmTeamAction(
      "Regenerate code", "The old invite code stops working immediately. Continue?",
      async () => { await teams.regenerateCode(t.id, t.inviteCode); await refreshTeam(); renderTeam($("#main")); toast("New invite code generated."); }
    ));
  }
  if (owner) {
    $("#del-team").addEventListener("click", () => confirmTeamAction(
      "Delete team", "This permanently deletes the team, its roster, battles and events for everyone. This can't be undone.",
      async () => {
        await teams.deleteTeam(t.id);
        await store.setOne("profile", "main", { teamId: "" });
        state.profile.teamId = "";
        await refreshTeam();
        renderTeam($("#main"));
        toast("Team deleted.");
      }
    ));
  } else {
    $("#leave-team").addEventListener("click", () => confirmTeamAction(
      "Leave team", "Leave this team? Your personal journey data stays with you.",
      async () => {
        await teams.leaveTeam(t.id);
        await store.setOne("profile", "main", { teamId: "" });
        state.profile.teamId = "";
        await refreshTeam();
        renderTeam($("#main"));
        toast("You left the team.");
      }
    ));
  }
}

function renderTeamJoin(main) {
  main.innerHTML = `
    <div class="view-head"><h1>Team</h1></div>
    <div class="panel-row">
      <section class="panel">
        <h2>Join a team</h2>
        <p class="muted small">Ask a teammate for the 6-character invite code.</p>
        <form id="join-form" class="entry-form">
          <label class="field"><span>Invite code</span><input id="join-code" maxlength="6" placeholder="ABC123" style="text-transform:uppercase" required /></label>
          <div class="form-actions"><button class="btn btn-primary">Join team</button></div>
        </form>
      </section>
      <section class="panel">
        <h2>Start a team</h2>
        <p class="muted small">You'll be the owner and get an invite code to share.</p>
        <div class="form-actions"><button class="btn btn-primary" id="create-team">Create a team</button></div>
      </section>
    </div>
  `;
  $("#create-team").addEventListener("click", () => teamForm());
  bindSubmit($("#join-form"), async () => {
    const code = $("#join-code").value;
    const teamId = await teams.joinTeam(code, displayName());
    await store.setOne("profile", "main", { teamId });
    state.profile.teamId = teamId;
    await refreshTeam();
    await publishPresence();
    await refreshTeam();
    state.teamTab = "roster";
    renderTeam(main);
    toast("Welcome to the team!");
  });
}

function teamForm(existing) {
  const { form, values } = buildForm([
    { name: "name", label: "Team name", required: true, placeholder: "Persona Studio" },
    { name: "tag", label: "Tag (short)", placeholder: "PSN", default: "" },
    { name: "region", label: "Region / city" },
    { name: "founded", label: "Founded (year)", placeholder: "2025" },
    { name: "color", label: "Accent colour", type: "color", default: "#2b7dff" },
    { name: "bio", label: "Bio", type: "textarea", placeholder: "Who you are, how you roll…" },
  ], existing || {});
  bindSubmit(form, async () => {
    const v = values();
    const data = {
      name: v.name.trim(), tag: v.tag.trim().toUpperCase().slice(0, 5),
      region: v.region.trim(), founded: v.founded.trim(),
      color: v.color || "#2b7dff", bio: v.bio.trim(),
    };
    try {
      if (existing) {
        await teams.updateTeam(existing.id, data);
      } else {
        const teamId = await teams.createTeam(data, displayName());
        await store.setOne("profile", "main", { teamId });
        state.profile.teamId = teamId;
        state.teamTab = "roster";
      }
      await refreshTeam();
      await publishPresence();
      await refreshTeam();
      modal.close();
      renderTeam($("#main"));
      toast(existing ? "Team updated." : "Team created.");
    } catch (err) {
      console.error(err);
      toast(err.message || "Could not save team.", "err");
    }
  });
  modal.open(existing ? "Edit team" : "Create a team", form);
}

function confirmTeamAction(title, message, run) {
  const box = document.createElement("div");
  box.innerHTML = `<p>${esc(message)}</p>
    <div class="form-actions">
      <button class="btn btn-ghost" data-cancel>Cancel</button>
      <button class="btn btn-danger" data-go>Confirm</button>
    </div>`;
  box.querySelector("[data-cancel]").addEventListener("click", modal.close);
  box.querySelector("[data-go]").addEventListener("click", (e) =>
    runBtn(e.currentTarget, "Working…", async () => { await run(); modal.close(); })
  );
  modal.open(title, box);
}

// ---------------------------------------------------------------------------
// Friends
// ---------------------------------------------------------------------------
function friendRate(s) {
  const w = Number(s?.matchW || 0), l = Number(s?.matchL || 0);
  return w + l ? w / (w + l) : 0;
}

function renderFriends(main) {
  const me = auth.currentUser.uid;
  const code = state.profile.friendCode || "…";
  const incoming = state.friendReqIn;
  const outgoing = state.friendReqOut;

  const friendRows = state.friends
    .map((f) => {
      const otherUid = (f.uids || []).find((u) => u !== me);
      return { otherUid, card: state.friendCards[otherUid] || null };
    })
    .filter((r) => r.otherUid)
    .sort((a, b) => friendRate(b.card?.stats) - friendRate(a.card?.stats));

  main.innerHTML = `
    <div class="view-head"><h1>Friends</h1></div>

    <div class="panel-row">
      <section class="panel">
        <h2>Your friend code</h2>
        <p class="muted small">Share this so other bladers can add you.</p>
        <button class="btn btn-ghost friend-code" id="copy-friend-code">${esc(code)}</button>
      </section>
      <section class="panel">
        <h2>Add a friend</h2>
        <form id="add-friend-form" class="entry-form">
          <label class="field"><span>Friend code</span><input id="friend-code-input" maxlength="6" placeholder="ABC123" style="text-transform:uppercase" required /></label>
          <div class="form-actions"><button class="btn btn-primary">Send request</button></div>
        </form>
      </section>
    </div>

    ${incoming.length ? `<section class="panel">
      <h2>Requests <span class="muted">(${incoming.length})</span></h2>
      <div class="req-list">
        ${incoming.map((r) => `<div class="req-row">
          ${avatarHtml(r.fromName, r.fromPhoto, "avatar--sm")}
          <span class="req-name">${esc(r.fromName || "Blader")}</span>
          <span class="req-actions">
            <button class="btn btn-primary btn-sm" data-accept="${r.id}">Accept</button>
            <button class="btn btn-ghost btn-sm" data-decline="${r.id}">Decline</button>
          </span>
        </div>`).join("")}
      </div>
    </section>` : ""}

    <section class="panel">
      <h2>Friends <span class="muted">(${friendRows.length})</span></h2>
      ${friendRows.length === 0 ? `<p class="muted">No friends yet. Share your code or add someone above.</p>` : `
      <div class="friend-grid">
        ${friendRows.map((r) => {
          const c = r.card || {};
          const s = c.stats || {};
          const w = Number(s.matchW || 0), l = Number(s.matchL || 0);
          const rate = Math.round(friendRate(s) * 100);
          return `<article class="friend-card is-clickable" data-open-friend="${esc(r.otherUid)}" role="button" tabindex="0">
            ${avatarHtml(c.bladerName, c.photo, "avatar--lg")}
            <div class="friend-main">
              <div class="friend-name">${esc(c.bladerName || "Blader")}</div>
              <div class="muted small">${esc([c.region, c.teamName].filter(Boolean).join(" · ") || "—")}</div>
              <div class="friend-rec"><span>${w}–${l}</span>
                <div class="mini-bar"><span style="width:${rate}%"></span></div><span>${rate}%</span></div>
            </div>
            <button class="btn-link danger" data-unfriend="${r.otherUid}">remove</button>
          </article>`;
        }).join("")}
      </div>`}
    </section>

    ${outgoing.length ? `<section class="panel">
      <h2>Pending sent <span class="muted">(${outgoing.length})</span></h2>
      <div class="req-list">
        ${outgoing.map((r) => `<div class="req-row">
          <span class="req-name muted">Waiting for them to accept…</span>
          <span class="req-actions"><button class="btn btn-ghost btn-sm" data-cancel="${r.id}">Cancel</button></span>
        </div>`).join("")}
      </div>
    </section>` : ""}
  `;

  $("#copy-friend-code").addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(code); toast("Friend code copied."); }
    catch { toast(code, "warn"); }
  });

  bindSubmit($("#add-friend-form"), async () => {
    const val = $("#friend-code-input").value;
    await friends.sendRequest(val, { name: displayName(), photo: state.profile.photo || "" });
    await refreshFriends();
    renderFriends(main);
    toast("Friend request sent.");
  });

  $$("[data-accept]", main).forEach((b) =>
    b.addEventListener("click", (e) => runBtn(e.currentTarget, "…", async () => {
      const req = incoming.find((r) => r.id === b.dataset.accept);
      await friends.acceptRequest(req);
      await refreshFriends();
      renderFriends(main);
      toast("You're now friends!");
    }))
  );
  $$("[data-decline]", main).forEach((b) =>
    b.addEventListener("click", (e) => runBtn(e.currentTarget, "…", async () => {
      await friends.dropRequest(b.dataset.decline);
      await refreshFriends();
      renderFriends(main);
      toast("Request declined.");
    }))
  );
  $$("[data-cancel]", main).forEach((b) =>
    b.addEventListener("click", (e) => runBtn(e.currentTarget, "…", async () => {
      await friends.dropRequest(b.dataset.cancel);
      await refreshFriends();
      renderFriends(main);
      toast("Request cancelled.");
    }))
  );
  $$("[data-unfriend]", main).forEach((b) =>
    b.addEventListener("click", (e) => {
      e.stopPropagation();
      confirmTeamAction(
        "Remove friend", "Remove this blader from your friends?",
        async () => {
          await friends.removeFriend(b.dataset.unfriend);
          await refreshFriends();
          renderFriends(main);
          toast("Friend removed.");
        }
      );
    })
  );
  wireFeedClicks(main);
}

// ---------------------------------------------------------------------------
// Friend profile
// ---------------------------------------------------------------------------
function renderFriendProfile(main) {
  const p = state.friendProfile;
  const uid = state.openFriend;
  const back = `<button class="btn btn-ghost btn-sm" id="friend-back">← Friends</button>`;

  if (!p || p.loading || p.uid !== uid) {
    main.innerHTML = `<div class="view-head">${back}<h1>Profile</h1></div><div class="empty">Loading…</div>`;
    $("#friend-back").addEventListener("click", () => { state.openFriend = null; render(); });
    return;
  }

  const c = p.card;
  if (!c) {
    main.innerHTML = `<div class="view-head">${back}<h1>Profile</h1></div>
      <div class="empty">Couldn't load this blader's profile.</div>`;
    $("#friend-back").addEventListener("click", () => { state.openFriend = null; render(); });
    return;
  }

  const s = c.stats || {};
  const mw = Number(s.matchW || 0), ml = Number(s.matchL || 0);
  const gw = Number(s.gameW || 0), gl = Number(s.gameL || 0);
  const mRate = mw + ml ? Math.round((mw / (mw + ml)) * 100) : 0;
  const gRate = gw + gl ? Math.round((gw / (gw + gl)) * 100) : 0;
  const meta = [c.region, c.teamName].filter(Boolean).join(" · ");
  const items = p.items;

  main.innerHTML = `
    <div class="view-head">${back}<h1>${esc(c.bladerName || "Blader")}</h1></div>

    <div class="identity">
      ${avatarHtml(c.bladerName, c.photo, "avatar--lg")}
      <div>
        <div class="identity-name">${esc(c.bladerName || "Blader")}</div>
        <div class="identity-meta">${esc(meta || "—")}</div>
      </div>
      ${c.mainBey ? `<div class="identity-main"><span>Main Bey</span><b>${esc(c.mainBey)}</b></div>` : ""}
    </div>

    ${c.bio ? `<section class="panel"><p class="card-notes" style="margin:0">${esc(c.bio)}</p></section>` : ""}

    <div class="stat-grid">
      ${statCard("Match win rate", mRate + "%", `${mw}W – ${ml}L`)}
      ${statCard("Game win rate", gRate + "%", `${gw}W – ${gl}L games`)}
      ${statCard("Tournaments", Number(s.tournaments || 0), s.bestPlacement ? `Best finish: ${ordinal(s.bestPlacement)}` : "No placements")}
      ${c.achvDone != null ? statCard("Achievements", Number(c.achvDone), "badges earned") : ""}
    </div>

    <section class="panel">
      <h2>Match history</h2>
      ${items == null
        ? `<p class="muted">🔒 ${esc(c.bladerName || "This blader")} keeps their match history private.</p>`
        : items.length === 0
          ? `<p class="muted">No matches shared yet.</p>`
          : `<ul class="feed">${items.map(historyItem).join("")}</ul>`}
    </section>
  `;
  $("#friend-back").addEventListener("click", () => { state.openFriend = null; render(); });
}

function historyItem(x) {
  if (x.kind === "tournament") {
    const rec = (x.wins != null || x.losses != null) ? ` · ${Number(x.wins || 0)}–${Number(x.losses || 0)}` : "";
    return `<li class="feed-item">
      <span class="result-badge result-badge--x">${x.placement ? ordinal(x.placement) : "—"}</span>
      <div class="feed-body">
        <div class="feed-text">${esc(ordinal(x.placement || 0))} at ${esc(x.name || "a tournament")}<span class="muted">${esc(rec)}</span></div>
        <div class="muted small">${x.at ? fmtDate(x.at) : esc(relTime(x.createdAt))}</div>
      </div>
    </li>`;
  }
  const score = (x.myScore || x.oppScore) ? ` ${x.myScore}–${x.oppScore}` : "";
  const deck = x.deck ? ` <span class="muted">· ${esc(x.deck)}</span>` : "";
  return `<li class="feed-item">
    <span class="result-badge result-badge--${x.result === "W" ? "w" : "l"}">${x.result}</span>
    <div class="feed-body">
      <div class="feed-text">${x.result === "W" ? "Beat" : "Lost to"} ${esc(x.opponent || "someone")}${score}${deck}</div>
      <div class="muted small">${x.at ? fmtDate(x.at) : esc(relTime(x.createdAt))}</div>
    </div>
  </li>`;
}

// ---------------------------------------------------------------------------
// Shared save / delete
// ---------------------------------------------------------------------------

/** Race a Firestore write against a short timeout. Resolves "online" if it
 *  lands quickly, "queued" if it's still pending (offline / very slow).
 *  Rejects if the write fails fast (e.g. permission denied). */
function commit(promise) {
  return Promise.race([
    promise.then(() => "online"),
    new Promise((res) => setTimeout(() => res("queued"), 1500)),
  ]);
}

const STATE_KEY = { tournaments: "tournaments", matches: "matches", beys: "beys", decks: "decks" };

/** Optimistically reflect a write in local state so the UI updates instantly. */
function patchLocalDoc(coll, id, data, isNew) {
  const key = STATE_KEY[coll];
  if (!key) return;
  const arr = state[key];
  const now = new Date();
  if (isNew) {
    arr.unshift({ id, ...data, createdAt: now, updatedAt: now });
  } else {
    const i = arr.findIndex((x) => x.id === id);
    if (i >= 0) arr[i] = { ...arr[i], ...data, updatedAt: now };
  }
}

function removeLocalDoc(coll, id) {
  const key = STATE_KEY[coll];
  if (key) state[key] = state[key].filter((x) => x.id !== id);
}

async function save(coll, existing, data) {
  const isNew = !existing;
  const id = existing?.id || store.newId(coll);
  const write = isNew ? store.createAt(coll, id, data) : store.update(coll, id, data);

  let status;
  try {
    status = await commit(write);
  } catch (err) {
    console.error(err);
    toast(err.message || "Could not save.", "err");
    return false;
  }

  patchLocalDoc(coll, id, data, isNew);
  computeAchievements();
  if (isNew) postActivity(coll, id, data);
  publishPresence();
  modal.close();
  render();
  toast(status === "online" ? "Saved." : "Saved — will sync when you're online.", status === "online" ? "ok" : "warn");

  // reconcile with the server once the write settles (server timestamps, etc.)
  write
    .then(() => refresh().then(render))
    .catch((err) => toast("A change didn't sync: " + (err.message || err), "err"));
  return true;
}

/** Add a feed item when a new match / placed tournament is logged. Best-effort. */
async function postActivity(coll, srcId, data) {
  try {
    if (coll === "matches") {
      const res = matchResult(data);
      if (res !== "W" && res !== "L") return;
      const { mine, opp } = matchScore(data);
      await friends.addActivity({
        kind: "match", srcId,
        result: res,
        opponent: data.opponent || "",
        myScore: mine, oppScore: opp,
        deck: data.myDeck || "",
        at: data.date || today(),
      });
    } else if (coll === "tournaments" && Number(data.placement) > 0) {
      await friends.addActivity({
        kind: "tournament", srcId,
        name: data.name || "",
        placement: Number(data.placement),
        wins: data.wins == null ? null : Number(data.wins),
        losses: data.losses == null ? null : Number(data.losses),
        at: data.date || today(),
      });
    }
  } catch (err) {
    console.error("activity post failed", err);
  }
}

/** Delete a user-owned doc immediately, with a 6s Undo toast. */
function confirmDelete(coll, id, noun) {
  const key = STATE_KEY[coll];
  const item = key ? state[key].find((x) => x.id === id) : null;
  const Noun = noun[0].toUpperCase() + noun.slice(1);

  removeLocalDoc(coll, id);
  render();

  const del = store.remove(coll, id);
  del.catch((err) => toast("Delete failed: " + (err.message || err), "err"));

  let undone = false;
  const finalize = setTimeout(async () => {
    if (undone) return;
    if (coll === "matches" || coll === "tournaments") {
      await friends.deleteActivityForSource(id).catch(() => {});
    }
    publishPresence();
    refresh().then(render).catch(() => {});
  }, 6500);

  undoToast(`${Noun} deleted`, async () => {
    undone = true;
    clearTimeout(finalize);
    if (item) {
      const { id: _i, createdAt, updatedAt, ...rest } = item;
      try {
        await store.createAt(coll, id, { ...rest, createdAt });
        patchLocalDoc(coll, id, rest, true);
        render();
        toast(`${Noun} restored.`);
      } catch (err) {
        toast("Couldn't restore: " + (err.message || err), "err");
      }
    }
  });
}

function today() {
  return new Date().toISOString().slice(0, 10);
}

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------
initLanguage();
initAuthUi();
initShell();
$("#landing-public-events").hidden = !isConfigured;
$("#landing-public-events").onclick = () => openPublicEvents(modal);
state.sharedDeck = takeSharedDeck();
const tournamentInvite = () => new URLSearchParams(location.search).get("tournament");
const venueEvent = venueEventId(new URLSearchParams(location.search).get("venue"));
const venueDisplay = $("#venue-display");

let stopMatchCalls;
let stopVenueDisplay;
const seenMatchCalls = new Map();
function watchMatchCalls(uid) {
  const recent = query(collection(db, "matchCalls", uid, "items"), orderBy("createdAt", "desc"), limit(10));
  const checkBackgroundAlerts = watchBackgroundMatchAlerts(uid, () => auth.currentUser?.uid === uid);
  return onSnapshot(recent, { includeMetadataChanges: true }, (snapshot) => {
    if (auth.currentUser?.uid !== uid) return;
    dashboardCalls = snapshot.docs.map((row) => row.data()).filter(({ eventName }) => Boolean(eventName));
    updateDashboardCalls();
    const calls = snapshot.docChanges().flatMap(({ type, doc }) => {
      const { stadium, createdAt } = doc.data();
      const time = createdAt?.toMillis();
      const key = `${uid}/${doc.id}`;
      if (type === "removed" || !time || Date.now() - time > 5 * 60_000 || seenMatchCalls.get(key) === time) return [];
      seenMatchCalls.set(key, time);
      return [localizedText("venueStadium", stadium)];
    });
    if (calls.length) {
      const locale = currentLanguage() === "fil" ? "fil-PH" : "en";
      toast(localizedText("matchCallToast", new Intl.ListFormat(locale).format(calls)));
    }
    checkBackgroundAlerts(snapshot);
  }, (error) => console.error("Match notifications unavailable", error));
}

function showMatchCallPanel() {
  switchView("dashboard");
  $("#match-calls")?.focus();
}

navigator.serviceWorker?.addEventListener("message", (event) => {
  if (!venueEvent && event.source === navigator.serviceWorker.controller && event.data?.type === "show-match-calls" && auth?.currentUser) {
    showMatchCallPanel();
  }
});

if (!isConfigured) {
  showLanding();
  if (state.sharedDeck) sharedDeckPreview(state.sharedDeck, { signedIn: false });
} else {
  onAuthStateChanged(auth, async (user) => {
    stopVenueDisplay?.();
    stopVenueDisplay = undefined;
    venueDisplay.hidden = true;
    stopMatchCalls?.();
    dashboardCalls = [];
    updateDashboardCalls();
    stopMatchCalls = user && !venueEvent ? watchMatchCalls(user.uid) : undefined;
    $("#app-loading").hidden = true;
    if (venueEvent && user) {
      modal.close();
      $("#landing").hidden = true;
      $("#auth-view").hidden = true;
      $("#shell").hidden = true;
      venueDisplay.hidden = false;
      stopVenueDisplay = mountVenueDisplay(venueDisplay, user.uid, venueEvent);
      return;
    }
    if (user) {
      $("#landing").hidden = true;
      $("#auth-view").hidden = true;
      $("#shell").hidden = false;
      state.loaded = false;
      syncProfileChrome();
      render();
      try {
        await refresh();
      } catch (err) {
        console.error(err);
        toast("Could not load data. Check your Firestore rules.", "err");
      }
      syncProfileChrome();
      render();
      const invite = tournamentInvite();
      if (invite) {
        switchView("hosted");
        openJoinTournament(modal, invite);
      } else if (location.hash === "#match-calls") {
        history.replaceState(history.state, "", location.pathname + location.search);
        showMatchCallPanel();
      } else if (state.sharedDeck) {
        sharedDeckPreview(state.sharedDeck, { signedIn: true });
        state.sharedDeck = null;
        forgetSharedDeck();
      }
    } else {
      modal.close();
      state.loaded = false;
      state.deckDraft = null;
      state.friendCards = {};
      leaveHostedTournaments();
      stopDashboardEvents?.();
      stopDashboardEvents = undefined;
      stopTournamentLists?.();
      stopTournamentLists = undefined;
      $("#shell").hidden = true;
      // keep the auth card up if the user was mid sign-in, else show landing
      if (venueEvent || tournamentInvite() || location.hash === "#match-calls") showAuth("signin");
      else {
        if ($("#auth-view").hidden) showLanding();
        if (state.sharedDeck) sharedDeckPreview(state.sharedDeck, { signedIn: false });
      }
    }
  });
}
