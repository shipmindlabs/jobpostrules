import assert from "node:assert/strict";
import { test } from "node:test";

import type { LintOptions, LintReport, Manifest } from "../src/lint.ts";
import { lint } from "../src/lint.ts";
import type { Posting } from "../src/model.ts";
import { ONTARIO_RULES } from "../src/rules/ontario.ts";
import { RULES } from "../src/rules/registry.ts";

const RULE_SET = [...RULES, ...ONTARIO_RULES];

const POSTING: Posting = {
  visibleText:
    "Acme Robotics is hiring a Staff Engineer in Toronto. CAD 120,000 - 150,000 per year.",
  datePosted: "2026-02-01",
  existingVacancy: true,
  payRange: { min: 120000, max: 150000, currency: "CAD", period: "YEAR" },
};

function reportOf(manifest: Manifest | undefined, options: LintOptions = {}): LintReport {
  const result = lint(POSTING, manifest, { rules: RULE_SET, ...options });
  assert.ok(result.ok);
  return result.report;
}

test("a manifest declaring no jurisdiction leaves every rule in scope", () => {
  const report = reportOf({});

  assert.ok(report.applied.includes("ca-on/compensation-missing"));
  assert.deepEqual(report.notApplied, []);
  assert.deepEqual(report.findings, []);
  assert.match(report.notes.join(" "), /declares no jurisdiction/);
});

test("a role open only to Poland leaves the Ontario rules out of scope", () => {
  const report = reportOf({ jurisdiction: { onsiteLocation: "PL", employerHeadcount: 40 } });

  const ontario = report.notApplied.filter((entry) => entry.ruleId.startsWith("ca-on/"));
  assert.equal(ontario.length, ONTARIO_RULES.length);
  assert.match(ontario[0]?.reason ?? "", /the rule covers CA-ON; the role is open to PL/);
  assert.ok(report.applied.includes("pay-range/missing"));
});

test("an employer below the threshold leaves the Ontario rules out of scope", () => {
  const report = reportOf({ jurisdiction: { onsiteLocation: "CA-ON", employerHeadcount: 10 } });

  assert.equal(report.notApplied.length, ONTARIO_RULES.length);
  assert.ok(
    report.notApplied.every((entry) => entry.reason.includes("25 employees or more")),
    "every Ontario rule names the threshold it was skipped for",
  );
});

test("an unstated headcount counts every threshold as met and warns", () => {
  const report = reportOf({ jurisdiction: { onsiteLocation: "CA-ON" } });

  assert.ok(report.applied.includes("ca-on/compensation-missing"));
  assert.deepEqual(
    report.findings.map((finding) => finding.ruleId),
    ["jurisdiction/unknown-headcount"],
  );
  assert.equal(report.findings[0]?.severity, "warning");
});

test("a region that cannot be read counts every region rule as reached", () => {
  const report = reportOf({ jurisdiction: { onsiteLocation: "Toronto", employerHeadcount: 40 } });

  assert.ok(report.applied.includes("ca-on/canadian-experience"));
  assert.deepEqual(
    report.findings.map((finding) => finding.ruleId),
    ["jurisdiction/unknown-region"],
  );
});

test("a remote posting naming no eligible region is a finding in the report", () => {
  const report = reportOf({ jurisdiction: { remote: true, employerHeadcount: 40 } });

  assert.ok(
    report.findings.some((finding) => finding.ruleId === "jurisdiction/remote-without-region"),
  );
});

test("a rule outside its window is reported by date rather than by scope", () => {
  const report = reportOf(
    { jurisdiction: { onsiteLocation: "PL", employerHeadcount: 40 } },
    { asOf: "2025-12-31" },
  );

  const entry = report.notApplied.find((candidate) => candidate.ruleId === "ca-on/vacancy-not-stated");
  assert.match(entry?.reason ?? "", /takes effect on 2026-01-01/);
  assert.equal(report.asOf, "2025-12-31");
});
