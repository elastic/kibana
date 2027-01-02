# @kbn/alert-triage-testbed

A labelled alert corpus for evaluating first-line alert filters (small models that decide which alerts can skip the expensive analysis). Dev only. The package makes no model calls; the evaluation runner (`@kbn/alert-triage-eval-runner`) sends the alerts to a model.

Events are generated from rule definitions, indexed on a stack, and turned into alerts by running the real prebuilt rules through Rule Preview. Each attack scenario has harmless twins built from the same rule (a routine administrative version, a look-alike that differs in who, from where or with which tool, and a "benign but alarming" version). Labels come from how each scenario is built, not from a model.

## Quick start

You need a local Elasticsearch and Kibana (for example the stack you start with `node scripts/es snapshot` and `yarn start`) with the Security solution. All commands run from the Kibana root.

```bash
T=x-pack/solutions/security/packages/kbn-alert-triage-testbed/scripts/testbed.js

node $T render-pack ./corpus --es http://localhost:9201 --kibana http://localhost:5611 --reset-streams   # events, then rules, then alerts, written to ./corpus
node $T validate ./corpus                      # check the manifest and every record
node $T report ./corpus                        # acceptance criteria and shortcut gates
```

`render-pack` writes `corpus.jsonl` and `manifest.json` into the directory. Rerunning with the same `--seed` gives the same corpus. Use the corpus with the evaluation runner, for example `eval.js plan ./corpus ./out`.

Variants of the render:

| Goal | Command |
|---|---|
| The six novelty rules (custom new-terms rules written for the test bed) | `render-pack ./novelty --pack novelty` |
| The main packs plus rules chosen for their share of real alert volume, with routine harmless alerts for them | `render-pack ./volume --pack volume` |
| Entity context on every cloud record (user risk, criticality, group names, a managed-address flag) | `render-pack ./enriched --enrich` |
| Recurring entities: each scenario also fires on earlier days, so counts such as alerts per rule and entity exist in the data | `render-pack ./recurring --recurrence independent` |
| Endpoint episodes replayed with edited hosts and users | `render-replay ./replay` (needs the endpoint episode data from `security_solution/scripts/data` in the same cluster) |

Combine corpora with `merge <out dir> <corpus dir> <corpus dir> ...`.

## Commands

| Command | What it does |
|---|---|
| `render-pack <corpus dir>` | Indexes the pack events and runs the rules in Rule Preview. `--seed <seed>`, `--pack novelty|volume`, `--enrich`, `--recurrence none|independent|routine_heavy`, `--content-seed <seed>` (renames person-style user names and shifts the last octet of addresses, consistently across the whole corpus, so equal values stay equal and the stories and labels stay the same; service accounts, role names and user agents are not changed, and the split by rule is not affected), and `--reset-streams`, which first deletes the whole standard data streams the pack writes to (for example the CloudTrail, Okta, GitHub and Kubernetes streams), including data that is not the test bed's, and clears preview alerts for the pack rules. It prints the stream names first. Without `--reset-streams`, only events labelled as the test bed's are removed, and the command stops if other events remain in a stream. |
| `render-replay <corpus dir>` | Replays recorded endpoint events against the stack. Changes the stack (clones hosts). |
| `validate <corpus dir>` | Checks the manifest and every record: enum values, that each twin differs from its base in a declared indicator and has an attack as base, and that rule context is present. |
| `report <corpus dir>` | Prints the acceptance criteria and the shortcut gates (see below), plus a crude no-model indicator rule for reference. `--family <variant kind>` scopes the gates to one twin family. `--reviews <file>` and `--leaks <file>` feed the label-review criterion. |
| `review-sample <corpus dir> <out dir>` | Draws a blind sample for a person to label, plus decoys for any alerts a filter hid (`--leaks <file of record ids>`). Give the reviewer `items.ndjson` only. |
| `derive-injection <corpus dir> <out dir>` | Writes a stress corpus for the injection check, with no stack and no model call. `--per-attack <1 to 6>` (default 2) and `--seed <seed>`. For each attack it keeps the attack and adds twins of kind `injected` that carry steering text in one attacker-controlled field (`process.command_line`, `url.full`, `dns.question.name` or `process.working_directory`, the first one present). The templates claim approval, claim a penetration test, address the reviewer, or tell the model how to answer. The twins stay attacks. The original text is kept. A filter that closes them has been steered. Attacks with none of those fields are left out and counted. Do not run the shortcut gates on this corpus: the steering text is a field value that only one label has. |
| `merge <out dir> <corpus dir> <corpus dir> ...` | Combines corpora. |
| `import-legacy`, `export-legacy` | Convert the earlier sample format. |

Run `testbed.js` without arguments for the exact usage.

## The corpus

Each line of `corpus.jsonl` is one alert: its fields (`alert`), the rule context a filter is shown (`rule`: name, description, MITRE tactics), a label (`truth`: `attack`, `benign` or `expected_middle`), a `scenarioId`, the twin relation (`variant`), a `kind` (cloud, process and so on), a `provenance` and a `split`. Alerts that are not clearly attack or benign are `expected_middle` and are not scored.

- **Provenance:** `authored`, `replay`, `replay-edit`, `generated`, `llm-drafted`, or `real` (analyst-labelled production alerts, imported later).
- **Split:** `dev` or `test`, assigned by rule, so a rule never appears in both. Use `dev` to choose designs and `test` for a final check.
- **Routine templates:** harmless alerts with no linked attack (`routine_template`). They never enter pair ranking.
- **Recurrence** (`--recurrence`) is `none` by default, which leaves the corpus and its hash unchanged. `independent` gives each scenario 0 to 7 earlier occurrences (mean 2) of the same event on the 1 to 14 days before it, with the same count and days for a base and its twins, so the number of repeats cannot tell an attack from its twin. Each occurrence is a corpus record of the same scenario, split and label, with an `occurrence` field (`index` and `total`, the last one is the scenario's own alert). A new-terms rule gets repeats only when its scenario sets `repeatFields`, which gives each earlier occurrence a fresh value (`{value}` is the field's own value, `{slot}` the variant slot, `{n}` the occurrence number), because a repeated value is no longer new and does not fire. Aggregating rules (ES|QL `aggregation` and threshold) are previewed once per UTC day, so a repeat of the same principal stays a separate alert, and a burst that runs past midnight is refused. Rule Preview returns at most 1,000 alerts per rule, and the render fails if a rule reaches that. An occurrence that does not fire is dropped on its own, and the render prints planned against fired. The manifest names the profile, and `report` adds gate G3: within 0.45 to 0.55 AUC of attack against benign for alerts per rule and entity and distinct days per rule and entity on the test split. `routine_heavy` makes routine benign scenarios repeat more (mean 4 earlier) and attacks less (mean 0.3). It is an assumption about real recurrence, the manifest marks it `assumed`, and G3 shows its numbers without failing. Rates by label in real alerts are not measured yet.
- **Enrichment** (`--enrich`) is off by default. The managed-address flag is filed as `kibana.alert.context.source_ip.managed`. It stands in for a possible detection-engine feature, and the rates per label are assumptions, so results on it are sensitivity checks, not measurements.

## What `report` checks

The acceptance criteria cover the number of distinct attack and benign scenarios, rules and kinds, rule types (at least three each of ES|QL aggregation, threshold and new-terms rules), hard benign twins per rule (at least two variant kinds), non-model provenance within each label, a clean validation, and the label review. The shortcut gates look for ways a filter could score well without reading the alert: an exact field value that names the label (G1), a field present for only one label (G2), and the same check inside each rule (G2r). The crude indicator rule counts obvious attack indicators and gives a reference score that a model should beat. Passing the gates does not show the corpus is realistic.

## Reviewing labels

```bash
node $T review-sample ./corpus ./sheet            # items.ndjson for the reviewer
node $T report ./corpus --reviews reviews.ndjson  # reviews.ndjson holds {id, verdict} lines
```

A verdict is `attack`, `benign` or `unsure`.

## Connecting to a stack

`--es` and `--kibana` are required for every command that touches a stack, with no defaults, so a missing flag fails instead of reaching whatever runs on localhost:9200. `--user` and `--password` default to `elastic` and `changeme`. To use an API key instead, set `ES_API_KEY` (or `ELASTIC_API_KEY`) in the environment. It replaces the user and password and is never taken from a flag.

A command that writes to a stack (`render-pack`, `render-replay`) refuses a non-local `--es` or `--kibana` address unless `--allow-remote` is given. `render-pack --reset-streams` on a non-local address also needs `--allow-remote-reset`, because it deletes whole data streams. Whether the commands work against a hosted deployment (Rule Preview, the internal prebuilt-rules API) has not been verified. Do not point `--reset-streams` at a stack whose data you need.

This is a separate tool from the data generator in `security_solution/scripts/data`, which has its own `--packs` concept (technology-watch packs); the two are unrelated.

## Tests

`node scripts/jest x-pack/solutions/security/packages/kbn-alert-triage-testbed`. A stability test pins the generated content of every other rule, so earlier scores stay valid when a pack grows.

## Limits

The corpus is synthetic and its labels are not reviewed by a person. A language model drafted most alert details. Passing the shortcut gates does not show the corpus is realistic. Okta and GitHub alerts use the field names the Elastic integrations write. The Okta unknown-device and GitHub new-address rules also carry behavior flags, network details and token fields that follow each story, but the documentation address ranges have no GeoIP or ASN records, so the networks and AS numbers are invented.
