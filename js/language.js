const preferenceKey = "bbx-language";
const labels = {
  language: ["Language", "Wika"],
  signIn: ["Sign in", "Mag-sign in"],
  signingIn: ["Signing in…", "Nagsa-sign in…"],
  haveAccount: ["I have an account", "May account na ako"],
  getStarted: ["Get started — free", "Magsimula nang libre"],
  findEvents: ["Find public events", "Maghanap ng mga pampublikong event"],
  searchEvents: ["Search by name, venue or format", "Maghanap ayon sa pangalan, lugar, o format"],
  downloadEventCalendar: ["Download calendar event", "I-download para sa kalendaryo"],
  downloadEventCalendarFor: ["Download calendar event for {value}", "I-download ang {value} para sa kalendaryo"],
  loadMoreEvents: ["Load more events", "Mag-load ng iba pang event"],
  loadingEvents: ["Loading public events…", "Nilo-load ang mga pampublikong event…"],
  eventsLoadFailed: ["Could not load public events.", "Hindi ma-load ang mga pampublikong event."],
  noPublicEvents: ["No public events are listed.", "Walang nakalistang pampublikong event."],
  noEventsLoadedMatch: ["No matches in the events loaded so far.", "Walang tugma sa mga event na na-load na."],
  noEventsMatch: ["No public events match your search.", "Walang pampublikong event na tugma sa iyong paghahanap."],
  retryEvents: ["Try again", "Subukan muli"],
  eventBallotClosed: ["Ballot closed. Draw pending.", "Sarado na ang pagsali sa bunutan. Hinihintay ang bunutan."],
  eventRegistrationPaused: ["Registration paused", "Pansamantalang sarado ang pagpaparehistro"],
  enterEventBallot: ["Enter ballot", "Sumali sa bunutan"],
  signInForBallot: ["Sign in to enter ballot", "Mag-sign in para sumali sa bunutan"],
  eventActionContext: [" ", " sa "],
  joinEvent: ["Join", "Sumali"],
  signInToJoinEvent: ["Sign in to join", "Mag-sign in para sumali"],
  joinTournament: ["Join tournament", "Sumali sa torneo"],
  tournamentRegistration: ["Tournament registration", "Pagpaparehistro sa torneo"],
  tournamentInviteCode: ["Tournament invite code", "Code ng imbitasyon sa torneo"],
  checkingTournamentInvite: ["Checking tournament invitation…", "Sinusuri ang imbitasyon sa torneo…"],
  enterValidInvite: ["Enter a valid 12-character tournament invite code.", "Maglagay ng wastong 12-character na code ng imbitasyon sa torneo."],
  invalidInvite: ["This tournament invite code is invalid.", "Hindi wasto ang code ng imbitasyon sa torneo."],
  unavailableInvite: ["This tournament invite is unavailable.", "Hindi magamit ang imbitasyon sa torneo."],
  joinTournamentWaitlist: ["Join waitlist", "Sumali sa waitlist"],
  registrationAlreadyJoined: ["You’re already registered for {value}.", "Nakarehistro ka na sa {value}."],
  registrationJoined: ["You joined {value}.", "Nakasali ka na sa {value}."],
  registrationEnteredBallot: ["You entered the ballot for {value}.", "Nakasali ka sa bunutan para sa {value}."],
  registrationEnteredWaitlist: ["You joined the waitlist for {value}.", "Nasa waitlist ka na para sa {value}."],
  registrationViewBallot: ["You entered the ballot for {value}. See your entry on the dashboard.", "Nakasali ka sa bunutan para sa {value}. Tingnan ang iyong entry sa dashboard."],
  registrationViewWaitlist: ["You’re on the waitlist for {value}. See your entry on the dashboard.", "Nasa waitlist ka na para sa {value}. Tingnan ang iyong entry sa dashboard."],
  registrationWithAccount: ["Register for {value} with your signed-in account.", "Magparehistro sa {value} gamit ang account na naka-sign in."],
  registrationClosed: ["Registration is closed.", "Sarado na ang pagpaparehistro."],
  registrationPaused: ["Registration is paused.", "Pansamantalang sarado ang pagpaparehistro."],
  registrationBallotFull: ["The ballot has reached its entry limit.", "Puno na ang listahan ng sasali sa bunutan."],
  registrationBallotOpen: ["Enter the ballot to apply for a spot.", "Sumali sa bunutan para magkaroon ng puwesto."],
  registrationBallotPending: ["Ballot entries are closed. The draw is pending.", "Sarado na ang pagsali sa bunutan. Hinihintay ang bunutan."],
  registrationFull: ["This tournament is full.", "Puno na ang torneo."],
  registrationWaitlistPriority: ["Open spots are reserved for the waitlist.", "Nakalaan sa mga nasa waitlist ang mga bakanteng puwesto."],
  venueFeeNotice: ["Entry fee: {value} · Pay at the venue.", "Bayad sa pagsali: {value} · Magbayad sa venue."],
  upcomingJoinedEvents: ["Upcoming joined events", "Mga paparating na event na sinalihan mo"],
  loadingJoinedEvents: ["Loading joined events…", "Nilo-load ang mga event na sinalihan mo…"],
  noUpcomingJoinedEvents: ["No upcoming joined events.", "Wala kang sinalihang paparating na event."],
  joinedEventsLoadFailed: ["Could not load joined events.", "Hindi ma-load ang mga event na sinalihan mo."],
  eventRegistrationOpen: ["Registration open", "Bukas ang pagpaparehistro"],
  viewEventLineup: ["View lineup", "Tingnan ang lineup"],
  checkInPass: ["Check-in pass", "Pass para sa check-in"],
  tournamentCheckInPass: ["Tournament check-in pass", "Pass para sa check-in sa torneo"],
  loadingCheckInPass: ["Loading your check-in pass…", "Nilo-load ang iyong pass para sa check-in…"],
  playerCheckInQr: ["Your tournament check-in QR code", "Ang iyong QR code para sa check-in sa torneo"],
  playerCheckInCode: ["Check-in code", "Code para sa check-in"],
  playerCheckedIn: ["You’re checked in.", "Nakapag-check in ka na."],
  showCheckInPass: ["Show this pass at the check-in desk.", "Ipakita ang pass na ito sa check-in desk."],
  showCheckInCode: ["Show the check-in code at the desk.", "Ipakita ang code para sa check-in sa desk."],
  checkInPassLoadFailed: ["Could not load your check-in pass.", "Hindi ma-load ang iyong pass para sa check-in."],
  checkInRegistrationUnavailable: ["Tournament registration unavailable.", "Hindi makita ang iyong pagpaparehistro sa torneo."],
  checkInClosed: ["Check-in is closed.", "Sarado na ang check-in."],
  myWaitlists: ["My waitlists and ballots", "Mga waitlist at bunutan ko"],
  loadingWaitlists: ["Loading entries…", "Nilo-load ang mga entry…"],
  emptyWaitlists: ["You have no waitlist or ballot entries.", "Wala kang entry sa waitlist o bunutan."],
  waitlistsLoadFailed: ["Could not load your waitlist and ballot entries.", "Hindi ma-load ang iyong mga entry sa waitlist at bunutan."],
  waitlistRegistrationClosed: ["Registration closed", "Sarado na ang pagpaparehistro"],
  ballotEntered: ["Ballot entered", "Nakasali ka na sa bunutan"],
  ballotDrawAwaitingConfirmation: ["Draw complete. Awaiting confirmation.", "Tapos na ang bunutan. Hinihintay ang kumpirmasyon."],
  ballotReserve: ["Ballot reserve", "Reserba sa bunutan"],
  waitlisted: ["Waitlisted", "Nasa waitlist ka"],
  withdrawBallot: ["Withdraw ballot entry", "Bawiin ang entry sa bunutan"],
  withdrawBallotFor: ["Withdraw ballot entry for {value}", "Bawiin ang entry sa bunutan para sa {value}"],
  leaveWaitlist: ["Leave waitlist", "Umalis sa waitlist"],
  leaveWaitlistFor: ["Leave waitlist for {value}", "Umalis sa waitlist para sa {value}"],
  leaveWaitlistFailed: ["Could not leave the waitlist.", "Hindi maalis ang iyong entry sa waitlist."],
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

export function currentLanguage() {
  return language;
}

export function englishText(key) {
  return labels[key][0];
}

export function localizedText(key, value) {
  const text = labels[key][language === "fil" ? 1 : 0];
  return value === undefined ? text : text.replace("{value}", () => value);
}

export function setLocalizedText(element, key) {
  element.dataset.i18n = key;
  element.textContent = localizedText(key);
  // Set language on translated controls because other screens still use English.
  element.lang = language;
}

export function localizeLabels(root) {
  root.querySelectorAll("[data-i18n]").forEach((element) => setLocalizedText(element, element.dataset.i18n));
}

export function initLanguage() {
  const pickers = document.querySelectorAll("[data-language-picker]");
  const apply = (value) => {
    language = value === "fil" ? "fil" : "en";
    pickers.forEach((picker) => { picker.value = language; });
    localizeLabels(document);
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
