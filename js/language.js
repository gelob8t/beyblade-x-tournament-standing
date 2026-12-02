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
  publicEventsFromDate: ["From date", "Mula sa petsa"],
  noPublicEventsFromDate: ["No public events are listed on or after this date.", "Walang nakalistang pampublikong event sa petsang ito o pagkatapos nito."],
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
  eventChat: ["Event chat", "Chat ng event"],
  eventChatTitle: ["Event chat · {value}", "Chat ng event · {value}"],
  chatMode: ["Chat mode", "Mode ng chat"],
  chatModeOff: ["Off", "Naka-off"],
  chatAnnouncements: ["Announcements only", "Mga anunsyo lang"],
  chatConversation: ["Open conversation", "Bukas ang usapan"],
  chatSaveMode: ["Save chat mode", "I-save ang mode ng chat"],
  chatConnecting: ["Connecting to event chat…", "Kumokonekta sa chat ng event…"],
  chatRecentMessages: ["Recent messages", "Kamakailang mga mensahe"],
  chatMessage: ["Message", "Mensahe"],
  chatSend: ["Send message", "Ipadala ang mensahe"],
  chatWaiting: ["Waiting for a live chat connection…", "Naghihintay na makakonekta sa chat…"],
  chatShowingRecent: ["Showing the latest 40 messages.", "Ipinapakita ang pinakahuling 40 mensahe."],
  chatNoMessages: ["No messages yet.", "Wala pang mensahe."],
  chatOrganizer: ["Host · Organizer", "Host · Tagapag-organisa"],
  chatRemove: ["Remove message", "Alisin ang mensahe"],
  chatRemoveConfirm: ["Remove this message for everyone in the chat?", "Alisin ang mensaheng ito para sa lahat ng nasa chat?"],
  chatRemoveFailed: ["Could not remove the message.", "Hindi maalis ang mensahe."],
  chatConnectForSettings: ["Connect to the internet to change chat settings.", "Kumonekta sa internet para baguhin ang mga setting ng chat."],
  chatModeSaved: ["Chat mode saved.", "Na-save na ang mode ng chat."],
  chatModeFailed: ["Could not change the chat mode.", "Hindi mapalitan ang mode ng chat."],
  chatConnectToSend: ["Connect to the internet to send a message.", "Kumonekta sa internet para magpadala ng mensahe."],
  chatPostingUnavailable: ["Posting is unavailable.", "Hindi makapagpadala ng mensahe sa ngayon."],
  chatAccessChanged: ["Your chat access changed.", "Nagbago ang access mo sa chat."],
  chatSendDenied: ["Could not send. Wait at least 3 seconds between messages and check your chat access.", "Hindi naipadala. Maghintay ng hindi bababa sa 3 segundo bago muling magpadala at tingnan ang access mo sa chat."],
  chatSendFailed: ["Could not send the message.", "Hindi maipadala ang mensahe."],
  chatIsOff: ["Event chat is off.", "Naka-off ang chat ng event."],
  chatLoading: ["Loading recent messages…", "Nilo-load ang kamakailang mga mensahe…"],
  chatUnavailable: ["Event chat is unavailable.", "Hindi magamit ang chat ng event."],
  checkInAssignments: ["My check-in assignments", "Mga nakaatas sa akin na check-in"],
  checkInAssignmentsLoading: ["Loading assignments…", "Nilo-load ang mga nakaatas na check-in…"],
  checkInAssignmentsEmpty: ["No check-in assignments.", "Walang nakaatas na check-in."],
  checkInAssignmentsFailed: ["Could not load check-in assignments.", "Hindi ma-load ang mga nakaatas na check-in."],
  checkInDesk: ["Check in · {value}", "Check-in · {value}"],
  checkInWithPass: ["Check in with a pass", "Mag-check in gamit ang pass"],
  scanCheckInPass: ["Scan QR pass", "I-scan ang QR pass"],
  checkInCameraPreview: ["Check-in camera preview", "Preview ng camera para sa check-in"],
  checkInSubmit: ["Check in", "Mag-check in"],
  checkInPassChecking: ["Checking pass…", "Sinusuri ang pass…"],
  staffAlreadyCheckedIn: ["{value} is already checked in.", "Nakapag-check in na si {value}."],
  staffCheckedIn: ["{value} checked in.", "Na-check in na si {value}."],
  staffCheckInFailed: ["Could not check in this player.", "Hindi ma-check in ang player na ito."],
  checkInCameraStop: ["Stop camera", "Ihinto ang camera"],
  checkInCameraStarting: ["Starting camera…", "Binubuksan ang camera…"],
  checkInPointCamera: ["Point the camera at the player’s QR pass.", "Itapat ang camera sa QR pass ng player."],
  checkInScanFailed: ["Could not scan a pass. Enter the check-in code below.", "Hindi ma-scan ang pass. Ilagay ang check-in code sa ibaba."],
  checkInCameraUnavailable: ["Camera unavailable. Enter the check-in code below.", "Hindi magamit ang camera. Ilagay ang check-in code sa ibaba."],
  checkInCodeLength: ["Enter the 16-character check-in code.", "Ilagay ang 16-character na check-in code."],
  checkInHostOnly: ["Only the host can check in players.", "Ang host lang ang makakapag-check in ng mga player dito."],
  checkInPassNotFound: ["This pass does not identify a player in this tournament.", "Walang player sa torneyong ito na tumutugma sa pass."],
  checkInPassExpired: ["This pass is no longer available.", "Hindi na magagamit ang pass na ito."],
  checkInReopenPass: ["Pass unavailable. Ask the player to reopen their check-in pass.", "Hindi magamit ang pass. Hilingin sa player na buksan ulit ang check-in pass."],
  checkInStaffAccessEnded: ["Check-in is closed or your staff assignment has ended.", "Sarado na ang check-in o tapos na ang iyong assignment."],
  manageCheckInStaff: ["Manage check-in staff", "Pamahalaan ang check-in staff"],
  checkInStaffScope: ["Staff can scan or enter a player’s pass while registration is open.", "Maaaring i-scan o ilagay ng staff ang pass ng player habang bukas ang pagpaparehistro."],
  checkInStaffName: ["Staff member’s blader name", "Pangalan ng blader na itatalagang staff"],
  checkInStaffSearch: ["Find staff", "Maghanap ng staff"],
  checkInStaffAssigned: ["Staff assigned. They can open My check-in assignments.", "Naitalaga na ang staff. Maaari na nilang buksan ang Mga nakaatas sa akin na check-in."],
  checkInStaffRemoved: ["Staff access removed.", "Naalis na ang access ng staff."],
  checkInStaffUpdateFailed: ["Could not update staff access.", "Hindi ma-update ang access ng staff."],
  checkInStaffAccount: ["Account …{value}", "Account …{value}"],
  checkInStaffAssign: ["Assign", "Italaga"],
  checkInStaffRemove: ["Remove", "Alisin"],
  checkInStaffAssignPerson: ["Assign {value}", "Italaga si {value}"],
  checkInStaffRemovePerson: ["Remove {value}", "Alisin si {value}"],
  checkInStaffSearching: ["Searching…", "Naghahanap…"],
  checkInStaffNoMatches: ["No matching blader names.", "Walang tugmang pangalan ng blader."],
  checkInStaffSearchFailed: ["Could not find staff.", "Hindi mahanap ang staff."],
  checkInStaffEmpty: ["No check-in staff assigned.", "Wala pang nakatalagang check-in staff."],
  checkInStaffLoadFailed: ["Could not load check-in staff.", "Hindi ma-load ang check-in staff."],
  playerEntryFee: ["Entry fee", "Bayad sa pagsali"],
  playerEntryFeeTitle: ["Entry fee · {value}", "Bayad sa pagsali · {value}"],
  playerPaymentLoading: ["Loading entry fee and payment…", "Nilo-load ang bayad sa pagsali at tala ng bayad…"],
  playerPaymentDownload: ["Download payment confirmation", "I-download ang kumpirmasyon ng bayad"],
  playerPaymentReceived: ["Host confirmed {value} received at the venue", "Kinumpirma ng host na natanggap sa venue ang {value}"],
  playerPaymentVoided: ["The host voided this payment record. Contact the host if you have already paid.", "Kinansela ng host ang tala ng bayad na ito. Kontakin ang host kung nakapagbayad ka na."],
  playerPaymentPending: ["{value} · Pay at the venue. Payment has not been recorded.", "{value} · Magbayad sa venue. Wala pang naitalang bayad."],
  playerNoEntryFee: ["No entry fee is set.", "Walang itinakdang bayad sa pagsali."],
  playerPaymentVerifying: ["Verifying payment…", "Sinusuri ang bayad…"],
  playerPaymentChanged: ["The payment record changed. Review it and download again.", "Nagbago ang tala ng bayad. Suriin ito at i-download ulit."],
  playerPaymentVerifyFailed: ["Could not verify the payment. Check your connection and try again.", "Hindi makumpirma ang bayad. Tingnan ang koneksyon mo at subukan ulit."],
  playerPaymentLoadFailed: ["Could not load your entry fee and payment.", "Hindi ma-load ang bayad sa pagsali at tala ng bayad."],
  paymentFileTitle: ["Beyblade X Journey · Payment confirmation", "Beyblade X Journey · Kumpirmasyon ng bayad"],
  paymentFileEvent: ["Event: {value}", "Event: {value}"],
  paymentFileAmount: ["Amount received: {value}", "Halagang natanggap: {value}"],
  paymentFileDate: ["Recorded at (UTC): {value}", "Naitala noong (UTC): {value}"],
  paymentFileNote: ["The tournament host confirmed payment received at the venue.", "Kinumpirma ng host ng torneo na natanggap ang bayad sa venue."],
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
