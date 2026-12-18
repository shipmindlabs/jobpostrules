import { strict as assert } from "node:assert";
import { test } from "node:test";

import type { DeadlineManifest } from "../src/deadlines.ts";
import {
  CURE_WINDOW,
  DEADLINES,
  INTERVIEW_NOTICE,
  RECORD_RETENTION,
  RETENTION_YEARS,
  WASHINGTON_MIN_HEADCOUNT,
  addBusinessDays,
  addCalendarDays,
  addYears,
  checkDeadlines,
  dueDateOf,
} from "../src/deadlines.ts";
import type { PayRange, Posting } from "../src/model.ts";
import type { JsonLdObject } from "../src/read.ts";
import {
  LOCATION_MISSING,
  TELECOMMUTE_WITHOUT_COUNTRY,
  UNIT_TEXT_NOT_ENUM,
  VALID_THROUGH_EXPIRED,
  checkGoogle,
} from "../src/rules/google.ts";
import {
  AI_DISCLOSURE,
  AI_DISCLOSURE_WITHOUT_AI,
  ONTARIO_MIN_HEADCOUNT,
  ONTARIO_RULES,
  RANGE_TOO_WIDE,
  checkOntario,
} from "../src/rules/ontario.ts";
import type { PayChannelManifest } from "../src/rules/paychannel.ts";
import { PAY_HISTORY, PAY_HISTORY_DIRECTIVE, checkPayChannel } from "../src/rules/paychannel.ts";

const EVENTS: DeadlineManifest = {
  lastInterviewOn: "2026-02-01",
  writtenNoticeOn: "2026-02-02",
};

test("a due date is counted from a deadline on its own, and from nowhere for a bad date", () => {
  const calendar = DEADLINES.find((entry) => entry.rule.id === INTERVIEW_NOTICE.id);
  const business = DEADLINES.find((entry) => entry.rule.id === CURE_WINDOW.id);
  assert.notEqual(calendar, undefined);
  assert.notEqual(business, undefined);

  assert.deepEqual(calendar === undefined ? undefined : dueDateOf(calendar, "2026-02-01"), {
    dueOn: "2026-03-18",
    dayKind: "calendar",
    days: 45,
    weekendDaysSkipped: 0,
  });
  assert.deepEqual(business === undefined ? undefined : dueDateOf(business, "2027-07-23"), {
    dueOn: "2027-07-30",
    dayKind: "business",
    days: 5,
    weekendDaysSkipped: 2,
  });
  assert.equal(calendar === undefined ? undefined : dueDateOf(calendar, "01/02/2026"), undefined);
});

test("a count of no days lands on the day it starts from, weekend or not", () => {
  assert.equal(addCalendarDays("2027-07-24", 0), "2027-07-24");
  assert.equal(addBusinessDays("2027-07-24", 0), "2027-07-24");
  assert.equal(addYears("2027-07-24", 0), "2027-07-24");
});

test("a year count lands on the last day of February from either side of a leap day", () => {
  assert.equal(addYears("2026-02-28", 3), "2029-02-28");
  assert.equal(addYears("2028-02-29", 1), "2029-02-28");
  assert.equal(addYears("2028-02-29", 4), "2032-02-29");
});

test("a headcount below the threshold is reported as the reason, not the closed window", () => {
  const report = checkDeadlines({ ...EVENTS, employerHeadcount: 10 }, "2027-07-28");
  assert.deepEqual(report.deadlines, []);
  assert.match(
    report.notApplied.find((entry) => entry.ruleId === CURE_WINDOW.id)?.reason ?? "",
    new RegExp(`${WASHINGTON_MIN_HEADCOUNT} employees or more; the manifest states 10`),
  );
});

test("a retention end with nothing to count from is reported and never compared", () => {
  const report = checkDeadlines(
    { employerHeadcount: 40, recordsKeptUntil: "2029-03-18" },
    "2026-03-18",
  );
  assert.deepEqual(report.findings, []);
  assert.deepEqual(report.retention, []);
  assert.deepEqual(report.deadlines, []);
  assert.deepEqual(report.notApplied, []);
  for (const field of ["postingRemovedOn", "applicationFormRemovedOn", "interviewNoticeDeliveredOn"]) {
    assert.ok(
      report.notComputed.some((entry) => entry.reason.includes(`states no ${field}`)),
      field,
    );
  }
});

test("each record short of three years is named on its own", () => {
  const report = checkDeadlines(
    {
      employerHeadcount: 40,
      postingRemovedOn: "2026-03-18",
      applicationFormRemovedOn: "2026-04-01",
      interviewNoticeDeliveredOn: "2026-03-10",
      recordsKeptUntil: "2028-01-01",
    },
    "2026-05-01",
  );
  assert.equal(report.findings.length, 3);
  for (const finding of report.findings) {
    assert.equal(finding.ruleId, RECORD_RETENTION.id);
    assert.equal(finding.at, "/recordsKeptUntil");
    assert.match(finding.message, new RegExp(`${RETENTION_YEARS} calendar years`));
  }
  for (const [record, keepUntil] of [
    ["posting", "2029-03-18"],
    ["application-form", "2029-04-01"],
    ["interview-notice", "2029-03-10"],
  ] as const) {
    assert.ok(
      report.findings.some(
        (finding) => finding.message.includes(`${record} record`) && finding.message.includes(keepUntil),
      ),
      record,
    );
  }
});

const ON_RANGE: PayRange = {
  min: 150000,
  max: 200000,
  currency: "CAD",
  period: "YEAR",
  stated: "$150,000 - $200,000 CAD per year",
};

const ON_POSTING: Posting = {
  visibleText: "Acme Robotics is hiring a Staff Engineer in Toronto.",
  datePosted: "2026-07-01",
  payRange: ON_RANGE,
  existingVacancy: true,
};

const ON_MANIFEST = { employerHeadcount: 40 };

function ontarioRange(range: PayRange) {
  return checkOntario({ ...ON_POSTING, payRange: range }, ON_MANIFEST, "2026-07-01");
}

test("a spread at the width limit passes and one dollar past it warns", () => {
  const atLimit = ontarioRange(ON_RANGE);
  assert.deepEqual(atLimit.findings, []);
  assert.equal(atLimit.spread, 50000);
  assert.equal(atLimit.thresholdComputed, true);
  assert.equal(atLimit.exempt, false);

  const over = ontarioRange({ ...ON_RANGE, min: 149999 });
  assert.deepEqual(
    over.findings.map((finding) => finding.ruleId),
    [RANGE_TOO_WIDE.id],
  );
  assert.equal(over.findings[0]?.at, "/payRange/max");
  assert.equal(over.findings[0]?.severity, "warning");
  assert.match(over.findings[0]?.message ?? "", /a spread of 50001/);
  assert.equal(over.spread, 50001);
});

test("the exemption needs a top strictly above the yearly figure", () => {
  const at = ontarioRange({ ...ON_RANGE, min: 149999, max: 200000 });
  assert.deepEqual(
    at.findings.map((finding) => finding.ruleId),
    [RANGE_TOO_WIDE.id],
  );
  assert.equal(at.exempt, false);

  const above = ontarioRange({ ...ON_RANGE, min: 149999, max: 200001 });
  assert.deepEqual(above.findings, []);
  assert.equal(above.exempt, true);
  assert.equal(above.thresholdComputed, true);
});

test("a currency the width is not read for leaves the threshold uncomputed and the width unread", () => {
  const report = ontarioRange({
    min: 100000,
    max: 200000,
    currency: "USD",
    period: "YEAR",
    stated: "$100,000 - $200,000 USD per year",
  });
  assert.deepEqual(report.findings, []);
  assert.equal(report.thresholdComputed, false);
  assert.equal(report.exempt, false);
  assert.ok(report.notes.some((note) => /the posting states USD/.test(note)));
});

test("a monthly CAD range is measured for width while no exemption is read for it", () => {
  const report = ontarioRange({
    min: 10000,
    max: 70000,
    currency: "CAD",
    period: "MONTH",
    stated: "10,000 - 70,000 CAD per month",
  });
  assert.deepEqual(
    report.findings.map((finding) => finding.ruleId),
    [RANGE_TOO_WIDE.id],
  );
  assert.equal(report.thresholdComputed, false);
  assert.equal(report.exempt, false);
  assert.ok(report.notes.some((note) => /MONTH range/.test(note)));
});

test("an Ontario headcount at the threshold itself is inside the rules", () => {
  const at = checkOntario(ON_POSTING, { employerHeadcount: ONTARIO_MIN_HEADCOUNT }, "2026-07-01");
  assert.equal(at.applies, true);
  assert.deepEqual(at.notApplied, []);
  assert.deepEqual(at.findings, []);

  const below = checkOntario(
    ON_POSTING,
    { employerHeadcount: ONTARIO_MIN_HEADCOUNT - 1 },
    "2026-07-01",
  );
  assert.equal(below.applies, false);
  assert.deepEqual(
    below.notApplied.map((entry) => entry.ruleId).sort(),
    ONTARIO_RULES.map((rule) => rule.id).sort(),
  );
  for (const entry of below.notApplied) {
    assert.match(entry.reason, /25 employees or more on the posting date; the manifest states 24/);
  }
});

test("an internal posting and a date before the rules take effect are each a reason", () => {
  const internal = checkOntario(ON_POSTING, { ...ON_MANIFEST, internalPosting: true }, "2026-07-01");
  assert.deepEqual(internal.findings, []);
  assert.equal(internal.applies, false);
  for (const entry of internal.notApplied) {
    assert.match(entry.reason, /internal posting/);
  }

  const early = checkOntario(ON_POSTING, ON_MANIFEST, "2025-12-31");
  assert.equal(early.applies, false);
  for (const entry of early.notApplied) {
    assert.match(entry.reason, /takes effect on 2026-01-01/);
  }
});

test("with no as-of date and no headcount the rules are read fail-closed", () => {
  const report = checkOntario(ON_POSTING);
  assert.equal(report.applies, true);
  assert.deepEqual(report.findings, []);
  assert.ok(report.notes.some((note) => /fail-closed/.test(note)));
});

test("an aiAssisted step outside screening, assessment and selection is not AI selection", () => {
  const sentence = "We use AI to screen applicants.";
  const report = checkOntario(
    {
      ...ON_POSTING,
      visibleText: `Acme Robotics is hiring in Toronto. WE USE AI   to screen applicants.`,
    },
    {
      ...ON_MANIFEST,
      pipeline: { steps: [{ type: "interview", aiAssisted: true }], aiDisclosure: sentence },
    },
    "2026-07-01",
  );
  assert.deepEqual(report.aiAssistedSteps, []);
  assert.equal(report.aiDisclosureStated, true);
  assert.deepEqual(
    report.findings.map((finding) => finding.ruleId),
    [AI_DISCLOSURE_WITHOUT_AI.id],
  );
  assert.equal(report.findings[0]?.severity, "warning");
  assert.equal(report.findings[0]?.at, "/visibleText");
});

test("an AI screening step with no disclosure sentence fails and names the step", () => {
  const report = checkOntario(
    ON_POSTING,
    { ...ON_MANIFEST, pipeline: { steps: [{ type: " Screening ", aiAssisted: true }] } },
    "2026-07-01",
  );
  assert.deepEqual(report.aiAssistedSteps, ["screening"]);
  assert.equal(report.aiDisclosureStated, false);
  assert.deepEqual(
    report.findings.map((finding) => finding.ruleId),
    [AI_DISCLOSURE.id],
  );
  assert.equal(report.findings[0]?.severity, "error");
  assert.match(report.findings[0]?.message ?? "", /declares no AI-use disclosure sentence/);
});

const G_POSTING: Posting = {
  visibleText: "Staff Engineer at Acme Robotics in Toronto. Apply at jobs.example.com.",
  datePosted: "2026-01-15",
};

const G_REMOTE: Posting = {
  ...G_POSTING,
  visibleText: "Staff Engineer at Acme Robotics. This is a fully remote role across Canada.",
};

const G_MARKUP: JsonLdObject = {
  "@context": "https://schema.org",
  "@type": "JobPosting",
  title: "Staff Engineer",
  description: "Acme Robotics is hiring a Staff Engineer.",
  datePosted: "2026-01-15",
  validThrough: "2026-06-30",
  hiringOrganization: { "@type": "Organization", name: "Acme Robotics" },
  jobLocation: {
    "@type": "Place",
    address: { "@type": "PostalAddress", addressLocality: "Toronto", addressCountry: "CA" },
  },
  baseSalary: {
    "@type": "MonetaryAmount",
    currency: "CAD",
    value: { "@type": "QuantitativeValue", minValue: 100000, maxValue: 150000, unitText: "YEAR" },
  },
};

function googleWithout(property: string): JsonLdObject {
  const copy: Record<string, unknown> = { ...G_MARKUP };
  delete copy[property];
  return copy;
}

function googleFor(markup: JsonLdObject, posting: Posting = G_POSTING) {
  return checkGoogle(posting, markup, {}, { servedOn: "2026-03-01" });
}

test("jobLocationType is read case-insensitively and through a list or a named node", () => {
  const lower = googleFor({ ...G_MARKUP, jobLocationType: "telecommute" }, G_REMOTE);
  assert.deepEqual(lower.findings, []);
  assert.equal(lower.telecommute, true);
  assert.equal(lower.country, "CA");

  const listed = googleFor(
    { ...G_MARKUP, jobLocationType: ["ONSITE", { "@type": "Thing", name: "TELECOMMUTE" }] },
    G_REMOTE,
  );
  assert.equal(listed.telecommute, true);
  assert.deepEqual(listed.findings, []);
});

test("applicantLocationRequirements names the country as a bare string", () => {
  const report = googleFor(
    {
      ...googleWithout("jobLocation"),
      jobLocationType: "TELECOMMUTE",
      applicantLocationRequirements: "Canada",
    },
    G_REMOTE,
  );
  assert.deepEqual(report.findings, []);
  assert.equal(report.country, "Canada");
});

test("a location node that names nothing still counts as stated, so the country rule speaks", () => {
  const unnamed = googleFor(
    {
      ...googleWithout("jobLocation"),
      jobLocationType: "TELECOMMUTE",
      applicantLocationRequirements: { "@type": "Country" },
    },
    G_REMOTE,
  );
  assert.deepEqual(
    unnamed.findings.map((finding) => finding.ruleId),
    [TELECOMMUTE_WITHOUT_COUNTRY.id],
  );
  assert.equal(unnamed.country, undefined);

  const empty = googleFor({
    ...googleWithout("jobLocation"),
    applicantLocationRequirements: {},
  });
  assert.deepEqual(
    empty.findings.map((finding) => finding.ruleId),
    [LOCATION_MISSING.id],
  );
});

test("a baseSalary that is not a node carries no unitText", () => {
  const report = googleFor({ ...G_MARKUP, baseSalary: "100000 CAD per year" });
  assert.deepEqual(
    report.findings.map((finding) => finding.ruleId),
    [UNIT_TEXT_NOT_ENUM.id],
  );
  assert.match(report.findings[0]?.message ?? "", /no value\.unitText/);
});

test("validThrough is read as a date even with a time, and otherwise only reported", () => {
  const expired = googleFor({ ...G_MARKUP, validThrough: "2026-02-28T23:59:59Z" });
  assert.deepEqual(
    expired.findings.map((finding) => finding.ruleId),
    [VALID_THROUGH_EXPIRED.id],
  );
  assert.equal(expired.expired, true);

  const unreadable = googleFor({ ...G_MARKUP, validThrough: 20260630 });
  assert.deepEqual(unreadable.findings, []);
  assert.equal(unreadable.expired, false);
  assert.ok(unreadable.notes.some((note) => /could not be read as a date/.test(note)));
});

test("a serving date outside the calendar falls back to the current date", () => {
  const report = checkGoogle(G_POSTING, googleWithout("validThrough"), {}, { servedOn: "2026-02-30" });
  assert.equal(report.servedOn, new Date().toISOString().slice(0, 10));
  assert.ok(report.notes.some((note) => /not a YYYY-MM-DD date/.test(note)));
  assert.deepEqual(report.findings, []);
});

test("the posting date is read from the markup when the page does not carry one", () => {
  const report = googleFor({ ...G_MARKUP, datePosted: "2026-01-15T09:00:00Z" }, {
    visibleText: G_POSTING.visibleText,
  });
  assert.equal(report.datePosted, "2026-01-15");
  assert.deepEqual(report.findings, []);
});

const SILENT: Posting = {
  visibleText: "Acme Robotics is hiring a Staff Engineer in Warsaw.",
  datePosted: "2026-07-01",
};

function channelFor(manifest: PayChannelManifest, asOf = "2026-07-01") {
  return checkPayChannel(SILENT, manifest, asOf);
}

test("a channel is read case- and space-insensitively", () => {
  const report = channelFor({ payObligations: [{ channel: " Before-First-Interview " }] });
  assert.deepEqual(report.channels, ["before-first-interview"]);
  assert.deepEqual(
    report.findings.map((finding) => finding.ruleId),
    ["pay-channel/too-late"],
  );
  assert.deepEqual(report.notChecked, []);
});

test("the same obligation declared twice is one finding", () => {
  const report = channelFor({
    payObligations: [{ channel: "before-first-interview" }, { channel: "before-first-interview" }],
  });
  assert.equal(report.channels.length, 2);
  assert.deepEqual(
    report.findings.map((finding) => finding.ruleId),
    ["pay-channel/too-late"],
  );
});

test("a channel outside the three is a finding beside the too-late one", () => {
  const report = channelFor({
    payObligations: [{ channel: "before-first-interview" }, { channel: "" }],
  });
  assert.deepEqual(
    report.findings.map((finding) => finding.ruleId).sort(),
    ["pay-channel/too-late", "pay-channel/unknown-channel"],
  );
  const unknown = report.findings.find(
    (finding) => finding.ruleId === "pay-channel/unknown-channel",
  );
  assert.equal(unknown?.at, "/payObligations/1/channel");
  assert.match(unknown?.message ?? "", /""/);
});

test("a step typed pay-range-sent sends the range whatever the flag says", () => {
  const typed = channelFor({
    payObligations: [{ channel: "before-first-interview" }],
    pipeline: { steps: [{ type: "pay-range-sent", payRangeSent: false }, { type: "interview" }] },
  });
  assert.deepEqual(typed.findings, []);
  assert.equal(typed.payRangeSentStep, 0);

  const flagged = channelFor({
    payObligations: [{ channel: "before-first-interview" }],
    pipeline: { steps: [{ type: "screening", payRangeSent: true }, { type: "interview" }] },
  });
  assert.deepEqual(flagged.findings, []);
  assert.equal(flagged.payRangeSentStep, 0);
  assert.equal(flagged.firstInterviewStep, 1);
});

test("the first interview is the one counted, however it is spelled", () => {
  const spaced = channelFor({
    payObligations: [{ channel: "before-first-interview" }],
    pipeline: { steps: [{ type: " INTERVIEW " }, { type: "pay-range-sent" }] },
  });
  assert.deepEqual(
    spaced.findings.map((finding) => finding.ruleId),
    ["pay-channel/too-late"],
  );
  assert.equal(spaced.firstInterviewStep, 0);

  const second = channelFor({
    payObligations: [{ channel: "before-first-interview" }],
    pipeline: {
      steps: [{ type: "interview" }, { type: "pay-range-sent" }, { type: "interview" }],
    },
  });
  assert.equal(second.firstInterviewStep, 0);
  assert.equal(second.findings[0]?.at, "/pipeline/steps/1");
  assert.match(second.findings[0]?.message ?? "", /after the first interview at step 0/);
});

test("a pay-history rule applies on the day it takes effect, not the day after", () => {
  const posting: Posting = {
    ...SILENT,
    applicationForm: { fields: [{ label: "What is your current salary?" }] },
  };

  const onPolish = checkPayChannel(posting, {}, "2025-12-24");
  assert.deepEqual(
    onPolish.findings.map((finding) => finding.ruleId),
    [PAY_HISTORY.id],
  );

  const onDirective = checkPayChannel(posting, {}, "2026-06-07");
  assert.deepEqual(
    onDirective.findings.map((finding) => finding.ruleId).sort(),
    [PAY_HISTORY.id, PAY_HISTORY_DIRECTIVE.id].sort(),
  );
  assert.deepEqual(onDirective.notApplied, []);
});

test("every field that asks is reported, and each rule speaks once per field", () => {
  const report = checkPayChannel(
    {
      ...SILENT,
      applicationForm: {
        fields: [
          { name: "current_salary" },
          { name: "legalName", label: "Legal name", type: "text" },
          { label: "What is your current salary?" },
        ],
      },
    },
    {},
    "2026-07-01",
  );
  assert.deepEqual(
    report.payHistoryQuestions.map((question) => question.at),
    ["/applicationForm/fields/0", "/applicationForm/fields/2"],
  );
  assert.equal(report.findings.length, 4);
  for (const ruleId of [PAY_HISTORY.id, PAY_HISTORY_DIRECTIVE.id]) {
    assert.equal(
      report.findings.filter((finding) => finding.ruleId === ruleId).length,
      2,
      ruleId,
    );
  }
});
