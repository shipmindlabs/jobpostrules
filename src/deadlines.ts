import type { Finding } from "./model.ts";
import { isIsoDate, sortFindings } from "./model.ts";
import type { CitedRule } from "./rules/registry.ts";
import { applicabilityOn, severityOf } from "./rules/registry.ts";

export const DAY_KINDS = ["calendar", "business"] as const;

export type DayKind = (typeof DAY_KINDS)[number];

export const RETENTION_RECORDS = ["posting", "application-form", "interview-notice"] as const;

export type RetentionRecord = (typeof RETENTION_RECORDS)[number];

export const ONTARIO_EFFECTIVE_FROM = "2026-01-01";
export const ONTARIO_MIN_HEADCOUNT = 25;
export const INTERVIEW_NOTICE_DAYS = 45;
export const RETENTION_YEARS = 3;
export const WASHINGTON_MIN_HEADCOUNT = 15;
export const CURE_WINDOW_DAYS = 5;
export const CURE_WINDOW_EFFECTIVE_FROM = "2025-07-27";
export const CURE_WINDOW_EFFECTIVE_TO = "2027-07-27";

const ESA_URL = "https://www.ontario.ca/laws/statute/00e41";
const RCW_49_58_URL = "https://app.leg.wa.gov/RCW/default.aspx?cite=49.58.110";
const READ_AT = "2026-12-02";

export const INTERVIEW_NOTICE: CitedRule = {
  id: "ca-on/interview-notice-late",
  kind: "law",
  jurisdiction: "CA-ON",
  status: "unverified",
  summary:
    "A candidate the employer interviewed for a publicly advertised job posting is told whether a hiring decision was made, within 45 calendar days after the candidate's last interview. The section carrying the 45 days inside Part III.1 is not confirmed on www.ontario.ca/laws yet, so the rule warns rather than fails.",
  citation: { url: ESA_URL, section: "ESA 2000, s. 8.6.1 (1)", verifiedAt: READ_AT },
  effectiveFrom: ONTARIO_EFFECTIVE_FROM,
  minHeadcount: ONTARIO_MIN_HEADCOUNT,
};

export const RECORD_RETENTION: CitedRule = {
  id: "ca-on/retention-too-short",
  kind: "law",
  jurisdiction: "CA-ON",
  status: "unverified",
  summary:
    "A copy of every publicly advertised job posting and of any associated application form is kept for three years after the posting is removed from public access, and the notice given to an interviewed candidate is kept for three years after it was delivered. The section carrying the retention is not confirmed on www.ontario.ca/laws yet, so the rule warns rather than fails.",
  citation: { url: ESA_URL, section: "ESA 2000, s. 15.1 (9)", verifiedAt: READ_AT },
  effectiveFrom: ONTARIO_EFFECTIVE_FROM,
  minHeadcount: ONTARIO_MIN_HEADCOUNT,
};

export const CURE_WINDOW: CitedRule = {
  id: "us-wa/cure-window",
  kind: "law",
  jurisdiction: "US-WA",
  status: "unverified",
  summary:
    "An employer given written notice that a job posting does not disclose the wage scale or salary range has five business days to correct the posting. The subsection could not be read on app.leg.wa.gov, so the rule is registered unverified and warns rather than fails.",
  citation: { url: RCW_49_58_URL, section: "RCW 49.58.110 (4)", verifiedAt: READ_AT },
  effectiveFrom: CURE_WINDOW_EFFECTIVE_FROM,
  effectiveTo: CURE_WINDOW_EFFECTIVE_TO,
  minHeadcount: WASHINGTON_MIN_HEADCOUNT,
};

export type DeadlineDateField =
  | "lastInterviewOn"
  | "interviewNoticeDeliveredOn"
  | "writtenNoticeOn"
  | "postingCorrectedOn"
  | "postingRemovedOn"
  | "applicationFormRemovedOn"
  | "recordsKeptUntil";

export interface DeadlineManifest {
  readonly employerHeadcount?: number;
  readonly lastInterviewOn?: string;
  readonly interviewNoticeDeliveredOn?: string;
  readonly writtenNoticeOn?: string;
  readonly postingCorrectedOn?: string;
  readonly postingRemovedOn?: string;
  readonly applicationFormRemovedOn?: string;
  readonly recordsKeptUntil?: string;
}

export interface DeadlineRule {
  readonly rule: CitedRule;
  readonly dayKind: DayKind;
  readonly days: number;
  readonly startsAt: string;
  readonly startedOnField: DeadlineDateField;
  readonly metBy: string;
  readonly metOnField: DeadlineDateField;
}

export const DEADLINES: readonly DeadlineRule[] = [
  {
    rule: INTERVIEW_NOTICE,
    dayKind: "calendar",
    days: INTERVIEW_NOTICE_DAYS,
    startsAt: "the candidate's last interview",
    startedOnField: "lastInterviewOn",
    metBy: "the notice reaching the candidate",
    metOnField: "interviewNoticeDeliveredOn",
  },
  {
    rule: CURE_WINDOW,
    dayKind: "business",
    days: CURE_WINDOW_DAYS,
    startsAt: "the written notice to the employer",
    startedOnField: "writtenNoticeOn",
    metBy: "the posting being corrected",
    metOnField: "postingCorrectedOn",
  },
];

export const DEADLINE_RULES: readonly CitedRule[] = [
  INTERVIEW_NOTICE,
  RECORD_RETENTION,
  CURE_WINDOW,
];

interface RetentionSource {
  readonly record: RetentionRecord;
  readonly startsAt: string;
  readonly startedOnField: DeadlineDateField;
}

const RETENTION_SOURCES: readonly RetentionSource[] = [
  {
    record: "posting",
    startsAt: "the posting being removed from public access",
    startedOnField: "postingRemovedOn",
  },
  {
    record: "application-form",
    startsAt: "the form being removed from public access",
    startedOnField: "applicationFormRemovedOn",
  },
  {
    record: "interview-notice",
    startsAt: "the notice being delivered to the candidate",
    startedOnField: "interviewNoticeDeliveredOn",
  },
];

const MS_PER_DAY = 86_400_000;

function timeOf(date: string): number | undefined {
  return isIsoDate(date) ? Date.parse(`${date}T00:00:00Z`) : undefined;
}

function isoOf(time: number): string {
  return new Date(time).toISOString().slice(0, 10);
}

function isWeekendTime(time: number): boolean {
  const day = new Date(time).getUTCDay();
  return day === 0 || day === 6;
}

export function isWeekend(date: string): boolean {
  const time = timeOf(date);
  return time !== undefined && isWeekendTime(time);
}

interface BusinessWalk {
  readonly time: number;
  readonly weekendDaysSkipped: number;
}

function walkBusinessDays(from: number, days: number): BusinessWalk {
  let time = from;
  let counted = 0;
  let weekendDaysSkipped = 0;
  while (counted < days) {
    time += MS_PER_DAY;
    if (isWeekendTime(time)) {
      weekendDaysSkipped += 1;
    } else {
      counted += 1;
    }
  }
  return { time, weekendDaysSkipped };
}

export function addCalendarDays(date: string, days: number): string | undefined {
  const time = timeOf(date);
  return time === undefined ? undefined : isoOf(time + days * MS_PER_DAY);
}

export function addBusinessDays(date: string, days: number): string | undefined {
  const time = timeOf(date);
  return time === undefined ? undefined : isoOf(walkBusinessDays(time, days).time);
}

export function addYears(date: string, years: number): string | undefined {
  const time = timeOf(date);
  if (time === undefined) {
    return undefined;
  }
  const start = new Date(time);
  const year = start.getUTCFullYear() + years;
  const month = start.getUTCMonth();
  const lastDayOfMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return isoOf(Date.UTC(year, month, Math.min(start.getUTCDate(), lastDayOfMonth)));
}

export interface DueDate {
  readonly dueOn: string;
  readonly dayKind: DayKind;
  readonly days: number;
  readonly weekendDaysSkipped: number;
}

export function dueDateOf(deadline: DeadlineRule, startedOn: string): DueDate | undefined {
  const time = timeOf(startedOn);
  if (time === undefined) {
    return undefined;
  }
  if (deadline.dayKind === "calendar") {
    return {
      dueOn: isoOf(time + deadline.days * MS_PER_DAY),
      dayKind: "calendar",
      days: deadline.days,
      weekendDaysSkipped: 0,
    };
  }
  const walk = walkBusinessDays(time, deadline.days);
  return {
    dueOn: isoOf(walk.time),
    dayKind: "business",
    days: deadline.days,
    weekendDaysSkipped: walk.weekendDaysSkipped,
  };
}

export interface ComputedDeadline {
  readonly ruleId: string;
  readonly dayKind: DayKind;
  readonly days: number;
  readonly startsAt: string;
  readonly startedOn: string;
  readonly dueOn: string;
  readonly weekendDaysSkipped: number;
  readonly metOn?: string;
  readonly met?: boolean;
}

export interface ComputedRetention {
  readonly record: RetentionRecord;
  readonly ruleId: string;
  readonly years: number;
  readonly startsAt: string;
  readonly startedOn: string;
  readonly keepUntil: string;
}

export interface DeadlineNotComputed {
  readonly ruleId: string;
  readonly reason: string;
}

export interface DeadlineNotApplied {
  readonly ruleId: string;
  readonly reason: string;
}

export interface DeadlineReport {
  readonly asOf: string;
  readonly findings: readonly Finding[];
  readonly deadlines: readonly ComputedDeadline[];
  readonly retention: readonly ComputedRetention[];
  readonly notComputed: readonly DeadlineNotComputed[];
  readonly notApplied: readonly DeadlineNotApplied[];
  readonly notes: readonly string[];
}

const CITATION_NOTE =
  "A deadline is cited to the section that carries it; a section not read in the primary source is registered as unverified and warns rather than fails.";

const BUSINESS_DAY_NOTE =
  "A business day is a day that is not a Saturday and not a Sunday: public holidays are not modeled, so a due date counted in business days can fall on a public holiday and the day the law gives can be later than the one reported.";

const CALENDAR_DAY_NOTE =
  "A calendar-day count runs straight through Saturdays, Sundays and public holidays, and the due date is not moved off one.";

const RETENTION_NOTE = `Ontario's ${RETENTION_YEARS}-year retention is counted in calendar years: from removal from public access for a posting and for an application form, and from delivery for an interview notice.`;

const HEADCOUNT_UNKNOWN_NOTE =
  "The manifest states no whole number of employees, so every headcount threshold counts as met (fail-closed).";

function headcountKnown(stated: number | undefined): boolean {
  return stated !== undefined && Number.isInteger(stated) && stated >= 0;
}

function notApplicableReason(
  rule: CitedRule,
  manifest: DeadlineManifest,
  asOf: string,
): string | undefined {
  const stated = manifest.employerHeadcount;
  if (
    rule.minHeadcount !== undefined &&
    stated !== undefined &&
    headcountKnown(stated) &&
    stated < rule.minHeadcount
  ) {
    return `the rule covers an employer with ${rule.minHeadcount} employees or more; the manifest states ${stated}`;
  }
  const applicability = applicabilityOn(rule, asOf);
  return applicability.applies ? undefined : applicability.reason;
}

function countedPhrase(deadline: DeadlineRule, due: DueDate, startedOn: string): string {
  const basis =
    due.dayKind === "business"
      ? `${due.weekendDaysSkipped} weekend days skipped, public holidays not modeled`
      : "weekends and public holidays counted straight through";
  return `${due.days} ${due.dayKind} days after ${deadline.startsAt} on ${startedOn} fall due on ${due.dueOn} (${basis})`;
}

export function checkDeadlines(manifest: DeadlineManifest, asOf: string): DeadlineReport {
  const notes: string[] = [CITATION_NOTE, CALENDAR_DAY_NOTE, BUSINESS_DAY_NOTE, RETENTION_NOTE];
  if (!headcountKnown(manifest.employerHeadcount)) {
    notes.push(HEADCOUNT_UNKNOWN_NOTE);
  }

  const findings: Finding[] = [];
  const deadlines: ComputedDeadline[] = [];
  const retention: ComputedRetention[] = [];
  const notComputed: DeadlineNotComputed[] = [];
  const notApplied: DeadlineNotApplied[] = [];

  for (const deadline of DEADLINES) {
    const ruleId = deadline.rule.id;
    const reason = notApplicableReason(deadline.rule, manifest, asOf);
    if (reason !== undefined) {
      notApplied.push({ ruleId, reason });
      continue;
    }

    const statedStart = manifest[deadline.startedOnField];
    if (statedStart === undefined) {
      notComputed.push({
        ruleId,
        reason: `the manifest states no ${deadline.startedOnField}, so the ${deadline.days} ${deadline.dayKind} days after ${deadline.startsAt} were not counted`,
      });
      continue;
    }
    const due = dueDateOf(deadline, statedStart);
    if (due === undefined) {
      notComputed.push({
        ruleId,
        reason: `${deadline.startedOnField} ${JSON.stringify(statedStart)} is not a YYYY-MM-DD date, so the ${deadline.days} ${deadline.dayKind} days after ${deadline.startsAt} were not counted`,
      });
      continue;
    }

    const statedMet = manifest[deadline.metOnField];
    const metOn = statedMet !== undefined && isIsoDate(statedMet) ? statedMet : undefined;
    if (statedMet !== undefined && metOn === undefined) {
      notComputed.push({
        ruleId,
        reason: `${deadline.metOnField} ${JSON.stringify(statedMet)} is not a YYYY-MM-DD date, so the due date is reported and nothing is read as meeting it`,
      });
    }
    const met = metOn === undefined ? undefined : metOn <= due.dueOn;

    deadlines.push({
      ruleId,
      dayKind: due.dayKind,
      days: due.days,
      startsAt: deadline.startsAt,
      startedOn: statedStart,
      dueOn: due.dueOn,
      weekendDaysSkipped: due.weekendDaysSkipped,
      metOn,
      met,
    });

    const counted = countedPhrase(deadline, due, statedStart);
    if (met === false) {
      findings.push({
        ruleId,
        severity: severityOf(deadline.rule),
        message: `The deadline is ${counted}; ${deadline.metBy} is recorded on ${metOn}, after that day.`,
        at: `/${deadline.metOnField}`,
      });
    } else if (met === undefined && asOf > due.dueOn) {
      findings.push({
        ruleId,
        severity: severityOf(deadline.rule),
        message: `The deadline is ${counted}; nothing records ${deadline.metBy}, and the as-of date ${asOf} is past that day.`,
        at: `/${deadline.metOnField}`,
      });
    }
  }

  const retentionReason = notApplicableReason(RECORD_RETENTION, manifest, asOf);
  if (retentionReason !== undefined) {
    notApplied.push({ ruleId: RECORD_RETENTION.id, reason: retentionReason });
  } else {
    const statedKeptUntil = manifest.recordsKeptUntil;
    const keptUntil =
      statedKeptUntil !== undefined && isIsoDate(statedKeptUntil) ? statedKeptUntil : undefined;
    if (statedKeptUntil !== undefined && keptUntil === undefined) {
      notComputed.push({
        ruleId: RECORD_RETENTION.id,
        reason: `recordsKeptUntil ${JSON.stringify(statedKeptUntil)} is not a YYYY-MM-DD date, so the retention end is not compared`,
      });
    }
    for (const source of RETENTION_SOURCES) {
      const startedOn = manifest[source.startedOnField];
      if (startedOn === undefined) {
        notComputed.push({
          ruleId: RECORD_RETENTION.id,
          reason: `the manifest states no ${source.startedOnField}, so the ${RETENTION_YEARS}-year retention of the ${source.record} record was not counted`,
        });
        continue;
      }
      const keepUntil = addYears(startedOn, RETENTION_YEARS);
      if (keepUntil === undefined) {
        notComputed.push({
          ruleId: RECORD_RETENTION.id,
          reason: `${source.startedOnField} ${JSON.stringify(startedOn)} is not a YYYY-MM-DD date, so the ${RETENTION_YEARS}-year retention of the ${source.record} record was not counted`,
        });
        continue;
      }
      retention.push({
        record: source.record,
        ruleId: RECORD_RETENTION.id,
        years: RETENTION_YEARS,
        startsAt: source.startsAt,
        startedOn,
        keepUntil,
      });
      if (keptUntil !== undefined && keptUntil < keepUntil) {
        findings.push({
          ruleId: RECORD_RETENTION.id,
          severity: severityOf(RECORD_RETENTION),
          message: `The ${source.record} record is kept until ${keptUntil}; ${RETENTION_YEARS} calendar years after ${source.startsAt} on ${startedOn} run to ${keepUntil}.`,
          at: "/recordsKeptUntil",
        });
      }
    }
  }

  return {
    asOf,
    findings: sortFindings(findings),
    deadlines,
    retention,
    notComputed,
    notApplied,
    notes,
  };
}
