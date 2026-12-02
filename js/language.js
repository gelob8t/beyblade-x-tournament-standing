const preferenceKey = "bbx-language";
const labels = {
  language: ["Language", "Wika"],
  signIn: ["Sign in", "Mag-sign in"],
  signingIn: ["Signing in…", "Nagsa-sign in…"],
  haveAccount: ["I have an account", "May account na ako"],
  getStarted: ["Get started — free", "Magsimula nang libre"],
  findEvents: ["Find public events", "Maghanap ng mga pampublikong event"],
  startJourney: ["Start your journey", "Simulan ang iyong journey"],
  back: ["← Back", "← Bumalik"],
  createAccount: ["Create account", "Gumawa ng account"],
  creatingAccount: ["Creating…", "Gumagawa ng account…"],
  bladerName: ["Blader name", "Pangalan ng blader"],
  password: ["Password", "Password"],
  forgotPassword: ["Forgot password?", "Nakalimutan ang password?"],
  recordTagline: ["Record every tournament, every match, every combo.", "Itala ang bawat torneo, laban, at combo."],
  dashboard: ["Dashboard", "Dashboard"],
  tournaments: ["Tournaments", "Mga Torneo"],
  hostTournaments: ["Host Tournaments", "Mag-host ng Torneo"],
  matches: ["Matches", "Mga Laban"],
  collection: ["Collection", "Koleksiyon"],
  decks: ["Decks", "Mga Deck"],
  stats: ["Stats", "Estadistika"],
  team: ["Team", "Koponan"],
  friends: ["Friends", "Mga Kaibigan"],
  editProfile: ["Edit profile", "I-edit ang profile"],
  exportData: ["Export my data", "I-export ang aking data"],
  importData: ["Import / restore", "I-import / ibalik ang data"],
  sendReset: ["Send password reset", "Magpadala ng link sa pag-reset ng password"],
  signOut: ["Sign out", "Mag-sign out"],
};
let language = "en";

export function setLocalizedText(element, key) {
  element.dataset.i18n = key;
  element.textContent = labels[key][language === "fil" ? 1 : 0];
  // Set language on translated controls because other screens still use English.
  element.lang = language;
}

export function initLanguage() {
  const pickers = document.querySelectorAll("[data-language-picker]");
  const apply = (value) => {
    language = value === "fil" ? "fil" : "en";
    pickers.forEach((picker) => { picker.value = language; });
    document.querySelectorAll("[data-i18n]").forEach((element) => setLocalizedText(element, element.dataset.i18n));
  };

  try {
    apply(localStorage.getItem(preferenceKey));
  } catch {
    apply("en");
  }
  pickers.forEach((picker) => {
    picker.addEventListener("change", () => {
      apply(picker.value);
      try { localStorage.setItem(preferenceKey, language); } catch { /* Apply for this visit. */ }
    });
  });
}
