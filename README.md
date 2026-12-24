# jobpostrules

Lint a job posting before it is published: pay-transparency and disclosure rules by
jurisdiction as of the posting date, prohibited application questions, the pay range
reaching candidates before the first interview, and Google JobPosting markup that matches
the visible page. Rules are data with primary-source citations.

This is a lint, not legal advice.

## The problem

A job posting is published once and then read by everyone: the candidate, the regulator and
the search engine. By the time any of them finds a problem, the ad is already public. The
things that go wrong are not typos, and they are not all in the ad:

- **What the ad owes depends on where the role is open and on the day it went up.** A role
  open to Ontario, Poland and New York is held to all three; a law that takes effect in
  January says nothing about an ad posted in December. Reading the rules as of the day the
  lint runs quietly answers a different question than the one that matters.
- **The prohibited question is usually in the form, not in the ad.** The ad can state its
  range perfectly while the application form asks what the applicant is paid now, or asks
  for Canadian experience in a dropdown nobody reread.
- **A disclosure duty can be met too late.** Stating the range somewhere in the pipeline is
  not the same as stating it before the first interview, and whether it arrives in time is
  a property of the hiring pipeline rather than of the page.
- **The markup can say something the page does not.** A candidate reads the visible text;
  Google reads the JSON-LD. When the two disagree on the title, the salary or the location,
  the posting is wrong in a way that no single document shows.

So the input is the rendered page *and* a manifest describing the hiring around it: the
regions the role is open to, the headcount, the pipeline, the declared obligations and the
dates after the posting that deadlines run from.

Two things follow from that, and they shape the whole tool. Rules are data carrying a
primary-source citation, so a rule that cannot be looked up cannot fail a posting: severity
is derived from how well the source has been read, never written by hand. And where the
input does not decide the answer, the lint does not guess: a missing headcount counts every
threshold as met, a figure whose grouping cannot be read without a locale is refused rather
than compared, and a page whose two JobPosting blocks disagree is not linted at all. Every
skipped rule and uncomputed count is reported with the reason it was skipped.

## Status

Core phase. In place:

- The pay range: a range is two numbers, one currency and one period, or it is a finding.
- The rule registry, so a rule can only fail a posting once its primary source has been
  read.
- `lint()`, reading law rules as of the day the ad was posted.
- The jurisdiction union: the rules that apply are the union over every region the role is
  open to, read by `lint()` and by the command line from the manifest's `jurisdiction`.
- Ontario's job-posting duties under the Employment Standards Act, 2000, Part III.1,
  covering expected compensation, the existing-vacancy statement, the AI-use disclosure and
  the Canadian-experience prohibition.
- Reading the posting from rendered HTML: its JobPosting markup and its visible text.
- The command line: `jobpostrules lint page.html --manifest manifest.json`.
- The Google JobPosting rules: the required properties, the exact `unitText` enum, the
  country a fully remote role names and an expired `validThrough`, all read on the date the
  page is served.
- The markup-to-page parity rules: the title, the salary figures, the currency and each
  place name the markup states must be found in the visible text, with the figures read in
  the manifest's locale rather than guessed.
- The pay channel and the application questions: a before-first-interview obligation is met
  in the ad or by a pay-range-sent step strictly before the first interview, and the
  application form is scanned for pay-history questions in English and Polish.
- The deadlines that run after a posting, each declaring whether it counts calendar or
  business days, covering Ontario's 45-day interview notice and three-year retention and
  Washington's five-business-day cure window.

Wiring the Ontario, Google, parity, pay-channel and deadline modules into `lint()` follows.

## Requirements

Node 22.18 or newer. TypeScript sources run directly under Node, so there is no build
step. parse5 (MIT), pinned to an exact version, is the only runtime dependency.

```sh
npm install
npm test
```

## Usage

```ts
import { checkPayRange } from "./src/payrange.ts";

const findings = checkPayRange({
  visibleText: "Acme Robotics is hiring a Staff Engineer. Apply at jobs.example.com.",
  datePosted: "2026-01-15",
  payRange: {
    min: 120000,
    max: 150000,
    currency: "USD",
    period: "YEAR",
    stated: "$120,000 - $150,000 per year",
  },
});
// findings: []
```

A `Finding` carries `ruleId`, `severity`, `message` and `at`, the path inside the posting
that the finding points at. Findings sort by severity, then rule id, then path, so two
runs over the same posting print identically.

## Reading a rendered page

The input is HTML that is already rendered: there is no network and no browser.
`readPosting(html)` returns the JobPosting objects carried by the page's
`application/ld+json` scripts, including those inside a `@graph`, and the visible text
with `script`, `style`, `template`, `[hidden]` and `aria-hidden="true"` elements removed
and whitespace normalized.

```ts
import { postingFrom, readPosting } from "./src/read.ts";

const result = readPosting(html);
if (result.ok) {
  result.read.jobPostings; // the JobPosting objects, in document order
  result.read.visibleText; // "Staff Engineer Acme Robotics is hiring. ..."
  result.read.findings; // [{ ruleId: "input/bad-jsonld", ... }, ...]
  postingFrom(result.read); // the visible text, datePosted and baseSalary as a Posting
}
```

A script that is not JSON is `input/bad-jsonld`, a finding naming the index of that script
among the `application/ld+json` scripts on the page: a broken block is reported, never
thrown, and the other blocks are still read. Two JobPosting blocks that disagree on
`title` are refused as `input/conflicting-jobposting`: which of the two the page states is
undecidable, so the page is not linted at all rather than linted against a guess.

| Rule id | Severity | Refuses |
| --- | --- | --- |
| `input/bad-jsonld` | error | An `application/ld+json` script that is not JSON. |

`postingFrom()` reads `datePosted` and the `baseSalary` of the first JobPosting block into
a `Posting`, so a page can be linted as it stands; whether that markup says what the
visible page says is the parity check below.

## Command line

```sh
node bin/jobpostrules.ts lint page.html --manifest manifest.json
node bin/jobpostrules.ts lint page.html --manifest manifest.json --as-of 2026-01-15 --json
```

`page.html` is read from disk as rendered HTML and `manifest.json` as a JSON object. The
report prints the findings, how many of each severity there are, and the rules applied and
not applied with the reason each was skipped. `--as-of` reads the law rules as of that day
instead of the posting date in the markup, and `--json` prints the same report as one JSON
object.

The manifest states where the role is open and how many people the employer has under
`jurisdiction`:

```json
{
  "jurisdiction": {
    "onsiteLocation": "CA-ON",
    "remote": true,
    "remoteEligible": ["PL", "US-NY"],
    "employerHeadcount": 40
  }
}
```

| Exit | Means |
| --- | --- |
| 0 | The report carries no error; a warning is reported and does not fail the command. |
| 1 | The report carries at least one error. |
| 2 | The input could not be read, so nothing was linted. |

An exit of 2 writes a refusal to standard error, as `{"ok": false, "refusal": {...}}` under
`--json`:

| Refusal | Means |
| --- | --- |
| `input/usage` | The command line could not be read. |
| `input/unreadable-file` | The page or the manifest could not be read from disk. |
| `input/bad-manifest` | The manifest is not a JSON object, or its `jurisdiction` carries a value of the wrong type. |
| `input/bad-as-of` | `--as-of` is not a YYYY-MM-DD date. |
| `input/conflicting-jobposting` | Two JobPosting blocks on the page disagree on `title`. |
| `input/no-as-of` | The page states no posting date and no `--as-of` was given. |

## As of the posting date

A law changes on a date; an ad is posted on a date. `lint()` reads the rules as of the day
the ad was posted, never the day the lint runs:

```ts
import { lint } from "./src/lint.ts";

const result = lint(posting, manifest);
if (result.ok) {
  result.report.asOf; // "2026-01-15", the posting date
  result.report.notApplied; // [{ ruleId, reason }, ...]
}
```

`options.asOf` is used first, then `posting.datePosted`; with neither the input is refused
as `input/no-as-of` rather than linted against today. A cited rule carries `effectiveFrom`
and an optional `effectiveTo`, both inclusive dates: a rule whose window does not contain
`asOf` goes into `report.notApplied` with the reason it was skipped instead of being
dropped silently, and `report.asOf` records the date the report was built from. Shape
rules check the posting against itself, so they carry no window and always apply.

`manifest.jurisdiction` is read as described below. `manifest.jobPosting` carries the
JobPosting markup for the markup checks that follow; it is accepted and not yet read.

## Which rules apply

A role open to more than one place is held to every one of them:

```ts
import { checkJurisdiction } from "./src/jurisdiction.ts";

const report = checkJurisdiction({
  onsiteLocation: "CA-ON",
  remote: true,
  remoteEligible: ["PL", "US-NY"],
  employerHeadcount: 40,
});
report.reached; // the rule ids reached by any of those regions
report.outOfScope; // [{ ruleId, reason }, ...]
```

The applicable set is the union over the onsite location and every remote-eligible region,
each rule then filtered by its `minHeadcount` threshold. Regions are ISO 3166-1 countries
(`PL`) or ISO 3166-2 subdivisions (`CA-ON`, `US-NY`); a role open to a whole country is
taken to reach every subdivision in it, and a role open to one subdivision is reached by a
rule covering its country.

That union is the strictest place the role reaches. It is a conservative approximation for
a lint, not a statement of legal scope. Which regions the role is open to is a hiring
decision: the report reads it and never asks for it to be changed to get out of a rule.

Fail-closed, with `report.notes` saying which case applied: when the headcount is not a
stated whole number every threshold counts as met, and when the regions cannot be read in
full every region-scoped rule counts as reached. A rule outside the set is listed in
`report.outOfScope` with its reason rather than dropped silently.

`lint()` reads the same object from `manifest.jurisdiction`: its findings join the report,
and a rule out of scope goes into `report.notApplied` with its reason. A manifest that
declares no jurisdiction counts every region-scoped rule as reached, and `report.notes`
says so.

| Rule id | Severity | Refuses |
| --- | --- | --- |
| `jurisdiction/remote-without-region` | error | A posting marked remote that names no eligible region. |
| `jurisdiction/unknown-region` | error | A region that is neither an ISO 3166-1 country nor an ISO 3166-2 subdivision. |
| `jurisdiction/unknown-headcount` | warning | A headcount that is not a stated whole number; every threshold then counts as met. |

## Rule registry

`src/rules/registry.ts` holds the shape rules as records and the checks every rule record
is held to. A law or platform rule carries an id, a jurisdiction, a status, an effective
window, an optional `minHeadcount` threshold and a citation `{url, section, verifiedAt}`.
Its severity is derived from the status, never written by hand:

| Status | Severity | Means |
| --- | --- | --- |
| `in-force` | error | Read in the primary source and in force. |
| `advisory` | warning | Guidance or a regulator's reading rather than a statute. |
| `unverified` | warning | Written from a secondary source; the primary source is not read yet. |
| `pending` | info | Enacted but not yet applicable. |

So a rule without a read primary-source citation cannot fail a posting. Shape rules
(`input/*`, `pay-range/*`, `jurisdiction/*`, `parity/*`, `pay-channel/*`) carry
`kind: "shape"`: they check the posting against itself and need no citation. A jurisdiction
module exports its own records, and a caller composes them with `RULES`:
`[...RULES, ...ONTARIO_RULES]` is what `lint()` and `checkJurisdiction()` accept.

`test/registry.test.ts` fails the build when a law or platform rule is missing `url`,
`section` or `verifiedAt`, when its effective window is malformed or ends before it
starts, or when an in-force rule cites a host outside the allowlist in
`src/rules/sources.ts`: EUR-Lex, `www.ontario.ca/laws`, ISAP, `developers.google.com` and
the US state legislature hosts listed there by name. A `minHeadcount` that is not a whole
number of employees above zero fails the build too.

## Pay range rules

| Rule id | Severity | Refuses |
| --- | --- | --- |
| `pay-range/missing` | error | A posting with no pay range at all. |
| `pay-range/min-above-max` | error | A low end above the high end. |
| `pay-range/unknown-currency` | error | A currency that is not an ISO 4217 alpha-3 code. |
| `pay-range/unknown-period` | error | A period outside `HOUR`, `DAY`, `WEEK`, `MONTH`, `YEAR`. |
| `pay-range/open-ended` | warning | Open-ended wording in the stated range: `120k+`, `up to`, `competitive`, `DOE`. |

## Ontario

`src/rules/ontario.ts` reads a posting against the job-posting duties in the Employment
Standards Act, 2000, Part III.1 and O. Reg. 476/24, in force from 2026-01-01 for an
employer with 25 or more employees on the posting date:

```ts
import { checkOntario } from "./src/rules/ontario.ts";

const report = checkOntario(posting, { employerHeadcount: 40 }, "2026-02-01");
report.findings; // sorted findings
report.notApplied; // [{ ruleId, reason }, ...]
report.spread; // the width of the stated range
report.thresholdComputed; // false unless the range is CAD a year
```

| Rule id | Severity | Refuses |
| --- | --- | --- |
| `ca-on/compensation-missing` | error | A posting stating neither the expected pay nor a range. |
| `ca-on/range-too-wide` | warning | A CAD range wider than 50,000 with no exemption. |
| `ca-on/vacancy-not-stated` | warning | A posting that does not say whether it is for an existing vacancy. |
| `ca-on/ai-disclosure` | error | AI-assisted screening with no disclosure sentence in the visible text. |
| `ca-on/ai-disclosure-without-ai` | warning | A disclosure sentence with no AI-assisted step in the pipeline. |
| `ca-on/canadian-experience` | error | A Canadian-experience requirement in the posting text or the application form. |

Expected pay stated as one figure is a range whose ends coincide, so `min` equals `max`
and the width is zero. A CAD range wider than 50,000 fails unless the expected pay or the
top of the range is above 200,000 a year; that threshold is computed for a `YEAR` range
only. A `HOUR`, `DAY`, `WEEK` or `MONTH` range gets no exemption, `report.thresholdComputed`
is false and a note says the threshold was not computed. A range in another currency is
not measured against the 50,000 limit, and a note says so.

The posting states whether it is for an existing vacancy through `posting.existingVacancy`:
`true` or `false` both state it, and leaving it out is the finding.

### Artificial intelligence in the pipeline

The manifest's `pipeline` lists the steps an applicant goes through, each with a `type` and
an `aiAssisted` flag, and declares the sentence the ad uses to disclose that use:

```ts
const report = checkOntario(
  posting,
  {
    employerHeadcount: 40,
    pipeline: {
      steps: [{ type: "screening", aiAssisted: true }, { type: "interview" }],
      aiDisclosure: "Acme uses artificial intelligence to screen applicants for this role.",
    },
  },
  "2026-02-01",
);
report.aiAssistedSteps; // ["screening"]
report.aiDisclosureStated; // whether the declared sentence is in the visible text
```

When a `screening`, `assessment` or `selection` step is `aiAssisted`, the declared sentence
appears in the visible text or `ca-on/ai-disclosure` fails; an `aiAssisted` step of another
type carries no disclosure duty. A sentence that reaches the visible text while no such step
is `aiAssisted` is `ca-on/ai-disclosure-without-ai`, a warning: the duty attaches to the use
of the tool, not to the sentence, so the mismatch between the ad and the pipeline is reported
rather than failed. A manifest with no `pipeline` reads no AI-assisted step, and a note says
so.

### Canadian experience

Neither the posting text nor the application form schema in `posting.applicationForm` carries
a requirement related to Canadian experience: a phrase from
`src/lexicon/canadian-experience.ts` in the visible text, or in a form field's name, label or
options, fails `ca-on/canadian-experience` with the matched phrase quoted and `at` pointing
at the field. Matching is case-insensitive over normalized whitespace. The lint reads the
phrase where it appears, not whether the sentence around it frames the experience as a
requirement.

### Citations

The sections are cited as read on `www.ontario.ca/laws`. `ca-on/range-too-wide` and
`ca-on/vacancy-not-stated` are registered as `unverified`, so they warn rather than fail:
the width in O. Reg. 476/24 and the vacancy statement in Part III.1 are in the lint, but
their section numbering is not confirmed in the primary source yet.
`ca-on/ai-disclosure-without-ai` is registered as `advisory`: it is a reading of how the
disclosure duty attaches rather than a prohibition in the statute. `lint()` does not read
the Ontario manifest yet.

## Google JobPosting markup

`src/rules/google.ts` reads the JobPosting markup on the page against Google's structured
data documentation for job postings, cited on `developers.google.com`:

```ts
import { checkGoogle } from "./src/rules/google.ts";

const report = checkGoogle(posting, markup, { workplaceType: "remote" }, { servedOn: "2026-03-01" });
report.servedOn; // "2026-03-01", the date the markup was read on
report.datePosted; // "2026-01-15", the date the ad was posted
report.country; // the country a fully remote role names, if it names one
report.findings;
report.notApplied; // [{ ruleId, reason }, ...]
```

| Rule id | Severity | Refuses |
| --- | --- | --- |
| `google/required-property-missing` | error | Markup stating no `datePosted`, `description`, `hiringOrganization` or `title`. |
| `google/location-missing` | error | Markup with neither `jobLocation` nor `applicantLocationRequirements`. |
| `google/unit-text-not-enum` | error | A `baseSalary.value.unitText` outside `HOUR`, `DAY`, `WEEK`, `MONTH`, `YEAR`. |
| `google/telecommute-without-country` | error | `jobLocationType` `TELECOMMUTE` naming no country. |
| `google/telecommute-not-remote` | error | `TELECOMMUTE` markup while the manifest declares a hybrid workplace. |
| `google/telecommute-text-unstated` | warning | `TELECOMMUTE` markup with no fully-remote statement in the visible text. |
| `google/valid-through-expired` | error | A `validThrough` earlier than the serving date while the markup is still on the page. |

The `unitText` enum is exact and case-sensitive: `"year"` fails where `YEAR` passes. A
fully remote role names its country in `applicantLocationRequirements` or in
`jobLocation.address.addressCountry`; a `TELECOMMUTE` block the manifest declares hybrid is
the markup contradicting the employer, so it fails. Whether the visible text says the role
is fully remote is read as a text heuristic over the phrases in `FULLY_REMOTE_PHRASES`, so
a missing statement warns rather than fails.

Unlike the law rules, these run on the date the page is served rather than the posting
date: a page that is still served carries its markup today, so `options.servedOn` defaults
to the current date and the report names both dates. A page carrying no JobPosting block
leaves every rule in `report.notApplied` rather than failing it. The rules are registered
as `platform` rules; `lint()` does not read them yet.

## The markup says what the page says

`src/rules/parity.ts` reads the markup field by field and looks for each value in the
visible text: a candidate reads the page, not the JSON-LD.

```ts
import { checkParity } from "./src/rules/parity.ts";

const report = checkParity(posting, markup, { locale: "en-US" });
report.locale; // "en-US", the locale the figures were read with
report.groupSeparator; // "," and report.decimalSeparator "."
report.figures; // [120000, 150000], the figures the visible text states
report.compared; // the markup paths found in the visible text
report.notCompared; // [{ field, reason }, ...]
report.findings;
report.notApplied; // [{ ruleId, reason }, ...]
```

| Rule id | Severity | Refuses |
| --- | --- | --- |
| `parity/title-mismatch` | error | A `title` the visible text does not carry. |
| `parity/salary-mismatch` | error | A `baseSalary` figure that is not among the figures the visible text states. |
| `parity/currency-mismatch` | error | A currency reaching the page neither as its code nor as the locale's symbol. |
| `parity/location-mismatch` | error | An `addressLocality`, `addressCountry` or `applicantLocationRequirements` name the visible text does not carry. |
| `parity/ambiguous-number` | error | A figure in the visible text whose grouping cannot be read without guessing. |
| `parity/bad-grouping` | error | A group of other than three digits after a grouping separator. |

A finding names the field and both values: what the markup states and what the page states,
so the fix is a text edit rather than a hunt. `baseSalary` is compared as `minValue` and
`maxValue`, or as `value` where the markup states one figure, and every `addressLocality`
and country name is compared, including each entry of a `jobLocation` array.

### Reading the figures

The figures in the visible text are read with the manifest's locale, never guessed:
`120.000` is 120000 in `de-DE` and 120 in `en-US`. With no locale stated, a figure carrying
a grouping or decimal separator is refused as `parity/ambiguous-number` and the stated
salary goes into `report.notCompared` rather than being compared against a guess. A
separator the stated locale uses neither for grouping nor for the decimal fraction is
refused the same way. A group of other than three digits after a grouping separator is
`parity/bad-grouping`: `120,00` in `en-US` is not read as 12000 and not read as 120.
`120k` reads as 120000, but only with the explicit `k` suffix: `120` is 120 and `120kg` is
120.

The currency reaches the page as its ISO 4217 code or as the symbol the stated locale uses
for it, so `$120,000` states USD in `en-US` and `120 000 zł` states PLN in `pl-PL`. A
two-letter `addressCountry` such as `US` is a code rather than a name the page can carry,
so it goes into `report.notCompared` with that reason instead of failing. A page carrying
no JobPosting block leaves every parity rule in `report.notApplied`. The rules are shape
rules: they hold the page against its own markup, so they carry no citation and no
effective window. `lint()` does not read them yet.

## The pay reaches the candidate, and no one asks past pay

`src/rules/paychannel.ts` reads how each declared pay obligation reaches the candidate and
scans the application form schema for a pay-history question:

```ts
import { checkPayChannel } from "./src/rules/paychannel.ts";

const report = checkPayChannel(
  posting,
  {
    payObligations: [{ ruleId: "pl/pay-before-interview", channel: "before-first-interview" }],
    pipeline: { steps: [{ type: "screening" }, { type: "pay-range-sent" }, { type: "interview" }] },
  },
  "2026-07-01",
);
report.adStatesRange; // whether the ad itself states the range
report.payRangeSentStep; // 1, the step that sends the range to the candidate
report.firstInterviewStep; // 2
report.payHistoryQuestions; // [{ at, phrase }, ...]
report.notChecked; // [{ channel, reason }, ...]
report.notApplied; // [{ ruleId, reason }, ...]
```

| Rule id | Severity | Refuses |
| --- | --- | --- |
| `pay-channel/too-late` | error | A before-first-interview obligation met neither in the ad nor by a step before the first interview. |
| `pay-channel/unknown-channel` | error | A channel outside `in-ad`, `before-first-interview` and `on-request`. |
| `form/pay-history` | warning | An application form asking what the applicant is paid now or was paid before. |
| `form/pay-history-directive` | warning | The same question read against Directive 2023/970. |

### The channel the obligation reaches the candidate through

The manifest types each pay obligation by channel. A `before-first-interview` obligation is
met when the ad states the range, or when a pipeline step sends it strictly before the first
`interview` step: a step whose `type` is `pay-range-sent`, or any step carrying
`payRangeSent: true`. The same step or a later one fails `pay-channel/too-late`, and so does
a pipeline with no such step at all, or no pipeline at all while the ad is silent. The
finding points at the step that sends the range, or at `/pipeline/steps` where nothing does.

An `in-ad` obligation is read by the ad rule of the place that states it, and an
`on-request` obligation is met after the ad is published, so both go into
`report.notChecked` with that reason rather than being checked here. A manifest that
declares no obligation or no pipeline reads no channel and says so in `report.notes`.

### The pay-history question

Every field of `posting.applicationForm` is scanned by name, label and options against the
phrases in `src/lexicon/pay-history.ts`, in English and Polish. A field name carries its
question as `currentSalary` or `current_salary`, so both are folded to the words a phrase is
written in before matching; the finding quotes the matched phrase and points at the field.
`Expected monthly pay` is a question about the future, not about past pay, and passes.

Poland's Labour Code, Art. 18(3f) § 2, in force from 2025-12-24, is cited on
`isap.sejm.gov.pl` and registered as `unverified`: the article is in the lint from a
secondary source, so the question warns until that text is read. Directive 2023/970, Article
5(2), is registered as `advisory` and cited on EUR-Lex: it binds the member state rather
than the employer, so it warns rather than fails whatever its transposition. Each rule is
read as of the given date, so a question on a form before 2025-12-24 leaves both rules in
`report.notApplied` with the reason. `lint()` does not read the pay-channel manifest yet.

## Deadlines after the posting, counted in calendar or business days

`src/deadlines.ts` counts the deadlines that run after the ad is published. Every deadline
rule declares the kind of day it counts, `calendar` or `business`, so no due date is
reported without saying what it was counted in:

```ts
import { checkDeadlines } from "./src/deadlines.ts";

const report = checkDeadlines(
  {
    employerHeadcount: 40,
    lastInterviewOn: "2026-02-01",
    interviewNoticeDeliveredOn: "2026-03-10",
    writtenNoticeOn: "2027-07-23",
    postingRemovedOn: "2026-03-18",
    applicationFormRemovedOn: "2026-04-01",
  },
  "2027-07-27",
);
report.deadlines; // [{ ruleId, dayKind, days, startedOn, dueOn, weekendDaysSkipped, met }, ...]
report.retention; // [{ record, startedOn, keepUntil, years }, ...]
report.notComputed; // [{ ruleId, reason }, ...]
report.notApplied; // [{ ruleId, reason }, ...]
report.notes; // what the count does and does not model
```

| Rule id | Severity | Counts | Refuses |
| --- | --- | --- | --- |
| `ca-on/interview-notice-late` | warning | 45 calendar days | A notice to an interviewed candidate delivered after the 45th calendar day following that candidate's last interview. |
| `us-wa/cure-window` | warning | 5 business days | A posting not corrected by the fifth business day following the written notice to the employer. |
| `ca-on/retention-too-short` | warning | 3 calendar years | A posting, an application form or an interview notice kept for less than three years. |

A deadline is reported whether or not it was met: `dueOn` with `met` true, `met` false, or
`met` undefined where nothing records the event yet. An unmet deadline becomes a finding
when the recorded event is after the due date, or when nothing records it and the as-of
date is already past that day; the message names the count, the day kind and the due date.

### Calendar days and business days

A calendar count runs straight through Saturdays, Sundays and public holidays and the due
date is not moved off one: 45 calendar days after 2026-02-01 fall due on 2026-03-18. A
business count skips Saturdays and Sundays only, and `weekendDaysSkipped` reports how many
it skipped: 5 business days after Friday 2027-07-23 fall due on Friday 2027-07-30, two
weekend days later than the 2027-07-28 a calendar count would give.

Public holidays are not modeled. A due date counted in business days can therefore fall on
a public holiday, and the day the law gives can be later than the one reported; every
report says so in `report.notes` rather than leaving the reader to assume otherwise.

### Ontario's interview notice and three-year retention

The interview notice is due 45 calendar days after the candidate's last interview, read
from `lastInterviewOn` and met by `interviewNoticeDeliveredOn`. The three-year retention is
counted in calendar years and runs from a different event per record: from removal from
public access for the posting (`postingRemovedOn`) and for the application form
(`applicationFormRemovedOn`), and from delivery for the interview notice
(`interviewNoticeDeliveredOn`). `recordsKeptUntil` earlier than any of those three ends is
the finding, and it names the end it fell short of. Three calendar years from 2028-02-29
run to 2031-02-28: the count lands on the last day of February rather than rolling into
March.

Both sections are cited on `www.ontario.ca/laws` and registered as `unverified`: the
sections carrying the 45 days and the retention inside Part III.1 are not confirmed in the
primary source yet, so they warn rather than fail.

### Washington's cure window

An employer given written notice that a posting does not disclose the wage scale or salary
range has five business days to correct it, counted from `writtenNoticeOn` and met by
`postingCorrectedOn`. The rule carries `effectiveTo` 2027-07-27, so it applies through that
day inclusive and goes into `report.notApplied` with the reason after it. It is cited to
RCW 49.58 on `app.leg.wa.gov` and registered as `unverified`: the subsection could not be
read there, so it warns rather than fails.

### Thresholds and dates the manifest cannot state

Each rule reads its own `minHeadcount` threshold, so a 20-employee employer is outside
Ontario's 25 and inside Washington's 15. Fail-closed as elsewhere: a headcount that is not
a stated whole number counts every threshold as met, and `report.notes` says so. A date
that is not a YYYY-MM-DD date, or an event the manifest does not state at all, goes into
`report.notComputed` with the reason: the count is reported as not made rather than made
against a guess. `lint()` does not read the deadline manifest yet.

## Fixtures

Every fixture in this repository is synthetic: Acme and `example.com`, never a real
employer, posting or candidate.

## License

MIT. Maintained by [Shipmind Labs](https://shipmindlabs.com).
