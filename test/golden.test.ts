import { strict as assert } from "node:assert";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { lint } from "../src/lint.ts";
import { sortFindings } from "../src/model.ts";
import { postingFrom, readPosting } from "../src/read.ts";

const FIXTURE_DIR = join(import.meta.dirname, "fixtures");
const GOLDEN_DIR = join(import.meta.dirname, "golden");

const UPDATE_GOLDEN = process.env["UPDATE_GOLDEN"] === "1";

function fixtureNames(): string[] {
  return readdirSync(FIXTURE_DIR)
    .filter((name) => name.endsWith(".html"))
    .sort();
}

function goldenNameFor(fixture: string): string {
  return `${fixture.slice(0, -".html".length)}.json`;
}

function htmlOf(fixture: string): string {
  return readFileSync(join(FIXTURE_DIR, fixture), "utf8");
}

function reportOf(html: string): unknown {
  const read = readPosting(html);
  if (!read.ok) {
    return { ok: false, refusal: read.refusal };
  }
  const posting = postingFrom(read.read);
  const result = lint(posting, {});
  if (!result.ok) {
    return { ok: false, refusal: result.refusal };
  }
  return {
    ok: true,
    asOf: result.report.asOf,
    scripts: read.read.scripts,
    jobPostings: read.read.jobPostings.length,
    payRange: posting.payRange,
    findings: sortFindings([...read.read.findings, ...result.report.findings]),
    applied: result.report.applied,
    notApplied: result.report.notApplied,
  };
}

function reportText(html: string): string {
  return `${JSON.stringify(reportOf(html), null, 2)}\n`;
}

test("every fixture report matches its golden byte for byte", () => {
  const names = fixtureNames();
  assert.ok(names.length > 0, "test/fixtures carries no page");

  for (const name of names) {
    const actual = reportText(htmlOf(name));
    const golden = join(GOLDEN_DIR, goldenNameFor(name));
    if (UPDATE_GOLDEN) {
      writeFileSync(golden, actual);
      continue;
    }
    assert.equal(
      actual,
      readFileSync(golden, "utf8"),
      `${name} no longer reports what test/golden records; rerun with UPDATE_GOLDEN=1 to rewrite the golden files`,
    );
  }
});

test("test/golden carries one report per fixture and nothing else", () => {
  assert.deepEqual(readdirSync(GOLDEN_DIR).sort(), fixtureNames().map(goldenNameFor));
});

test("every fixture is marked synthetic and names no real employer", () => {
  for (const name of fixtureNames()) {
    const html = htmlOf(name);
    assert.match(html, /<!-- Synthetic fixture: /, name);
    assert.match(html, /Acme Robotics/, name);
    assert.match(html, /example\.com/, name);
  }
});

test("two runs over the same fixture report identically", () => {
  for (const name of fixtureNames()) {
    const html = htmlOf(name);
    assert.equal(reportText(html), reportText(html));
  }
});
