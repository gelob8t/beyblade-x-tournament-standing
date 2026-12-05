export function publicEventDate(date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const day = new Date(date + "T00:00:00Z");
  return Number.isFinite(day.getTime()) && day.toISOString().slice(0, 10) === date ? day : null;
}

function calendarText(text) {
  return text.replace(/[\\;,]/g, (char) => "\\" + char)
    .replace(/\r\n|\r|\n/g, "\\n")
    .replace(/[\x00-\x08\x0B-\x1F\x7F]/g, "");
}

function foldLine(line) {
  const encoder = new TextEncoder();
  let folded = "";
  let bytes = 0;
  for (const char of line) {
    const width = encoder.encode(char).length;
    if (bytes + width > 75) {
      folded += "\r\n ";
      bytes = 1;
    }
    folded += char;
    bytes += width;
  }
  return folded;
}

export function publicEventCalendar({ name, venue, date, registrationLink }, now = new Date(), uid = crypto.randomUUID()) {
  if (!publicEventDate(date)) return "";
  const stamp = now.toISOString().replace(/[-:]|\.\d{3}/g, "");
  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Beyblade X Journey//Public events//EN",
    "BEGIN:VEVENT",
    "UID:" + calendarText(uid),
    "DTSTAMP:" + stamp,
    "DTSTART;VALUE=DATE:" + date.replaceAll("-", ""),
    "SUMMARY:" + calendarText(name),
    "LOCATION:" + calendarText(venue),
    ...(registrationLink ? ["URL:" + registrationLink.href] : []),
    "END:VEVENT",
    "END:VCALENDAR",
    "",
  ].map(foldLine).join("\r\n");
}
