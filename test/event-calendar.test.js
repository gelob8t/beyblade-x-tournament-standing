import assert from "node:assert/strict";
import { test } from "node:test";
import { publicEventCalendar } from "../js/event-calendar.js";

test("calendar events use the published all-day date and escape text", () => {
  const name = "界".repeat(35) + "\nATTENDEE:unexpected";
  const file = publicEventCalendar({
    name, venue: "Hall A, Annex; Gate\\2", date: "2028-02-29",
  }, new Date("2027-03-04T05:06:07Z"), "record-1");
  const lines = file.split("\r\n");
  assert.ok(lines.every((line) => Buffer.byteLength(line) <= 75));
  const unfolded = file.replaceAll("\r\n ", "");
  assert.ok(unfolded.includes("DTSTART;VALUE=DATE:20280229\r\n"));
  assert.ok(unfolded.includes("DTSTAMP:20270304T050607Z\r\n"));
  assert.ok(unfolded.includes("SUMMARY:" + name.replace("\n", "\\n") + "\r\n"));
  assert.ok(unfolded.includes("LOCATION:Hall A\\, Annex\\; Gate\\\\2\r\n"));
  assert.ok(!unfolded.includes("\r\nATTENDEE:"));
});

test("invalid calendar dates cannot be exported", () => {
  const file = publicEventCalendar({ name: "Tournament", venue: "Hall A", date: "2027-02-29" });
  assert.equal(file, "");
});
