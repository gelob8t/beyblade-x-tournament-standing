import { normalizeEventSearch } from "./event-search.js";
import { currentLanguage, localizedText } from "./language.js";
import { auth, collection, db, doc, getDoc, getDocFromServer, getDocs, runTransaction, serverTimestamp, setDoc } from "./firebase.js";

const currencies = ["PHP", "USD", "SGD", "MYR", "EUR"];
const eventRef = (code) => doc(db, "tournamentInvites", code);
const feeRef = (code) => doc(eventRef(code), "entryFees", "main");
const receiptRef = (code, uid) => doc(eventRef(code), "paymentReceipts", uid);
const money = ({ amount, currency }) => new Intl.NumberFormat(undefined, {
  style: "currency", currency, currencyDisplay: "code",
}).format(amount / 100);

export async function entryFeeNotice(code) {
  const fee = (await getDoc(feeRef(code))).data();
  return fee?.amount ? localizedText("venueFeeNotice", money(fee)) : "";
}

export function openEntryFeeManager(modal, code) {
  const uid = auth.currentUser?.uid;
  const body = document.createElement("div");
  body.className = "entry-form";
  body.lang = currentLanguage();
  const dateFormat = new Intl.DateTimeFormat(body.lang === "fil" ? "fil-PH" : undefined, { dateStyle: "medium", timeStyle: "short" });
  body.innerHTML = `
    <p class="muted">${localizedText("hostFeeInstructions")}</p>
    <form class="entry-form" hidden>
      <label class="field"><span>${localizedText("hostFeeAmount")}</span><input name="amount" type="number" min="0" max="100000" step="0.01" required></label>
      <label class="field"><span>${localizedText("hostFeeCurrency")}</span><select name="currency">${currencies.map((currency) => `<option>${currency}</option>`).join("")}</select></label>
      <div class="form-actions"><button class="btn btn-primary">${localizedText("hostFeeSave")}</button></div>
    </form>
    <p class="muted" role="status">${localizedText("hostFeeLoading")}</p>
    <div class="form-actions"><button type="button" class="btn btn-ghost" data-refresh-payments>${localizedText("hostPaymentRefresh")}</button></div>
    <section class="panel" data-payment-summary aria-label="${localizedText("hostPaymentSummary")}" hidden>
      <h3>${localizedText("hostPaymentSummary")}</h3>
      <p data-confirmed-count></p>
      <ul data-payment-totals hidden></ul>
      <p data-pending-count></p>
      <p class="muted" data-removed-note hidden>${localizedText("hostPaymentFormerPlayers")}</p>
      <p class="muted" data-cached-note hidden>${localizedText("hostPaymentCached")}</p>
    </section>
    <label class="field" data-payment-search hidden>
      <span>${localizedText("hostPaymentSearch")}</span>
      <input type="search">
    </label>
    <label class="field" data-payment-filter hidden><span>${localizedText("hostPaymentFilter")}</span>
      <select>
        <option value="">${localizedText("hostPaymentFilterAll")}</option>
        <option value="confirmed">${localizedText("hostPaymentFilterConfirmed")}</option>
        <option value="pending">${localizedText("hostPaymentFilterPending")}</option>
        <option value="voided">${localizedText("hostPaymentFilterVoided")}</option>
      </select>
    </label>
    <div class="form-actions" data-payment-clear hidden><button type="button" class="btn btn-ghost btn-sm">${localizedText("hostPaymentClearFilters")}</button></div>
    <p class="muted" data-payment-results role="status" hidden></p>
    <div class="card-list" data-payments></div>
    <p class="muted" data-payment-empty role="status" hidden>${localizedText("hostPaymentFilterEmpty")}</p>`;
  const form = body.querySelector("form");
  const status = body.querySelector("[role=status]");
  status.tabIndex = -1;
  const payments = body.querySelector("[data-payments]");
  const search = body.querySelector("[data-payment-search] input");
  const filter = body.querySelector("[data-payment-filter] select");
  const clear = body.querySelector("[data-payment-clear]");
  const results = body.querySelector("[data-payment-results]");
  const empty = body.querySelector("[data-payment-empty]");
  const refresh = body.querySelector("[data-refresh-payments]");
  const summary = body.querySelector("[data-payment-summary]");
  const totalsList = summary.querySelector("[data-payment-totals]");
  const isConfirmed = (receipt) => Boolean(receipt?.paidAt && !receipt.voidedAt);
  let active = true;
  let busy = false;

  function applyPaymentFilter() {
    const name = normalizeEventSearch(search.value.trim());
    let visible = 0;
    for (const card of payments.children) {
      const matchesStatus = filter.value === "voided" ? card.dataset.voided === "true"
        : !filter.value || card.dataset.paymentState === filter.value;
      card.hidden = !card.dataset.playerName.includes(name) || !matchesStatus;
      if (!card.hidden) visible++;
    }
    clear.hidden = !(filter.value || search.value);
    const filtering = Boolean(filter.value || name);
    empty.hidden = !filtering || visible > 0;
    results.hidden = !filtering || visible === 0;
    results.textContent = results.hidden ? "" :
      localizedText("hostPaymentResultCount", visible).replace("{total}", payments.childElementCount);
  }

  filter.onchange = applyPaymentFilter;
  search.oninput = applyPaymentFilter;
  clear.querySelector("button").onclick = () => {
    search.value = filter.value = "";
    search.focus();
    applyPaymentFilter();
  };
  async function save(work, success, control) {
    if (busy || refresh.disabled) return;
    if (!navigator.onLine) {
      status.textContent = localizedText("hostFeeConnect");
      if (control && document.activeElement === control) status.focus();
      return;
    }
    busy = refresh.disabled = true;
    status.textContent = localizedText("hostFeeSaving");
    if (control && document.activeElement === control) status.focus();
    try {
      await work();
      await load(success);
    } catch (error) { status.textContent = error.message || localizedText("hostFeeSaveFailed"); }
    finally { busy = refresh.disabled = false; }
  }

  async function load(message = "", keepDraft = false) {
    refresh.disabled = true;
    try {
      const parent = eventRef(code);
      const [event, fee, roster, receipts] = await Promise.all([
        getDoc(parent), getDoc(feeRef(code)), getDocs(collection(parent, "players")), getDocs(collection(parent, "paymentReceipts")),
      ]);
      if (!active || auth.currentUser?.uid !== uid) return;
      const settings = fee.data() ?? { amount: 0, currency: "PHP" };
      const recorded = new Map(receipts.docs.map((row) => [row.id, row.data()]));
      const rosterIds = new Set(roster.docs.map((row) => row.id));
      const confirmed = [...recorded].filter(([, receipt]) => isConfirmed(receipt));
      const totals = new Map();
      for (const [, { currency, amount }] of confirmed) {
        totals.set(currency, (totals.get(currency) ?? 0) + amount);
      }
      totalsList.replaceChildren(...[...totals].sort(([a], [b]) => a.localeCompare(b)).map(([currency, amount]) => {
        const item = document.createElement("li");
        item.textContent = money({ currency, amount });
        return item;
      }));
      totalsList.hidden = totals.size === 0;
      const pending = settings.amount ? roster.docs.filter(({ id }) => !isConfirmed(recorded.get(id))).length : 0;
      summary.querySelector("[data-confirmed-count]").textContent = localizedText(confirmed.length === 1 ? "hostConfirmedPayment" : "hostConfirmedPayments", confirmed.length);
      summary.querySelector("[data-pending-count]").textContent = localizedText(pending === 1 ? "hostPendingPayment" : "hostPendingPayments", pending);
      summary.querySelector("[data-removed-note]").hidden = !confirmed.some(([id]) => !rosterIds.has(id));
      summary.querySelector("[data-cached-note]").hidden =
        !(fee.metadata?.fromCache || roster.metadata?.fromCache || receipts.metadata?.fromCache);
      if (!keepDraft || summary.hidden) {
        form.elements.amount.value = settings.amount / 100;
        form.elements.currency.value = settings.currency;
      }
      summary.hidden = false;
      form.hidden = !event.data()?.open;
      status.textContent = message || (settings.amount ? localizedText("hostFeePerPlayer", money(settings)) : localizedText("playerNoEntryFee"));
      payments.replaceChildren(...roster.docs.map((row) => {
        const receipt = recorded.get(row.id);
        const paid = isConfirmed(receipt);
        const card = document.createElement("article");
        card.className = "card public-event-card";
        card.dataset.paymentState = paid ? "confirmed" : settings.amount ? "pending" : "";
        if (receipt?.voidedAt) card.dataset.voided = "true";
        const info = document.createElement("div");
        info.className = "card-main";
        const heading = document.createElement("h3");
        heading.textContent = row.data().name;
        card.dataset.playerName = normalizeEventSearch(heading.textContent);
        const text = document.createElement("p");
        text.className = "muted";
        text.textContent = paid ? localizedText("hostPaymentRecorded", money(receipt))
          : receipt?.voidedAt ? localizedText("hostPaymentVoided") : settings.amount ? localizedText("hostPaymentPending") : localizedText("hostNoFeeSet");
        info.append(heading, text);
        const timestamp = (receipt?.voidedAt ?? receipt?.paidAt)?.toDate?.();
        if (timestamp instanceof Date && Number.isFinite(timestamp.getTime())) {
          const when = document.createElement("time");
          when.className = "muted small";
          when.dateTime = timestamp.toISOString();
          when.textContent = localizedText(paid ? "hostPaymentRecordedAt" : "hostPaymentVoidedAt", dateFormat.format(timestamp));
          info.append(when);
        }
        card.append(info);
        if (paid || settings.amount) {
          const button = document.createElement("button");
          button.type = "button";
          button.className = "btn btn-ghost btn-sm";
          button.textContent = paid ? localizedText("hostVoidPayment") : localizedText("hostRecordPayment");
          button.setAttribute("aria-label", localizedText(paid ? "hostVoidPlayerPayment" : "hostRecordPlayerPayment", heading.textContent));
          button.onclick = () => {
            if (busy) return;
            const confirm = paid ? localizedText("hostConfirmVoidPayment", heading.textContent)
              : localizedText("hostConfirmRecordPayment", money(settings)).replace("{player}", () => heading.textContent);
            if (!window.confirm(confirm)) return;
            void save(() => runTransaction(db, async (transaction) => {
              const ref = receiptRef(code, row.id);
              const current = (await transaction.get(ref)).data();
              if (paid) {
                if (!current?.paidAt?.isEqual(receipt.paidAt) || current.voidedAt) throw new Error(localizedText("hostReceiptChanged"));
                transaction.update(ref, { voidedAt: serverTimestamp() });
              } else {
                const latestFee = (await transaction.get(feeRef(code))).data();
                if (latestFee?.amount !== settings.amount || latestFee.currency !== settings.currency) {
                  throw new Error(localizedText("hostFeeChanged"));
                }
                if (current && !current.voidedAt) throw new Error(localizedText("hostReceiptAlreadyRecorded"));
                transaction.set(ref, { ...latestFee, paidAt: serverTimestamp(), voidedAt: null });
              }
            }), paid ? localizedText("hostReceiptVoided") : localizedText("hostReceiptRecorded"), button);
          };
          card.append(button);
        }
        return card;
      }));
      filter.closest("label").hidden = search.closest("label").hidden = !roster.docs.length;
      applyPaymentFilter();
    } catch { status.textContent = localizedText("hostFeeLoadFailed"); }
    finally { refresh.disabled = busy; }
  }

  form.onsubmit = (e) => {
    e.preventDefault();
    const amount = Math.round(form.elements.amount.valueAsNumber * 100);
    const currency = form.elements.currency.value;
    void save(() => setDoc(feeRef(code), { amount, currency }), localizedText("hostFeeSaved"), e.submitter);
  };
  refresh.onclick = () => {
    status.textContent = localizedText("hostFeeLoading");
    void load("", true);
  };
  modal.open(localizedText("hostEntryFees"), body, () => { active = false; });
  void load();
}

export function openOwnPayment(modal, code, eventName) {
  const uid = auth.currentUser?.uid;
  if (!uid) return;
  const ref = receiptRef(code, uid);
  const body = document.createElement("div");
  body.className = "entry-form";
  body.lang = currentLanguage();
  const dateLocale = body.lang === "fil" ? "fil-PH" : undefined;
  body.innerHTML = `
    <p role="status" data-payment>${localizedText("playerPaymentLoading")}</p>
    <p class="muted" data-player-payment-cached role="status" hidden>${localizedText("playerPaymentCached")}</p>
    <time class="muted small" data-payment-void-date hidden></time>
    <div class="form-actions">
      <button type="button" class="btn btn-ghost" data-payment-download hidden>${localizedText("playerPaymentDownload")}</button>
      <button type="button" class="btn btn-ghost" data-payment-refresh disabled>${localizedText("playerPaymentRefresh")}</button>
    </div>
    <p class="muted" role="status" data-download-status></p>`;
  const payment = body.querySelector("[data-payment]");
  payment.tabIndex = -1;
  const cached = body.querySelector("[data-player-payment-cached]");
  const voidDate = body.querySelector("[data-payment-void-date]");
  const download = body.querySelector("[data-payment-download]");
  const refresh = body.querySelector("[data-payment-refresh]");
  const status = body.querySelector("[data-download-status]");
  status.tabIndex = -1;
  let active = true;
  let settings;
  let shownReceipt;
  const isCurrent = () => active && auth.currentUser?.uid === uid;

  function showPayment(receipt) {
    shownReceipt = receipt;
    const voidedAt = receipt?.voidedAt?.toDate?.();
    voidDate.hidden = !(voidedAt instanceof Date && Number.isFinite(voidedAt.getTime()));
    voidDate.textContent = "";
    voidDate.removeAttribute("datetime");
    if (!voidDate.hidden) {
      voidDate.dateTime = voidedAt.toISOString();
      voidDate.textContent = localizedText("hostPaymentVoidedAt",
        voidedAt.toLocaleString(dateLocale, { dateStyle: "medium", timeStyle: "short" }));
    }
    const paid = Boolean(receipt?.paidAt && !receipt.voidedAt);
    download.hidden = !paid;
    if (paid) {
      const date = receipt.paidAt.toDate().toLocaleString(dateLocale, { dateStyle: "medium", timeStyle: "short" });
      payment.textContent = `${localizedText("playerPaymentReceived", money(receipt))} · ${date}.`;
    } else if (receipt?.voidedAt) {
      payment.textContent = localizedText("playerPaymentVoided");
    } else {
      payment.textContent = settings?.amount ? localizedText("playerPaymentPending", money(settings)) : localizedText("playerNoEntryFee");
    }
  }

  download.onclick = async () => {
    if (!isCurrent()) return;
    status.textContent = localizedText("playerPaymentVerifying");
    if (document.activeElement === download) status.focus();
    download.disabled = refresh.disabled = true;
    try {
      const latest = await getDocFromServer(ref);
      if (!isCurrent()) return;
      if (latest.metadata.hasPendingWrites) throw new Error("Payment update is pending.");
      const receipt = latest.data();
      const previous = shownReceipt;
      showPayment(receipt);
      cached.hidden = true;
      status.textContent = "";
      if (download.hidden) {
        if (document.activeElement === status) payment.focus();
        return;
      }
      if (!receipt.paidAt.isEqual(previous.paidAt) || receipt.amount !== previous.amount || receipt.currency !== previous.currency) {
        status.textContent = localizedText("playerPaymentChanged");
        return;
      }
      const receivedAt = receipt.paidAt.toDate().toISOString();
      const text = [
        localizedText("paymentFileTitle"),
        localizedText("paymentFileEvent", eventName.replace(/\s+/g, " ").trim()),
        localizedText("paymentFileAmount", money(receipt)),
        localizedText("paymentFileDate", receivedAt),
        localizedText("paymentFileNote"),
      ].join("\n") + "\n";
      const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = "bbx-payment-confirmation.txt";
      document.body.append(link);
      link.click();
      link.remove();
      status.textContent = localizedText("playerPaymentFileReady", undefined, body.lang);
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    } catch {
      if (isCurrent()) status.textContent = localizedText("playerPaymentVerifyFailed");
    } finally {
      download.disabled = refresh.disabled = false;
    }
  };

  async function loadPayment(verify) {
    status.textContent = verify ? localizedText("playerPaymentVerifying") : "";
    if (verify && document.activeElement === refresh) status.focus();
    download.disabled = refresh.disabled = true;
    try {
      const read = verify ? getDocFromServer : getDoc;
      const [fee, record] = await Promise.all([read(feeRef(code)), read(ref)]);
      if (!isCurrent()) return;
      if (verify && (fee.metadata.hasPendingWrites || record.metadata.hasPendingWrites)) throw new Error("Payment update is pending.");
      settings = fee.data();
      showPayment(record.data());
      cached.hidden = ![fee, record].some(({ metadata }) => metadata?.fromCache || metadata?.hasPendingWrites);
      status.textContent = verify ? localizedText("playerPaymentRefreshed") : "";
    } catch {
      if (!isCurrent()) return;
      if (verify) status.textContent = localizedText("playerPaymentVerifyFailed");
      else payment.textContent = localizedText("playerPaymentLoadFailed");
    } finally {
      download.disabled = refresh.disabled = false;
    }
  }

  refresh.onclick = () => {
    if (isCurrent()) void loadPayment(true);
  };
  modal.open(localizedText("playerEntryFeeTitle", eventName), body, () => { active = false; });
  void loadPayment(false);
}
