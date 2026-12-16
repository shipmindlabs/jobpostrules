import { strict as assert } from "node:assert";
import { test } from "node:test";

import type { DeadlineManifest } from "../src/deadlines.ts";
import {
  CURE_WINDOW,
  DAY_KINDS,
  DEADLINES,
  DEADLINE_RULES,
  INTERVIEW_NOTICE,
  ONTARIO_MIN_HEADCOUNT,
  RECORD_RETENTION,
  WASHINGTON_MIN_HEADCOUNT,
  addBusinessDays,
  addCalendarDays,
  addYears,
  checkDeadlines,
  isWeekend,
} from "../src/deadlines.ts";
import { checkJurisdiction } from "../src/jurisdiction.ts";
import { ONTARIO_RULES } from "../src/rules/ontario.ts";
import type { Rule } from "../src/rules/registry.ts";
import { RULES, registryProblems, ruleProblems, severityOf } from "../src/rules/registry.ts";
import { isAllowedSourceUrl } from "../src/rules/sources.ts";

const FULL: DeadlineManifest = {
  employerHeadcount: 40,
  lastInterviewOn: "2026-02-01",
  interviewNoticeDeliveredOn: "2026-03-10",
  writtenNoticeOn: "2027-07-23",
  postingRemovedOn: "2026-03-18",
  applicationFormRemovedOn: "2026-04-01",
};

const EVENTS: DeadlineManifest = {
  lastInterviewOn: "2026-02-01",
  writtenNoticeOn: "2026-02-02",
};

test("every deadline says whether it counts calendar or business days", () => {
  for (const deadline of DEADLINES) {
    assert.ok(DAY_KINDS.includes(deadline.dayKind), deadline.rule.id);
    assert.ok(Number.isInteger(deadline.days) && deadline.days > 0, deadline.rule.id);
  }
  const report = checkDeadlines(FULL, "2027-07-27");
  assert.deepEqual(
    report.deadlines.map((entry) => [entry.ruleId, entry.dayKind, entry.days]),
    [
      [INTERVIEW_NOTICE.id, "calendar", 45],
      [CURE_WINDOW.id, "business", 5],
    ],
  );
  assert.deepEqual(report.findings, []);
});

test("a calendar count crosses a month end and is not moved off a weekend", () => {
  const report = checkDeadlines(
    { employerHeadcount: 40, lastInterviewOn: "2026-02-01" },
    "2026-02-02",
  );
  const notice = report.deadlines[0];
  assert.equal(notice?.ruleId, INTERVIEW_NOTICE.id);
  assert.equal(notice?.dueOn, "2026-03-18");
  assert.equal(notice?.dayKind, "calendar");
  assert.equal(notice?.weekendDaysSkipped, 0);
  assert.equal(addCalendarDays("2026-02-01", 45), "2026-03-18");
  assert.equal(addCalendarDays("2026-02-26", 5), "2026-03-03");
});

test("a business count skips Saturdays and Sundays only", () => {
  const report = checkDeadlines(
    { employerHeadcount: 40, writtenNoticeOn: "2027-07-23" },
    "2027-07-23",
  );
  const cure = report.deadlines.find((entry) => entry.ruleId === CURE_WINDOW.id);
  assert.equal(cure?.dueOn, "2027-07-30");
  assert.equal(cure?.dayKind, "business");
  assert.equal(cure?.weekendDaysSkipped, 2);
  assert.equal(addCalendarDays("2027-07-23", 5), "2027-07-28");
  assert.ok(isWeekend("2027-07-24"));
  assert.ok(isWeekend("2027-07-25"));
  assert.equal(isWeekend("2027-07-23"), false);
});

test("a business count crosses a weekend and a month end", () => {
  assert.equal(addBusinessDays("2026-02-26", 5), "2026-03-05");
  assert.equal(addBusinessDays("2026-02-27", 1), "2026-03-02");
});

test("a business count that starts on a weekend day counts from the next working day", () => {
  assert.equal(addBusinessDays("2025-07-27", 5), "2025-08-01");
  assert.equal(addBusinessDays("2025-07-26", 5), "2025-08-01");

  const sunday = checkDeadlines(
    { employerHeadcount: 40, writtenNoticeOn: "2025-07-27" },
    "2025-07-27",
  );
  const cure = sunday.deadlines.find((entry) => entry.ruleId === CURE_WINDOW.id);
  assert.ok(isWeekend("2025-07-27"));
  assert.equal(cure?.dueOn, "2025-08-01");
  assert.equal(cure?.weekendDaysSkipped, 0);
});

test("a calendar count crosses a year end and a leap February", () => {
  assert.equal(addCalendarDays("2026-12-20", 45), "2027-02-03");
  assert.equal(addCalendarDays("2028-01-20", 45), "2028-03-05");
});

test("the cure window applies through 2027-07-27 and not after", () => {
  const manifest: DeadlineManifest = { employerHeadcount: 40, writtenNoticeOn: "2027-07-23" };
  assert.equal(CURE_WINDOW.effectiveTo, "2027-07-27");

  const inside = checkDeadlines(manifest, "2027-07-27");
  assert.ok(inside.deadlines.some((entry) => entry.ruleId === CURE_WINDOW.id));
  assert.equal(
    inside.notApplied.some((entry) => entry.ruleId === CURE_WINDOW.id),
    false,
  );

  const after = checkDeadlines(manifest, "2027-07-28");
  assert.equal(
    after.deadlines.some((entry) => entry.ruleId === CURE_WINDOW.id),
    false,
  );
  assert.match(
    after.notApplied.find((entry) => entry.ruleId === CURE_WINDOW.id)?.reason ?? "",
    /applied through 2027-07-27/,
  );

  const before = checkDeadlines({ employerHeadcount: 40, writtenNoticeOn: "2025-07-26" }, "2025-07-26");
  assert.match(
    before.notApplied.find((entry) => entry.ruleId === CURE_WINDOW.id)?.reason ?? "",
    /takes effect on 2025-07-27/,
  );
});

test("a notice after the 45th calendar day is a finding naming the day kind", () => {
  const late = checkDeadlines(
    {
      employerHeadcount: 40,
      lastInterviewOn: "2026-02-01",
      interviewNoticeDeliveredOn: "2026-03-19",
    },
    "2026-03-19",
  );
  assert.deepEqual(late.findings.map((finding) => finding.ruleId), [INTERVIEW_NOTICE.id]);
  assert.equal(late.findings[0]?.at, "/interviewNoticeDeliveredOn");
  assert.equal(late.findings[0]?.severity, severityOf(INTERVIEW_NOTICE));
  assert.match(late.findings[0]?.message ?? "", /45 calendar days/);
  assert.match(late.findings[0]?.message ?? "", /2026-03-18/);
  assert.equal(late.deadlines[0]?.met, false);

  const onTime = checkDeadlines(
    {
      employerHeadcount: 40,
      lastInterviewOn: "2026-02-01",
      interviewNoticeDeliveredOn: "2026-03-18",
    },
    "2026-03-19",
  );
  assert.deepEqual(onTime.findings, []);
  assert.equal(onTime.deadlines[0]?.met, true);
});

test("the cure window is met on the fifth business day and not on the sixth", () => {
  const met = checkDeadlines(
    { employerHeadcount: 40, writtenNoticeOn: "2027-07-23", postingCorrectedOn: "2027-07-30" },
    "2027-07-27",
  );
  assert.deepEqual(met.findings, []);
  assert.equal(met.deadlines.find((entry) => entry.ruleId === CURE_WINDOW.id)?.met, true);

  const late = checkDeadlines(
    { employerHeadcount: 40, writtenNoticeOn: "2027-07-23", postingCorrectedOn: "2027-07-31" },
    "2027-07-27",
  );
  assert.deepEqual(late.findings.map((finding) => finding.ruleId), [CURE_WINDOW.id]);
  assert.equal(late.findings[0]?.at, "/postingCorrectedOn");
  assert.match(late.findings[0]?.message ?? "", /5 business days/);
  assert.match(late.findings[0]?.message ?? "", /2 weekend days skipped/);
});

test("a deadline with nothing recorded is a finding once the as-of date is past it", () => {
  const manifest: DeadlineManifest = { employerHeadcount: 40, lastInterviewOn: "2026-02-01" };
  assert.deepEqual(checkDeadlines(manifest, "2026-03-18").findings, []);

  const past = checkDeadlines(manifest, "2026-03-19");
  assert.deepEqual(past.findings.map((finding) => finding.ruleId), [INTERVIEW_NOTICE.id]);
  assert.match(past.findings[0]?.message ?? "", /nothing records/);
  assert.equal(past.deadlines[0]?.met, undefined);
});

test("a delivery date the manifest cannot state leaves the due date reported and unmet", () => {
  const report = checkDeadlines(
    {
      employerHeadcount: 40,
      lastInterviewOn: "2026-02-01",
      interviewNoticeDeliveredOn: "10 March 2026",
    },
    "2026-03-19",
  );
  const notice = report.deadlines.find((entry) => entry.ruleId === INTERVIEW_NOTICE.id);
  assert.equal(notice?.dueOn, "2026-03-18");
  assert.equal(notice?.metOn, undefined);
  assert.equal(notice?.met, undefined);
  assert.ok(report.notComputed.some((entry) => /nothing is read as meeting it/.test(entry.reason)));
  assert.deepEqual(report.findings.map((finding) => finding.ruleId), [INTERVIEW_NOTICE.id]);
  assert.match(report.findings[0]?.message ?? "", /nothing records/);
  assert.deepEqual(report.retention, []);
});

test("the retention runs from removal for a posting and a form, from delivery for a notice", () => {
  const report = checkDeadlines(FULL, "2027-07-27");
  assert.deepEqual(
    report.retention.map((entry) => [entry.record, entry.startedOn, entry.keepUntil]),
    [
      ["posting", "2026-03-18", "2029-03-18"],
      ["application-form", "2026-04-01", "2029-04-01"],
      ["interview-notice", "2026-03-10", "2029-03-10"],
    ],
  );
  for (const entry of report.retention) {
    assert.equal(entry.years, 3);
    assert.equal(entry.ruleId, RECORD_RETENTION.id);
  }
});

test("a record kept less than three calendar years is a finding", () => {
  const short = checkDeadlines(
    { employerHeadcount: 40, postingRemovedOn: "2026-03-18", recordsKeptUntil: "2029-03-17" },
    "2026-03-18",
  );
  assert.deepEqual(short.findings.map((finding) => finding.ruleId), [RECORD_RETENTION.id]);
  assert.equal(short.findings[0]?.at, "/recordsKeptUntil");
  assert.match(short.findings[0]?.message ?? "", /2029-03-18/);

  const kept = checkDeadlines(
    { employerHeadcount: 40, postingRemovedOn: "2026-03-18", recordsKeptUntil: "2029-03-18" },
    "2026-03-18",
  );
  assert.deepEqual(kept.findings, []);
});

test("the record whose end the retention falls short of is the one named", () => {
  const report = checkDeadlines(
    {
      employerHeadcount: 40,
      postingRemovedOn: "2026-03-18",
      applicationFormRemovedOn: "2026-04-01",
      recordsKeptUntil: "2029-03-18",
    },
    "2026-04-01",
  );
  assert.deepEqual(report.findings.map((finding) => finding.ruleId), [RECORD_RETENTION.id]);
  assert.match(report.findings[0]?.message ?? "", /application-form record/);
  assert.match(report.findings[0]?.message ?? "", /2029-04-01/);
  assert.deepEqual(
    report.retention.map((entry) => entry.record),
    ["posting", "application-form"],
  );
});

test("a retention end the manifest cannot state is reported and not compared", () => {
  const report = checkDeadlines(
    { employerHeadcount: 40, postingRemovedOn: "2026-03-18", recordsKeptUntil: "2029/03/18" },
    "2026-03-18",
  );
  assert.deepEqual(report.findings, []);
  assert.equal(report.retention[0]?.keepUntil, "2029-03-18");
  assert.ok(report.notComputed.some((entry) => /the retention end is not compared/.test(entry.reason)));
});

test("three years from a leap day land on the last day of February", () => {
  assert.equal(addYears("2028-02-29", 3), "2031-02-28");
  const report = checkDeadlines({ employerHeadcount: 40, postingRemovedOn: "2028-02-29" }, "2028-03-01");
  assert.equal(report.retention[0]?.keepUntil, "2031-02-28");
});

test("the report says public holidays are not modeled", () => {
  const notes = checkDeadlines(FULL, "2027-07-27").notes;
  assert.ok(notes.some((note) => /public holidays are not modeled/.test(note)));
  assert.ok(notes.some((note) => /not a Saturday and not a Sunday/.test(note)));
  assert.ok(notes.some((note) => /calendar years/.test(note)));
});

test("each threshold is read per rule, and an unstated headcount counts as met", () => {
  const events: DeadlineManifest = { lastInterviewOn: "2026-02-01", writtenNoticeOn: "2026-02-01" };

  const small = checkDeadlines({ ...events, employerHeadcount: 10 }, "2026-02-01");
  assert.deepEqual(small.deadlines, []);
  assert.deepEqual(
    small.notApplied.map((entry) => entry.ruleId).sort(),
    [CURE_WINDOW.id, INTERVIEW_NOTICE.id, RECORD_RETENTION.id].sort(),
  );

  const middle = checkDeadlines({ ...events, employerHeadcount: 20 }, "2026-02-01");
  assert.deepEqual(middle.deadlines.map((entry) => entry.ruleId), [CURE_WINDOW.id]);
  assert.match(
    middle.notApplied.find((entry) => entry.ruleId === INTERVIEW_NOTICE.id)?.reason ?? "",
    /25 employees or more/,
  );

  const unknown = checkDeadlines(events, "2026-02-01");
  assert.deepEqual(unknown.notApplied, []);
  assert.ok(unknown.notes.some((note) => /fail-closed/.test(note)));
});

test("a headcount at the threshold itself is inside the rule", () => {
  const atOntario = checkDeadlines(
    { ...EVENTS, employerHeadcount: ONTARIO_MIN_HEADCOUNT },
    "2026-02-02",
  );
  assert.deepEqual(atOntario.deadlines.map((entry) => entry.ruleId), [
    INTERVIEW_NOTICE.id,
    CURE_WINDOW.id,
  ]);
  assert.deepEqual(atOntario.notApplied, []);

  const belowOntario = checkDeadlines(
    { ...EVENTS, employerHeadcount: ONTARIO_MIN_HEADCOUNT - 1 },
    "2026-02-02",
  );
  assert.deepEqual(belowOntario.deadlines.map((entry) => entry.ruleId), [CURE_WINDOW.id]);
  assert.deepEqual(
    belowOntario.notApplied.map((entry) => entry.ruleId).sort(),
    [INTERVIEW_NOTICE.id, RECORD_RETENTION.id].sort(),
  );
  assert.match(
    belowOntario.notApplied.find((entry) => entry.ruleId === INTERVIEW_NOTICE.id)?.reason ?? "",
    /25 employees or more; the manifest states 24/,
  );

  const atWashington = checkDeadlines(
    { ...EVENTS, employerHeadcount: WASHINGTON_MIN_HEADCOUNT },
    "2026-02-02",
  );
  assert.deepEqual(atWashington.deadlines.map((entry) => entry.ruleId), [CURE_WINDOW.id]);

  const belowWashington = checkDeadlines(
    { ...EVENTS, employerHeadcount: WASHINGTON_MIN_HEADCOUNT - 1 },
    "2026-02-02",
  );
  assert.deepEqual(belowWashington.deadlines, []);
  assert.match(
    belowWashington.notApplied.find((entry) => entry.ruleId === CURE_WINDOW.id)?.reason ?? "",
    /15 employees or more; the manifest states 14/,
  );
});

test("zero employees is a stated headcount, a fraction or a negative number is not", () => {
  const none = checkDeadlines({ ...EVENTS, employerHeadcount: 0 }, "2026-02-02");
  assert.deepEqual(none.deadlines, []);
  assert.deepEqual(
    none.notApplied.map((entry) => entry.ruleId).sort(),
    [CURE_WINDOW.id, INTERVIEW_NOTICE.id, RECORD_RETENTION.id].sort(),
  );
  assert.equal(
    none.notes.some((note) => /fail-closed/.test(note)),
    false,
  );

  for (const employerHeadcount of [24.5, -5]) {
    const report = checkDeadlines({ ...EVENTS, employerHeadcount }, "2026-02-02");
    assert.deepEqual(
      report.deadlines.map((entry) => entry.ruleId),
      [INTERVIEW_NOTICE.id, CURE_WINDOW.id],
      String(employerHeadcount),
    );
    assert.ok(report.notes.some((note) => /fail-closed/.test(note)), String(employerHeadcount));
  }
});

test("a date the manifest cannot state is reported, never counted against a guess", () => {
  const report = checkDeadlines(
    { employerHeadcount: 40, lastInterviewOn: "01/02/2026", postingRemovedOn: "2026-13-40" },
    "2026-03-19",
  );
  assert.deepEqual(report.deadlines, []);
  assert.deepEqual(report.retention, []);
  assert.deepEqual(report.findings, []);
  assert.ok(report.notComputed.some((entry) => /is not a YYYY-MM-DD date/.test(entry.reason)));
});

test("a date outside YYYY-MM-DD is counted from nowhere", () => {
  for (const bad of ["2026-13-40", "2026-02-30", "01/02/2026", "2026", ""]) {
    assert.equal(addCalendarDays(bad, 45), undefined, bad);
    assert.equal(addBusinessDays(bad, 5), undefined, bad);
    assert.equal(addYears(bad, 3), undefined, bad);
    assert.equal(isWeekend(bad), false, bad);
  }
});

test("every deadline rule carries a citation, a window and a derived severity", () => {
  for (const rule of DEADLINE_RULES) {
    assert.deepEqual(ruleProblems(rule), []);
    assert.ok(isAllowedSourceUrl(rule.citation.url), rule.id);
    assert.equal(rule.status, "unverified");
    assert.equal(severityOf(rule), "warning");
  }
  assert.match(CURE_WINDOW.citation.url, /^https:\/\/app\.leg\.wa\.gov\//);
  assert.match(CURE_WINDOW.citation.section, /^RCW 49\.58/);
  assert.equal(CURE_WINDOW.jurisdiction, "US-WA");
  for (const rule of [INTERVIEW_NOTICE, RECORD_RETENTION]) {
    assert.match(rule.citation.url, /^https:\/\/www\.ontario\.ca\/laws\//);
    assert.equal(rule.jurisdiction, "CA-ON");
    assert.equal(rule.effectiveFrom, "2026-01-01");
  }
});

test("the deadline rules compose with the registry and the jurisdiction union", () => {
  const rules: readonly Rule[] = [...RULES, ...ONTARIO_RULES, ...DEADLINE_RULES];
  assert.deepEqual(registryProblems(rules), []);

  const washington = checkJurisdiction({ onsiteLocation: "US-WA", employerHeadcount: 40 }, rules);
  assert.ok(washington.reached.includes(CURE_WINDOW.id));
  assert.ok(washington.outOfScope.some((entry) => entry.ruleId === INTERVIEW_NOTICE.id));

  const ontario = checkJurisdiction({ onsiteLocation: "CA-ON", employerHeadcount: 40 }, rules);
  assert.ok(ontario.reached.includes(INTERVIEW_NOTICE.id));
  assert.ok(ontario.reached.includes(RECORD_RETENTION.id));
});

test("two runs over the same manifest report identically", () => {
  assert.deepEqual(checkDeadlines(FULL, "2027-07-27"), checkDeadlines(FULL, "2027-07-27"));
});
