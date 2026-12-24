import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import type { CliRun } from "../src/cli.ts";
import { run } from "../src/cli.ts";

const PAGE = fileURLToPath(new URL("./fixtures/clean-posting.html", import.meta.url));

async function lintWith(manifest: unknown): Promise<CliRun> {
  const directory = await mkdtemp(join(tmpdir(), "jobpostrules-"));
  try {
    const path = join(directory, "manifest.json");
    await writeFile(path, JSON.stringify(manifest));
    return await run(["lint", PAGE, "--manifest", path, "--json"]);
  } finally {
    await rm(directory, { recursive: true });
  }
}

function places(result: CliRun): string[] {
  const body = JSON.parse(result.stdout) as { findings: { ruleId: string; at: string }[] };
  return body.findings.map((finding) => `${finding.ruleId} ${finding.at}`);
}

test("a jurisdiction stated in full adds no finding", async () => {
  const result = await lintWith({
    jurisdiction: {
      onsiteLocation: "CA-ON",
      remote: true,
      remoteEligible: ["PL", "US-NY"],
      employerHeadcount: 40,
    },
  });
  assert.equal(result.code, 0);
  assert.deepEqual(places(result), []);
});

test("an unreadable region in the manifest file fails the command", async () => {
  const result = await lintWith({
    jurisdiction: { onsiteLocation: "Ontario", employerHeadcount: 40 },
  });
  assert.equal(result.code, 1);
  assert.deepEqual(places(result), ["jurisdiction/unknown-region /onsiteLocation"]);
});

test("a remote role naming no region fails the command", async () => {
  const result = await lintWith({ jurisdiction: { remote: true, employerHeadcount: 40 } });
  assert.equal(result.code, 1);
  assert.deepEqual(places(result), ["jurisdiction/remote-without-region /remoteEligible"]);
});

test("a missing headcount warns and does not fail the command", async () => {
  const result = await lintWith({ jurisdiction: { onsiteLocation: "CA-ON" } });
  assert.equal(result.code, 0);
  assert.deepEqual(places(result), ["jurisdiction/unknown-headcount /employerHeadcount"]);
});

test("a jurisdiction of the wrong shape is refused rather than thrown or ignored", async () => {
  const cases: readonly (readonly [unknown, string])[] = [
    [null, "/manifest/jurisdiction"],
    ["CA-ON", "/manifest/jurisdiction"],
    [["CA-ON"], "/manifest/jurisdiction"],
    [{ onsiteLocation: 7 }, "/manifest/jurisdiction/onsiteLocation"],
    [{ remote: "true" }, "/manifest/jurisdiction/remote"],
    [{ remoteEligible: "PL" }, "/manifest/jurisdiction/remoteEligible"],
    [{ remoteEligible: ["PL", 7] }, "/manifest/jurisdiction/remoteEligible"],
    [{ employerHeadcount: "40" }, "/manifest/jurisdiction/employerHeadcount"],
  ];
  for (const [jurisdiction, at] of cases) {
    const result = await lintWith({ jurisdiction });
    assert.equal(result.code, 2, JSON.stringify(jurisdiction));
    assert.equal(result.stdout, "");
    const body = JSON.parse(result.stderr) as { refusal: { code: string; at: string } };
    assert.equal(body.refusal.code, "input/bad-manifest");
    assert.equal(body.refusal.at, at);
  }
});
