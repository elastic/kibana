# Known issues: workflows the visual builder cannot fully reproduce

**Date:** 2026-12-01
**Branch:** `feat/workflow-graph-authoring-poc-boxes` (evidence from run20 on 2026-11-26, Kibana commit `2236f9d34c02`, plus live checks on 2026-12-01)
**Scope:** the gaps that keep a library workflow from being rebuilt *exactly* through the graph builder's forms. Run20 rebuilt all 190 library workflows on a dev instance by driving the real UI (never the YAML tab) and compared the saved result with the original. This file turns every gap that was left over into one documented known issue, with the evidence, a score and a cost. It replaces the run19 version of this file.

## How to read this

- **"Library"** means the 190 workflows rebuilt in run20: 70 templates of the `elastic/workflows` repository rendered with mock values, 109 examples and 11 workflows from a zip. Each one is named below by its display name and its workflow `id` as stored on the instance (for example `prepare-an-investigation-handoff`; some ids end in `-1`). Line numbers are lines of that workflow's YAML as stored on the instance (the run's `workflows.json`). The library is not in the repo as files.
- **"Complete" / "exact"** means the rebuilt workflow matches the original. The form adds some defaults of its own (`push-case: false`, `include_comments`, `failOnError`…); those count as "exact + form defaults" and are **not** gaps (see the last section).
- **Owner** says where the fix belongs: **product** (the form/panel), **script** (the rebuild harness, which lives outside the repo), or **both**.
- Counts come from the 190-workflow library. They show how often a *pattern* occurs there, not how often users hit it in production.

## Summary

Run20: 3390 of 3471 steps reproduced (97.7%). 117 workflows exact, 28 exact + form defaults, **45 partial**. Of the 81 steps not reproduced, 26 are `max-iterations` settings the harness did not set and 18 are SentinelOne steps that are not in the actions menu.

Against run19 (137 workflows, 17 partial, 3 of which were completed by the scheduled-form work):

- The library changed: 133 workflows are in both runs, 57 are new, 4 are gone (matched by name).
- **The 14 partial workflows that remained after the run19 re-check are the same 14 now**, with the same causes. The other 119 common workflows are all still exact or exact + form defaults, so the scheduled form, the trigger join and the menu icon changes caused **no regression** (this closes the main limit of the run19 version of this file).
- The other **31 partial workflows are new** (not in run19, matched by name). Their causes are the script gaps below (HG-1 to HG-3), four new product issues (KI-09 to KI-12), and the one-item-list pattern of KI-05, which now reaches 7 workflows.

A workflow can have several causes; the table counts it under each. Product issues first, then the script's own gaps.

### Product issues

| ID | Gap | Owner | Workflows | Impact (3–9) | Cost | Priority |
|---|---|---|---:|---:|---|---|
| [KI-04](#ki-04-multi-line-text-in-a-single-line-field) | **Multi-line text** is flattened: manual-input description (and, unconfirmed, a `data.set` value) | product | 4 | 6 | S | **P1** |
| [KI-09](#ki-09-a-quoted-number-or-boolean-in-dataset-cannot-be-authored) | **Quoted `"0"` / `"true"` in `data.set`** is written as a number / boolean | product | 5 | 8 | S–M | **P1** |
| [KI-05](#ki-05-a-one-item-list-is-written-as-a-string) | **One-item list** (`tags`, `alert_ids`) is written as a string | script (A) or product (B) | 7 | 5 | S (A) / M (B) | **P1** with A |
| [KI-11](#ki-11-a-steps-max-step-size-has-no-control) | Step-level **`max-step-size`** has no control | product | 2 | 7 | S–M | **P2** |
| [KI-03](#ki-03-the-picker-does-not-offer-eventcaseids) | Picker does not offer **`event.caseIds`** (value is already exact) | script, then product | 5 | 4 | S (script) / M (product) | **P2** with script |
| [KI-07](#ki-07-the-insert-data-picker-closes-itself-near-the-bottom-of-the-window) | **Insert-data picker closes itself** near the bottom of a short window | product | 1 | 4 | S | **P2** |
| [KI-10](#ki-10-retry-condition-and-the-default-retry-delay) | Retry **`condition`** has no control; a retry gets a **default `delay`** | product | 3 | 8 | M | **P2** |
| [KI-06](#ki-06-a-whole-list-reference-to-an-undeclared-path-is-written-as-a-list-item) | **Whole-list reference** to an undeclared path becomes a list item (`tags`) | product | 1 | 6 | M | **P2** |
| [KI-02](#ki-02-a-step-level-foreach-has-no-control) | **Step-level `foreach`** (shorthand) has no control | product | 1 | 4 | S–M | **P3** |
| [KI-12](#ki-12-sentinelone-steps-are-not-in-the-actions-menu) | **SentinelOne** (`sentinelone2.*`) steps are not in the actions menu | product / connector owner | 3 | 6 | L | **P3** |
| [KI-08](#ki-08-schedules-the-form-leaves-to-the-yaml-tab) | Schedules with a **`dtstart`**; no Hourly, no "last day" | by design | 1 | 4 | M–L | **P4** |
| [KI-01](#ki-01-error-handling-on-an-if-step) | **`on-failure` on `if`** steps | product, engine-gated | 1 | 5 | L | **P4** |

### Gaps in the script, not in the product

These make a workflow count as partial although the form can build it (checked against the product for each, see its section). They are cheap, and HG-1 alone accounts for 19 of the 45.

| ID | Gap | Workflows | Steps | Cost |
|---|---|---:|---:|---|
| [HG-1](#hg-1-the-object-form-of-max-iterations-is-never-set) | Object form of **`max-iterations`** (`{ limit, on-limit }`) is never set | 19 | 26 | S |
| [HG-2](#hg-2-a-ref-manual-input-is-typed-as-a-string) | A **`$ref` manual input** is rebuilt as a plain string input | 1 | 1 | S |
| [HG-3](#hg-3-a-key-with-no-control-breaks-the-fields-after-it) | A **root key with no control** breaks the fields after it (`http`) | 2 | 2 | S |

### Which partial workflow is blocked by what

45 workflows, each with every cause found for it. The "how far each fix group goes" table after it is computed from this one: a workflow counts as done when all of its causes are fixed.

| Workflow (`id`) | Causes |
|---|---|
| Investigate sign-in with an agent (`investigate-sign-in-with-an-agent`) | KI-01 |
| Prepare an investigation handoff (`prepare-an-investigation-handoff`), Restore identity access (`restore-identity-access`), Suspend Okta access and revoke sessions (`suspend-okta-access-and-revoke-sessions`), Draft a detection improvement request (`draft-a-detection-improvement-request`), Publish an approved detection review issue (`publish-an-approved-detection-review-issue`) | KI-03 |
| Index commits (`index-commits-1`) | KI-02 |
| sources.pagerduty.get_incidents (`sources-pagerduty-get-incidents-1`) | KI-07 |
| Summarize Hackernews (`summarize-hackernews-1`) | KI-08 |
| Windows ClickFix Investigation (`windows-clickfix-investigation-1`) | KI-05 **and** KI-06 |
| sources.github.get (`sources-github-get-1`), sources.zendesk.search (`sources-zendesk-search-1`), Semantic Knowledge Search (`semantic-knowledge-search-1`) | KI-04 |
| Remediate GenAI MCP Config (`remediate-genai-mcp-config`) | HG-1 and KI-04 (unconfirmed) |
| Uninstall Recent MSI After Malicious Installer Alert (`uninstall-recent-msi-after-malicious-installer-alert`), K8s CrashLoopBackOff Investigation (OTel) (`k8s-crashloopbackoff-investigation-otel`) | KI-09 |
| Suspicious GenAI Agent Skills — Detection and Removal (`suspicious-genai-agent-skills-detection-and-removal`), Collect Windows Browser History (`collect-windows-browser-history`) | HG-1 and KI-09 |
| Close Alert Duplicates Automatically (`close-alert-duplicates-automatically`) | KI-09 and KI-05 |
| Remediate Identity - Suspected Phishing Kit or AiTM Compromise (`remediate-identity-suspected-phishing-kit-or-aitm-compromise-1`), Broken widget hunter (`broken-widget-hunter`), Mark Alert as Acknowledged (`mark-alert-as-acknowledged-1`) | KI-05 |
| Alerts with Young Domain (`alerts-with-young-domain`) | KI-10 and KI-05 |
| Sensitive File Download from Young Domain (`sensitive-file-download-from-young-domain`) | HG-1, KI-10 and KI-05 |
| The Hacker News Threat Hunt (`the-hacker-news-threat-hunt`) | HG-3, KI-10 and KI-11 |
| Elastic Security Labs Threat Hunt (`elastic-security-labs-threat-hunt-1`) | HG-3 and KI-11 |
| SentinelOne Endpoint Threat Triage (`sentinelone-endpoint-threat-triage`), SentinelOne Mitigate or Roll Back Threat with Approval (`sentinelone-mitigate-or-roll-back-threat-with-approval`), SentinelOne isolate malicious endpoint with approval (`sentinelone-isolate-malicious-endpoint-with-approval`) | KI-12 |
| Terminate GenAI Process Activity (`terminate-genai-process-activity`), Remove Selected AI Extension (`remove-selected-ai-extension`), Remediate GenAI File Artifact (`remediate-genai-file-artifact`), Prometheus Auto SLO Policies (`prometheus-auto-slo-policies`), Enumerate GenAI Skills and MCP (`enumerate-genai-skills-and-mcp`), Enumerate GenAI Session Secret Indicators (`enumerate-genai-session-secret-indicators`), Disk Capacity Forecast Alert (`disk-capacity-forecast-alert`), Block IP or Domain on Windows Firewall (`block-ip-or-domain-on-windows-firewall`), Stop AWS EC2 Instance (`stop-aws-ec2-instance`), Re-enable AWS GuardDuty Detector (`re-enable-aws-guardduty-detector`), Quiesce AWS Lambda Function (`quiesce-aws-lambda-function`), Disable AWS IAM Console Access (`disable-aws-iam-console-access`), Deactivate AWS IAM Access Key (`deactivate-aws-iam-access-key`), Create AWS EBS Forensic Snapshots (`create-aws-ebs-forensic-snapshots`), Cancel AWS KMS Key Deletion (`cancel-aws-kms-key-deletion`) | HG-1 only |
| Alert Notification Group to Slack (`alert-notification-group-to-slack`) | HG-2 |

**How far each fix group goes** (cumulative, of the 45):

| Done | Partial workflows that become exact |
|---|---:|
| Script gaps HG-1 to HG-3 | 16 |
| + KI-03 (script option) | 21 |
| + KI-05 (script option A) | 24 |
| + KI-04 and KI-09 (product, both small) | 33 |
| + KI-10 and KI-11 | 37 |
| The rest: KI-01, KI-02, KI-06, KI-07, KI-08, KI-12 | 8 |

**Quickest wins:** the script gaps (16 of 45 on their own) and then KI-04 and KI-09, the two small product fixes that complete 9 more. KI-09 and KI-10 are the ones with a real correctness risk for users, not just for coverage: the form writes something that means something different, and says nothing.

## How the scores work

Each issue gets three sub-scores of 1–3, added into an **Impact** of 3–9:

- **Reach (R):** how many library workflows contain the pattern. 1 = one workflow, 2 = 2 to 6, 3 = 7 or more. *(Rule applied the same way to every issue in this version; the run19 file used a looser reading of "common pattern" for `event.caseIds`, which now scores R2.)*
- **Fidelity risk (F):** 1 = what the form writes is equivalent to the original, or nothing wrong is written, 2 = the value is changed in a way an author could notice, 3 = the form silently writes something that means something else.
- **Authoring dead end (A):** 1 = the user can reach the value another way inside the form, 2 = awkward or only through a workaround, 3 = no way at all except the YAML tab.

**Cost** is a rough engineering estimate for the fix including tests: **S** = under a day, **M** = one to three days, **L** = more than three days or blocked on another team. **Priority** = Impact ÷ cost weight (S = 1, S–M = 1.5, M = 2, M–L = 2.5, L = 3): **P1** ≥ 5, **P2** 3 to under 5, **P3** 2 to under 3, **P4** under 2. These are judgement scores for ordering work, not commitments. The script gaps (HG) are not scored: they affect coverage numbers, not users.

---

## KI-04: Multi-line text in a single-line field

**Owner:** product · **Impact 6** (R2 F2 A2) · **Cost S** · **Priority P1**

**Problem.** In the manual trigger's *Inputs* builder, an input's **Description** is a one-line text field. A description written as a list or paragraphs loses its line breaks when it is edited or rebuilt, and cannot be authored with them. The same limitation was already fixed for string constants and for the input *Default value* (both are textareas). A second instance showed up in run20 on a `data.set` value (see below), unconfirmed.

| | |
|---|---|
| Field | manual trigger `inputs.<name>.description` (JSON-schema `description`) |
| Library examples | **sources.github.get**, `sources-github-get-1`, input `pull_request_method` (description from L55: a "What to retrieve…" header and indented option lines; `resource_type` at L12 is multi-line too but was not reported). **sources.zendesk.search**, `sources-zendesk-search-1`, input `query` (L12, a `\|` block). **Semantic Knowledge Search**, `semantic-knowledge-search-1`, inputs `namespace_root` (L14, a bulleted list) and `namespace_scope` (L22) |
| Library reach | 6 workflows have a multi-line input description; 3 are partial for it. The other 3 (`sources-pagerduty-search-1`, `sources-github-search-1`, `sources-github-list-1`) rebuilt without a reported difference; why they differ from the three above was not investigated |
| Seen in the run | `different: input <name>`: the saved description has the line breaks collapsed (for example `…filter:- "integration" for…`) |

**Second instance, unconfirmed.** `remediate-genai-mcp-config`, step `set_cmd` (`data.set`, L143): `with.command` is a `|-` block of Liquid lines. The saved value has every line break replaced by a space. The value cell of the `data.set` key/value field is a `ReferenceTextInput` (`public/features/workflow_visual_editor/ui/key_value_field.tsx`, L186–203); whether that input is single-line was **not** checked. Treat it as a hypothesis until someone types a newline into that cell.

**Root cause (description).** `EuiFieldText` for the description at `public/shared/ui/schema_property_builder/schema_property_list.tsx` L240.

**Fix and cost.** Use the same `EuiTextArea` pattern as the default value in that file (rows = lines, up to 8, resizable); check the outputs builder if it shares the component. The harness already types newlines into a textarea. **S**, plus one Jest test and the existing Scout input spec. If the `data.set` cell turns out to be single-line too, that part is a separate **S–M**.

**Done when.** The 3 description workflows rebuild exact; `remediate-genai-mcp-config` once its `max-iterations` (HG-1) is also set.

---

## KI-09: A quoted number or boolean in `data.set` cannot be authored

**Owner:** product · **Impact 8** (R2 **F3** **A3**) · **Cost S–M** · **Priority P1**

**Problem.** In a `data.set` step the author wrote a **string** that looks like a number or a boolean (`"0"`, `"true"`, `"false"`). The form's value cell takes whatever the user types as plain text and converts a plain `0`, `true` or `false` to a number or boolean. There is no way to say "keep this as a string": typing the quotes stores them literally (`"\"0\""`). So the saved workflow has `0` where the original had `"0"`. A later step that compares or concatenates the value can behave differently (a Liquid `== "true"` against a boolean `true`, for instance); no run-time test was done for this.

| | |
|---|---|
| Step type / field | `data.set`, any key of `with` whose value is a quoted number or boolean |
| Library examples | **Uninstall Recent MSI After Malicious Installer Alert**, `uninstall-recent-msi-after-malicious-installer-alert`, `init_counters` (L136), `uninstall_count: "0"` at L139. **Close Alert Duplicates Automatically**, `close-alert-duplicates-automatically`, `init_counters` (L76), `closed_count: "0"` at L79. **Collect Windows Browser History**, `collect-windows-browser-history`, `remember_zip` (L231) `zip_done` and `remember_get_file` (L308) `get_done`, both `"false"`. **K8s CrashLoopBackOff Investigation (OTel)**, `k8s-crashloopbackoff-investigation-otel`, `flag_leak_suspected` (L247) `leak_suspected: "true"` L250 and `leak_suspected: "false"` L256. **Suspicious GenAI Agent Skills — Detection and Removal**, `suspicious-genai-agent-skills-detection-and-removal`, `set_missing_verdict` (L426), `confidence: "0"` |
| Library reach | 5 workflows, 7 steps. Pattern counted on every `data.set` value that is a string of digits or `true`/`false`/`null` |
| Seen in the run | `different: with.<key>`, expected `"0"`, built `0` (and `"true"` → `true`) |

**Root cause (verified live and in code).** `coerceSingleWord` in `public/features/workflow_visual_editor/lib/coerce_single_word.ts` returns a typed value only for a plain scalar and otherwise leaves the text as it is; `key_value_field.tsx` applies it to the cell when the field is typed (`typedValues`). Typing `"0"` into the cell therefore yields the text `"0"` with its quotes. Probe on 2026-12-01: after typing the quotes the saved YAML held `"\"0\""`.

**Fix and cost.** Decide how the author says "string": (a) a value wrapped in matching quotes is taken as that string (the quotes are removed), or (b) a small type toggle on the cell. Either way, show an existing `"0"` as a string, so that opening and saving does not turn it into a number; whether that already holds was **not tested**. **S–M**: `coerceSingleWord`, the cell, Jest tests, one Scout case.

**Done when.** The five workflows rebuild their `data.set` values exact (two also need HG-1 and one KI-05).

---

## KI-05: A one-item list is written as a string

**Owner:** script (option A) or product (option B) · **Impact 5** (R3 F1 A1) · **Cost S (A) / M (B)** · **Priority P1** with A

**Problem.** Fields that take a string *or* a list (`tags` of `cases.findCases`, `alert_ids` of `security.setAlertStatus` and `security.setAlertTags`) are written as a plain string when the author entered **one** value: `tags: "x"` instead of the original `tags: ["x"]`. The two are equivalent for the engine as far as the schema says (the field accepts both), but the YAML shape differs and the comparison reports a difference.

| | |
|---|---|
| Step type / field | `cases.findCases` `with.tags`; `security.setAlertStatus` and `security.setAlertTags` `with.alert_ids` |
| Library examples | **Remediate Identity - Suspected Phishing Kit or AiTM Compromise**, `remediate-identity-suspected-phishing-kit-or-aitm-compromise-1`, `find_existing_case` (L91), L96 `tags: ["aitm-containment"]`. **Broken widget hunter**, `broken-widget-hunter`, `list_open_broken_cases` (L31), L36 `tags: [broken-widget]`. **Mark Alert as Acknowledged**, `mark-alert-as-acknowledged-1`, `acknowledge_alert` (L17), L21–22 `alert_ids: ["{{ inputs.alert_id }}"]`. **Close Alert Duplicates Automatically**, `close-alert-duplicates-automatically`, `close_duplicate` (L226, `alert_ids` L233) and `tag_duplicate` (L239, `alert_ids` L244), both `["{{ foreach.item[3] }}"]`. **Windows ClickFix Investigation**, `windows-clickfix-investigation-1`, `lookup_case_by_recovery_tag` (L2804, `tags` L2808–2809). **Sensitive File Download from Young Domain** (`find_open_case` L369, `tags` L374) and **Alerts with Young Domain** (`find_open_case` L301, `tags` L306): a one-item list holding a reference |
| Library reach | 7 workflows, 9 steps (`findCases.tags` 5 workflows; `alert_ids` 3). The 6 one-item `tags` lists of `cases.createCase` in the library rebuilt without a difference, so that step does not collapse them |
| Seen in the run | `different: with.tags` / `with.alert_ids`, expected `["aitm-containment"]`, built `"aitm-containment"` |

**Root cause.** For `tags`: `fromTags(tags, acceptsSingle)` in `public/features/workflow_visual_editor/lib/list_value.ts` L35, "one value stays a plain string when the schema allows it". For `alert_ids` the same behaviour is seen in the saved YAML; **the code path was not traced**.

**Options.** (A) Keep what is written and make the comparison treat `x` and `[x]` as equal for single-accepting fields (script only, **S**). (B) Preserve the shape the field already had: editing an existing one-item list keeps a list (**M**, changes what the form writes, needs tests). Recommended: A, because it does not change the form's output. With A, three workflows (`remediate-identity-…-1`, `broken-widget-hunter`, `mark-alert-as-acknowledged-1`) become exact; the others need their other causes fixed too.

**Done when.** Those three are exact; ClickFix also needs KI-06.

---

## KI-11: A step's `max-step-size` has no control

**Owner:** product · **Impact 7** (R2 F2 A3) · **Cost S–M** · **Priority P2**

**Problem.** A step can carry `max-step-size` (the largest output it may produce, for example `10mb`). The workflow settings flyout has the workflow-level setting; the **step panel has no control for the step-level key**, so the form drops it and the rebuilt step runs with the engine's default limit instead. Authors of steps that fetch large documents (feeds, files) lose the value they set on purpose.

| | |
|---|---|
| Step type / field | `http` and `data.set`, root key `max-step-size` |
| Library examples | **The Hacker News Threat Hunt**, `the-hacker-news-threat-hunt`, `fetch_feed` (`http`, L26), `max-step-size: 10mb` at L28. **Elastic Security Labs Threat Hunt**, `elastic-security-labs-threat-hunt-1`, `fetch_feed` (L26) L28 `max-step-size: 20mb` and `decode_feed` (`data.set`, L39) L41 `max-step-size: 20mb` |
| Library reach | 2 workflows, 3 steps |
| Seen in the run | `missing: max-step-size` ×3; script note "no form control for max-step-size". In the same steps the run also lost `with.url`, `timeout` and `on-failure`: that part is **HG-3**, not the product (verified with a copy of the script that skips the control-less key: url, method, timeout and the retry then come through) |

**Root cause.** No field is built for the key in the step panel. Not traced further; the workflow-level control is in the settings flyout.

**Fix and cost.** A *Max step size* field under *Advanced* for the step types that accept it, reusing the size parsing of the workflow-level control; Jest test and a script case. **S–M**. The engine's default limit was not looked up; F2 assumes it differs from the values above.

**Done when.** Both workflows report no `max-step-size` difference (after HG-3; The Hacker News Threat Hunt also needs KI-10).

---

## KI-03: The picker does not offer `event.caseIds`

**Owner:** script first, then product (design call) · **Impact 4** (R2 F1 A1) · **Cost S (script) / M (product)** · **Priority P2** with the script option

**Problem.** A workflow started from the Cases UI receives `event.caseIds`, but a **manual** trigger declares only `inputs`, so the *Insert data* picker's "Trigger event" group lists only `spaceId` and `inputs`. A `foreach` over `${{ event.caseIds }}` is therefore typed as text (it works), and the harness records "the picker does not offer `event.caseIds`; typed as text instead" and counts the step as **not reproduced even though its value is exact**.

| | |
|---|---|
| Step type / field | `foreach` step, field `foreach` (Data side), value `${{ event.caseIds }}` |
| Library examples | **Prepare an investigation handoff**, `prepare-an-investigation-handoff`, step `selected_case` (L34), `foreach` at L36 (also `condition` at L28 and `event.caseIds.length == 1` at L32). Same step in **Restore identity access** (`restore-identity-access`, L33), **Suspend Okta access and revoke sessions** (`suspend-okta-access-and-revoke-sessions`, L36), **Draft a detection improvement request** (`draft-a-detection-improvement-request`, L36), **Publish an approved detection review issue** (`publish-an-approved-detection-review-issue`, L44) |
| Library reach | 6 workflows reference `event.caseIds` (5 partial; **Create a case from a reported invoice email** also uses it and is not partial) |
| Seen in the run | 5 steps `not_reproduced` with only the script issue; no diff in the saved YAML |

**Root cause.** The catalog is "per-trigger event schema, derived only from this workflow's configured trigger" (`build_data_reference_catalog.ts` around L277). `caseIds` is not part of a manual trigger's declared event.

**Options.** **A (script, S, recommended now):** treat "typed as text and the value is exact" as an informational note, not a non-reproduction; the 5 workflows become exact with no product change. **B (product, M):** have the picker also list references the workflow already uses but that are not declared (blurs "declared" and "assumed"). **C (product, M):** let the manual trigger declare the Cases-UI context so `caseIds` is part of its event.

**Done when.** The 5 workflows report exact. B or C additionally need a picker test.

---

## KI-07: The Insert-data picker closes itself near the bottom of the window

**Owner:** product (the harness exposes it) · **Impact 4** (R1 F1 A2) · **Cost S** · **Priority P2**

**Problem.** Opening the picker on a field that sits near the bottom edge of the window and typing in its search box can close the picker while the user types. It looks like the picker "refusing" the text; the user has to reopen it. The harness hits it deterministically on the first Data box of a long form.

| | |
|---|---|
| Step type / field | any field with a Data side; seen on `pagerduty_mcp.browseIncidents`, `with.request.limit` (a number) |
| Library example | **sources.pagerduty.get_incidents**, `sources-pagerduty-get-incidents-1`, step `list-incidents` (L42), `limit: ${{inputs.limit}}` at L48 |
| Library reach | 1 step in the library, but it depends on window height and field position, so more in practice |
| Seen in the run | script note "the picker does not offer `event.inputs.limit`; typed as text instead"; the value is exact. The pick button is focused, no popover is open, 0 rows. The row **is** in the catalog (it appears when the same steps are done by hand) |

**Root cause (verified in run19, unchanged).** `public/features/workflow_visual_editor/ui/data_reference_picker.tsx` L206–228: the popover closes on any `scroll` whose target contains its anchor, including the **document**. With little room below the field the browser scrolls the page to keep the focused search box in view; that scroll closes the picker. With a 2400 px tall window the issue disappears; at the harness's 1300 px it does not.

**Fix and cost.** Ignore scrolls caused by the picker's own focus, or close only for scrolls of the anchor's own scroll ancestors, not the document (**S**); a Jest test with a document scroll event; optionally flip the popover above the field when there is no room below. For the harness, a taller window is a workaround.

**Done when.** `get_incidents` reports no picker issue at the default harness window.

---

## KI-10: Retry `condition` and the default retry delay

**Owner:** product · **Impact 8** (R2 **F3** **A3**) · **Cost M** · **Priority P2**

**Problem.** The step's *Error handling* section has *Continue*, *Retry*, *Max attempts* and *Delay* only. A retry can also carry a **`condition`** (retry only when the error matches, for example a rate limit); the form has no control for it and drops it, so the rebuilt step **retries on every error**, which is a different behaviour, written without a warning. Separately, when a retry has no `delay` the form writes its default, `delay: 5s`.

| | |
|---|---|
| Step type / field | any step with `on-failure.retry`, keys `condition` and `delay` (`WorkflowRetrySchema` in `src/platform/packages/shared/kbn-workflows/spec/schema.ts` has `condition`) |
| Library examples | **Sensitive File Download from Young Domain**, `sensitive-file-download-from-young-domain`, `whois_lookup` (`http`, L231): `retry` with `max-attempts: 3`, `delay: 10s`, `condition: "${{ error.details.status == 429 }}"` at L238, then `continue: true`. **Alerts with Young Domain**, `alerts-with-young-domain`, `whois_lookup` (L191), `condition: "steps.self.error.status : 429"` at L198. **The Hacker News Threat Hunt**, `the-hacker-news-threat-hunt`, `fetch_feed` (L26): `retry: max-attempts: 2` at L34–35 with no `delay` |
| Library reach | 2 workflows with a condition, 1 with a retry that has no delay (3 workflows, 3 steps) |
| Seen in the run | `different: on-failure`: expected `retry {max-attempts: 3, delay: 10s, condition: …}`, built `retry {max-attempts: 3, delay: 10s}` (the condition is gone). The default delay was seen in a probe of `fetch_feed` on 2026-12-01 (built retry had `delay: "5s"`), not as a run diff, because that step's whole `on-failure` was lost to HG-5 in the run |

**Root cause.** `public/features/workflow_visual_editor/ui/step_error_handling_section.tsx` builds only Max attempts and Delay and writes `delay: 5s` when the retry is switched on. The two expression syntaxes in the library (`${{ … }}` and a KQL-like `steps.self.error.status : 429`) mean a condition field must accept either; which the engine evaluates was not checked.

**Fix and cost.** A *Retry condition* field in the section, reusing the `if` step's condition control; write `delay` only when set (or show the default as a placeholder, not a value). **M**: the control, the section's state and writing, Jest tests, one Scout case. Decide the delay default with the engine first.

**Done when.** `whois_lookup` in both workflows rebuilds exact; `fetch_feed` also needs HG-3 and KI-11.

---

## KI-06: A whole-list reference to an undeclared path is written as a list item

**Owner:** product · **Impact 6** (R1 **F3** A2) · **Cost M** · **Priority P2**

**Problem.** For a list field such as `tags`, the author wrote one reference that *is* the whole list: `tags: "${{ steps.x.output.case.tags }}"`. The form cannot take it: the *Data* side only lets the user pick paths the catalog declares (`steps.<name>.output.<declared field>`), and the list's Data box has **no expanded text editor** (number, yes/no and dropdown fields do). The only way left is to type the reference into the tag box on the *Entries* side, which stores it as a **list containing a list**: `tags: ["${{ steps.x.output.case.tags }}"]`. That is a different meaning at run time, written silently.

| | |
|---|---|
| Step type / field | `cases.createCase`, `with.tags` (list of strings) |
| Library example | **Windows ClickFix Investigation**, `windows-clickfix-investigation-1`, `create_clickfix_case` (L2913), L2923 `tags: "${{ steps.build_case_delivery_payload.output.case.tags }}"`; `build_case_delivery_payload` is a `data.set`, whose output fields are free-form, so `case.tags` is not declared |
| Library reach | 1 step. Two other `createCase` steps use a whole reference too (`${{ variables.case_tags }}`), but those rebuilt without a `with.tags` difference |
| Seen in the run | `different: with.tags`, expected `"${{ … }}"`, built `["${{ … }}"]` |

**Root cause.** `step_field_row.tsx` (`renderDataBox({ onChange: handleWholeListChange, keepTypeFor: 'containers' })`, around L510): the list's Data box has no expand/type-in route. The script's `writeTypedReference` falls back to typing it as a tag.

**Fix and cost.** Give the list's Data box the same expanded editor the other Data boxes have, so any reference can be typed there (**M**: the control, `handleWholeListChange`, Jest tests, the script's use of it). Without it, a user who tries the same thing gets the wrong YAML without a warning.

**Done when.** ClickFix's `create_clickfix_case` is exact (and KI-05 for the whole workflow).

---

## KI-02: A step-level `foreach` has no control

**Owner:** product · **Impact 4** (R1 F1 A2) · **Cost S–M** · **Priority P3** (decision needed first)

**Problem.** Any connector step accepts a legacy shorthand `foreach:` on the step itself ("run this step once per item"). The panel shows the step's inputs but has **no control for that key**, not even under *Add optional* or *Advanced*. The form preserves it if it is already there; it cannot be authored.

| | |
|---|---|
| Step type / field | any non-flow step, root key `foreach` (valid per `StepWithForEachSchema`, merged into `BaseConnectorStepSchema`, `src/platform/packages/shared/kbn-workflows/spec/schema.ts` around L289) |
| Library example | **Index commits**, `index-commits-1`, step `index_commit` (`elasticsearch.request`, L190) inside the `loop` step: L192 `foreach: '{{steps.fetch_commits.output.data}}'`, with `with.method: PUT`, `path`, `body` |
| Library reach | 1 workflow, 1 step |
| Seen in the run | `missing: foreach`; script note "no form control for foreach (a step-level foreach)". Method, path and body **are** written correctly |

**Root cause.** No field is generated for it. From reading the field builder (`step_form_schema.ts`), fields come from the step's own `configSchema`/`paramsSchema`, which do not include this base-schema key; not traced further.

**Fix and cost.** Decide first: is the shorthand something to author, or should the form steer people to a *Loop* step? If authored: an optional *Repeat for each item* field under *Advanced*, reusing the loop step's list control (Entries | From data), plus a Jest test and a script case. **S–M**. If not: keep it as a documented, by-design gap and drop the workflow from the coverage target.

**Done when.** Index commits rebuilds exact (or the decision is recorded here).

---

## KI-12: SentinelOne steps are not in the actions menu

**Owner:** product / connector owner (decision first) · **Impact 6** (R2 F1 **A3**) · **Cost L** (not scoped) · **Priority P3**

**Problem.** Steps of type `sentinelone2.*` cannot be added: the actions menu does not offer them, so the form has no way to author them at all. Three library workflows use 18 of them; the rebuilt workflows lack those steps and everything that hangs under them. This is the largest block of absent steps in run20: 18 of the 23 absent steps (the other 5 are KI-01's) and 18 of the 81 not reproduced.

| | |
|---|---|
| Step type / field | `sentinelone2.getAgents`, `getThreats`, `getThreatDetails`, `getThreatNotes`, `getHashReputation`, `mitigateThreat`, `rollbackThreat`, `addThreatNote`, `isolateHost`… |
| Library examples | **SentinelOne Endpoint Threat Triage** (`sentinelone-endpoint-threat-triage`, 5 steps from L80), **SentinelOne Mitigate or Roll Back Threat with Approval** (`sentinelone-mitigate-or-roll-back-threat-with-approval`, 5 steps), **SentinelOne isolate malicious endpoint with approval** (`sentinelone-isolate-malicious-endpoint-with-approval`, 8 steps from L61) |
| Library reach | 3 workflows, 18 steps |
| Seen in the run | `step type sentinelone2.<x> is not in the actions menu`; `missing step` for each |

**Verified.** On 2026-12-01 on the dev instance, typing `aws.request` into the menu shows that step, typing `sentinelone2.getAgents` shows nothing.

**Root cause.** Not established. From reading the connector spec (`kbn-connector-specs/src/specs/sentinelone`), the connector id is `.sentinelone2` and its `supportedFeatureIds` is `['agentBuilder']`, an enterprise, technology-preview connector; that it lacks workflow support is **an inference**, not confirmed with the menu's own source.

**Fix and cost.** First decide with the connector owner whether the steps are meant to be available. If so, enabling them is the connector's change plus a check that the generated forms work (**L**, other team; not estimated here). If not, drop these three workflows from the coverage target.

**Done when.** Decision recorded; if enabled, the three workflows rebuild exact.

---

## KI-08: Schedules the form leaves to the YAML tab

**Owner:** by design for `dtstart`; engine/spec for the rest · **Impact 4** (R1 F1 A2) · **Cost M–L** · **Priority P4**

**Problem.** The Date & time form edits an rrule only when it can write it back unchanged. A schedule with a **`dtstart`** (or several hours, an unknown time zone, no hour) shows "This schedule is edited in YAML" with no controls, rather than dropping what it cannot hold. Separately, the design prototype has **Hourly** and **Last day of the month** options that today's spec and engine do not support.

| | |
|---|---|
| Step type / field | scheduled trigger, `with.rrule.dtstart` |
| Library example | **Summarize Hackernews**, `summarize-hackernews-1`, trigger L24–35: `freq: DAILY`, `interval: 1`, `tzid: Etc/GMT+2`, `dtstart: 2025-01-01T09:00:00.000Z` (L35, no `byhour`) |
| Library reach | 1 workflow with a `dtstart`. The other rrule workflows of run19 stay exact in run20 (the form edits them) |
| Seen in the run | `different: with` (built `every: 5m`), script "schedule … is edited in YAML" |

**Root cause / constraints.**
- `dtstart`: no control by design (`public/features/workflow_visual_editor/lib/scheduled_trigger_model.ts`, `parseRrule`).
- Hourly: not in the workflows trigger schema (`kbn-workflows/spec/schema/triggers/scheduled_trigger_schema.ts`, `freq` is `DAILY | WEEKLY | MONTHLY`) nor in `workflows_management/server/lib/schedule_utils.ts`, although Task Manager supports `HOURLY`.
- Last day: Task Manager's `bymonthday` is 1–31 only.
- Interval minimum: the spec's is 1 minute; the prototype shows 30 seconds.

**Fix and cost.** A start-date control (and a rule for the time of day it implies) is **M**. Hourly needs schema, `schedule_utils`, validation and an engine check (**M–L**). Last day needs a Task Manager change (**L**, other team).

**Done when.** Decision recorded; for `dtstart`, Summarize Hackernews rebuilds exact.

---

## KI-01: Error handling on an `if` step

**Owner:** product, **gated on the engine** · **Impact 5** (R1 F1 A3) · **Cost L** · **Priority P4**

**Problem.** The step panel offers no *Error handling* section, and the canvas no fallback port, for an `if` step. A library workflow puts `on-failure` (with `continue: true` and a list of fallback steps) on three `if` steps, so those settings and **5 fallback steps** (8 steps differ in total) cannot be built through the form. Nothing is lost when such a workflow is opened and another field is edited: the form only writes the keys it owns.

| | |
|---|---|
| Step type / field | `if` (a step), `on-failure` (`continue`, `fallback[]`) |
| Library example | **Investigate sign-in with an agent**, `investigate-sign-in-with-an-agent` |
| Where | `publish_investigation_alert_backlink` (`if`, L743; `on-failure` at L995, fallback `alert_backlink_unavailable` and `alert_backlink_unavailable_notice`); `create_reserved_alert_note` (`if`, L866; `on-failure` at L891, fallback `alert_backlink_create_uncertain`); `start_recommended_response_review` (`if`, L1459; `on-failure` at L1536, fallback `record_response_dispatch_uncertain` and `response_dispatch_needs_review`) |
| Library reach | 1 workflow, 3 `if` steps. `foreach` steps with `on-failure` are not a gap: loops get the settings section |
| Seen in the run | 104 of 112 steps; `missing: on-failure` ×3, `step absent` ×5, script issue "no error port on …" ×5 |

**Root cause.** By design, pending the engine: `stepSupportsErrorHandling` in `src/platform/packages/shared/kbn-workflows-ui/src/components/workflow_graph/step_supports_error_handling.ts` returns false for `if`, `foreach`, `parallel`, `while`, `atomic`, with a TODO "once the engine permits it".

**Fix and cost.** (1) Engine decision that `on-failure` on `if` is supported and what it means. (2) Allow it in `stepSupportsErrorHandling`/`stepSupportsErrorHandlingSettings`, add the fallback port to the `if` node and the Error handling section to its panel. (3) Update the Scout and rebuild fixtures. **L** because step 1 is not ours; the UI part alone is **M**.

**Workaround.** Edit the YAML tab. The form leaves the block untouched.

**Done when.** Sign-in rebuilds with all 112 steps exact; a Scout spec adds an `if` with a fallback through the form.

---

# Gaps in the script (HG)

These are the harness's, not the product's. Each was checked against the product on a dev instance on 2026-12-01 unless it says otherwise. Fixing them changes the coverage numbers, not what users can do.

## HG-1: The object form of `max-iterations` is never set

**Workflows:** 19 (26 steps; 26 of the 81 not-reproduced steps) · **Cost S**

`while` and `foreach` steps take `max-iterations` either as a bare number or as an object `{ limit, on-limit }` (`on-limit: continue | fail`). The loop's settings panel offers both (`LOOP_ROOT_PROPS_SCHEMA`: a Number, or a Limit plus a behavior). The script sets only the bare number: the 10 library workflows with a bare `max-iterations` (for example `censys-rescan-1`, `gti-url-scan-public-1`) have no `max-iterations` difference, and **all 19 workflows that use the object form are partial** with `missing: max-iterations`.

| | |
|---|---|
| Examples | **Terminate GenAI Process Activity**, `terminate-genai-process-activity`, `poll_kill` (`while`, L162), `max-iterations` L165: `{ limit: 36, on-limit: continue }`. **Prometheus Auto SLO Policies**, `prometheus-auto-slo-policies`, `create_per_service_slos` (`foreach`, L83), L86: `{ limit: 50, on-limit: continue }`. **Disk Capacity Forecast Alert**, `disk-capacity-forecast-alert`, `wait_for_forecast`, `{ limit: 60, on-limit: fail }`. The same pattern in the other 16 |
| Verified | A probe on 2026-12-01 with a draft holding a `while` (`{ limit: 36, on-limit: continue }`) and a `foreach` (`{ limit: 50, on-limit: continue }`) showed that the panel has the control; the field-by-field layout of the object variant was not re-recorded here |

**Fix.** Drive the object variant in `setPath` (choose *Limit*, fill the number, choose the behavior). 15 of the 19 complete with this alone (8 with nothing else wrong, 7 AWS workflows whose only other difference is a form default, see the last section); the other 4 also need KI-04, KI-09 or KI-10.

## HG-2: A `$ref` manual input is typed as a string

**Workflows:** 1 · **Cost S**

**Alert Notification Group to Slack**, `alert-notification-group-to-slack`, manual input `payload` (L15): `$ref: '#/kibana/definitions/alertingV2NotificationGroup'` (L16). The script rebuilds it as `{ type: string }`. The trigger panel does have a way to write it: for an input with `$ref` it shows the raw JSON-schema editor (`workflowTriggerConfigPanelInputsSchema`, verified on 2026-12-01 with a draft carrying the same `$ref`). The script does not use it.

**Fix.** For an input with `$ref`, type the schema into that editor.

## HG-3: A key with no control breaks the fields after it

**Workflows:** 2 · **Cost S**

For a root key that has no control, the script writes the value through the *Add optional* menu, opens and closes it with `Escape`, and that can close the step panel; the keys after it then fail with "no Advanced section" or "no form control for with.url". In **The Hacker News Threat Hunt**, `the-hacker-news-threat-hunt`, and **Elastic Security Labs Threat Hunt**, `elastic-security-labs-threat-hunt-1`, the `http` step `fetch_feed` has `max-step-size` (no control, KI-11) as its first key, so `with.url`, `with.method`, `timeout` and `on-failure` were all reported missing. A copy of the script that skips the control-less key built url, method, timeout and the retry correctly; what remained were the real product gaps, `max-step-size` (KI-11), the retry's default `delay` and the retry condition (KI-10). The script already skips a control-less step-level `foreach` for the same reason (see KI-02); the same guard is needed for any key with no control.

**Fix.** Skip (and record) every root key that has no control before the `Add optional` fallback.

---

## Not gaps, but worth knowing

- **Fields the form adds (192 steps in run20):** `push-case: false` on case steps, `include_comments`, `failOnError`, `page`/`perPage` and similar. They are schema defaults written when the step is built through the form; the run counts them as "exact + form defaults". Not a coverage gap. Two more of this kind show up in the partial workflows but do not make them partial: `aws.request`'s `method: GET` and `path: /` (46 steps in 9 workflows; `restore-aws-cloudtrail-logging` and `quarantine-aws-ec2-network-interface` are "exact + form defaults" with them), and `workflow.output`'s `status: completed` (`kbn-workflows/spec/schema.ts` L1465). The 7 AWS partial workflows are partial only because of HG-1; the run's "main reasons" column lists these extras first, which is misleading.
- **The "ghost" card after clicking `+`:** when the first step is added from the join of several triggers (or from a single trigger's `+`), the dashed placeholder is drawn at the viewport centre over the triggers, not under the `+`. Cosmetic; unchanged.
- **Closed since run19:** the Interval and Date & time schedule form (Digest workflow, PCI DSS Daily Compliance Assessment and PCI Violation Case Creator are exact in run20), the trigger join for two or more triggers, and the actions-menu icon flash. Closed earlier: `security.setAlertStatus` "No configuration needed"; `data.stringifyJson` hiding `pretty`; event-trigger `connector-id`/`on.condition` and manual-input required + default.

## How this was measured, and its limits

- **Run20:** `rebuild_all.mjs` (one `rebuild_in_graph.mjs` browser per workflow) against the dev instance at base path `/lzv`, Kibana commit `2236f9d34c02`, results in Elasticsearch run id `run20` and `~/.claude/form_testing_run/run20_report.md` (190 of 190 rebuilt, none failed). The partial workflows and their diffs are in `run20_partials.json`. The scripts live in `~/Downloads/form_testing_export_2026-11-23/scripts/form_gate/` (not in the repo).
- **Library reach counts** come from parsing each workflow's YAML with `js-yaml` (190 workflows, excluding the `zz-rebuild-*` copies): `on-failure` on `if`, step-level `foreach`, `max-iterations` in object form, `max-step-size`, retry `condition` and missing `delay`, `event.caseIds`, multi-line input descriptions, one-item `tags`/`alert_ids` lists, quoted scalars in `data.set`, `$ref` inputs, `sentinelone2.*` and `aws.*` steps, `dtstart`.
- **Live checks on 2026-12-01** (dev instance at `/dpb`): the loop panel's `max-iterations` control; the http step with and without the control-less key; typing quotes into a `data.set` cell; the `$ref` input's raw editor; whether the menu offers `aws.request` and `sentinelone2.getAgents`. Each was a single probe, not a test suite.
- **Limits.** Scores and costs are estimates. **Not verified:** whether the `data.set` value cell is single-line (KI-04, second instance); whether an existing quoted `"0"` survives an unrelated edit (KI-09); why the connector is missing from the actions menu (KI-12); which expression syntax a retry `condition` accepts (KI-10); the engine's default `max-step-size` (KI-11); how `alert_ids` is turned into a string (KI-05); why three other workflows with multi-line descriptions rebuilt cleanly (KI-04). The "After script" counts assume each fix removes only its own diff.
