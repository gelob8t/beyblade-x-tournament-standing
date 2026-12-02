import { localizedText } from "./language.js";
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
  body.innerHTML = `
    <p class="muted">Record fees collected at the venue for registered accounts. A payment record does not change their check-in or roster status.</p>
    <form class="entry-form" hidden>
      <label class="field"><span>Fee amount (0 for free)</span><input name="amount" type="number" min="0" max="100000" step="0.01" required></label>
      <label class="field"><span>Currency</span><select name="currency">${currencies.map((currency) => `<option>${currency}</option>`).join("")}</select></label>
      <div class="form-actions"><button class="btn btn-primary">Save entry fee</button></div>
    </form>
    <p class="muted" role="status">Loading entry fees…</p>
    <div class="card-list" data-payments></div>`;
  const form = body.querySelector("form");
  const status = body.querySelector("[role=status]");
  const payments = body.querySelector("[data-payments]");
  let active = true;
  let busy = false;

  async function save(work, success) {
    if (busy) return;
    if (!navigator.onLine) { status.textContent = "Connect to the internet to update entry fees."; return; }
    busy = true;
    status.textContent = "Saving…";
    try {
      await work();
      await load(success);
    } catch (error) { status.textContent = error.message || "Could not save the payment update."; }
    finally { busy = false; }
  }

  async function load(message = "") {
    try {
      const parent = eventRef(code);
      const [event, fee, roster, receipts] = await Promise.all([
        getDoc(parent), getDoc(feeRef(code)), getDocs(collection(parent, "players")), getDocs(collection(parent, "paymentReceipts")),
      ]);
      if (!active || auth.currentUser?.uid !== uid) return;
      const settings = fee.data() ?? { amount: 0, currency: "PHP" };
      const recorded = new Map(receipts.docs.map((row) => [row.id, row.data()]));
      form.hidden = !event.data()?.open;
      form.elements.amount.value = settings.amount / 100;
      form.elements.currency.value = settings.currency;
      status.textContent = message || (settings.amount ? `${money(settings)} per registered player · Pay at venue` : "No entry fee is set.");
      payments.replaceChildren(...roster.docs.map((row) => {
        const receipt = recorded.get(row.id);
        const paid = receipt?.paidAt && !receipt.voidedAt;
        const card = document.createElement("article");
        card.className = "card public-event-card";
        const info = document.createElement("div");
        info.className = "card-main";
        const heading = document.createElement("h3");
        heading.textContent = row.data().name;
        const text = document.createElement("p");
        text.className = "muted";
        text.textContent = paid ? `Payment recorded · ${money(receipt)}`
          : receipt?.voidedAt ? "Payment record voided" : settings.amount ? "Payment pending" : "No fee set";
        info.append(heading, text);
        card.append(info);
        if (paid || settings.amount) {
          const button = document.createElement("button");
          button.type = "button";
          button.className = "btn btn-ghost btn-sm";
          button.textContent = paid ? "Void payment record" : "Record payment";
          button.setAttribute("aria-label", `${button.textContent} for ${heading.textContent}`);
          button.onclick = () => {
            if (busy) return;
            const confirm = paid ? `Void the payment record for ${heading.textContent}?`
              : `Record ${money(settings)} received from ${heading.textContent}?`;
            if (!window.confirm(confirm)) return;
            void save(() => runTransaction(db, async (transaction) => {
              const ref = receiptRef(code, row.id);
              const current = (await transaction.get(ref)).data();
              if (paid) {
                if (!current?.paidAt?.isEqual(receipt.paidAt) || current.voidedAt) throw new Error("This payment changed. Reopen entry fees.");
                transaction.update(ref, { voidedAt: serverTimestamp() });
              } else {
                const latestFee = (await transaction.get(feeRef(code))).data();
                if (latestFee?.amount !== settings.amount || latestFee.currency !== settings.currency) {
                  throw new Error("The fee changed. Reopen entry fees.");
                }
                if (current && !current.voidedAt) throw new Error("A payment is already recorded. Reopen entry fees.");
                transaction.set(ref, { ...latestFee, paidAt: serverTimestamp(), voidedAt: null });
              }
            }), paid ? "Payment record voided." : "Payment recorded.");
          };
          card.append(button);
        }
        return card;
      }));
    } catch { status.textContent = "Could not load entry fees."; }
  }

  form.onsubmit = (e) => {
    e.preventDefault();
    const amount = Math.round(form.elements.amount.valueAsNumber * 100);
    const currency = form.elements.currency.value;
    void save(() => setDoc(feeRef(code), { amount, currency }), "Entry fee saved.");
  };
  modal.open("Entry fees", body, () => { active = false; });
  void load();
}

export function openOwnPayment(modal, code, eventName) {
  const uid = auth.currentUser?.uid;
  if (!uid) return;
  const ref = receiptRef(code, uid);
  const body = document.createElement("div");
  body.className = "entry-form";
  body.innerHTML = `
    <p role="status" data-payment>Loading entry fee and payment…</p>
    <div class="form-actions">
      <button type="button" class="btn btn-ghost" hidden>Download payment confirmation</button>
    </div>
    <p class="muted" role="status" data-download-status></p>`;
  const payment = body.querySelector("[data-payment]");
  const download = body.querySelector("button");
  const status = body.querySelector("[data-download-status]");
  let active = true;
  let settings;
  let shownReceipt;
  const isCurrent = () => active && auth.currentUser?.uid === uid;

  function showPayment(receipt) {
    shownReceipt = receipt;
    const paid = Boolean(receipt?.paidAt && !receipt.voidedAt);
    download.hidden = !paid;
    if (paid) {
      const date = receipt.paidAt.toDate().toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
      payment.textContent = `Host confirmed ${money(receipt)} received at the venue · ${date}.`;
    } else if (receipt?.voidedAt) {
      payment.textContent = "The host voided this payment record. Contact the host if you have already paid.";
    } else {
      payment.textContent = settings?.amount ? `${money(settings)} · Pay at the venue. Payment has not been recorded.` : "No entry fee is set.";
    }
  }

  download.onclick = async () => {
    if (!isCurrent()) return;
    download.disabled = true;
    status.textContent = "Verifying payment…";
    try {
      const latest = await getDocFromServer(ref);
      if (!isCurrent()) return;
      if (latest.metadata.hasPendingWrites) throw new Error("Payment update is pending.");
      const receipt = latest.data();
      const previous = shownReceipt;
      showPayment(receipt);
      status.textContent = "";
      if (download.hidden) return;
      if (!receipt.paidAt.isEqual(previous.paidAt) || receipt.amount !== previous.amount || receipt.currency !== previous.currency) {
        status.textContent = "The payment record changed. Review it and download again.";
        return;
      }
      const receivedAt = receipt.paidAt.toDate().toISOString();
      const text = [
        "Beyblade X Journey · Payment confirmation",
        `Event: ${eventName.replace(/\s+/g, " ").trim()}`,
        `Amount received: ${money(receipt)}`,
        `Recorded at (UTC): ${receivedAt}`,
        "The tournament host confirmed payment received at the venue.",
      ].join("\n") + "\n";
      const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = "bbx-payment-confirmation.txt";
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    } catch {
      if (isCurrent()) status.textContent = "Could not verify the payment. Check your connection and try again.";
    } finally {
      download.disabled = false;
    }
  };

  modal.open(`Entry fee · ${eventName}`, body, () => { active = false; });
  Promise.all([getDoc(feeRef(code)), getDoc(ref)]).then(([fee, record]) => {
    if (!isCurrent()) return;
    settings = fee.data();
    showPayment(record.data());
  }).catch(() => {
    if (isCurrent()) payment.textContent = "Could not load your entry fee and payment.";
  });
}
