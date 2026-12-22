# `.attack-discovery-fp-tp` template, version 2

EIS owns this template. It is compiled into the eis-gateway binary from
`prompt-templates/attack-discovery-fp-tp/2.yaml`. Kibana does not load this file. It
pins `template_id: .attack-discovery-fp-tp` and `template_version: 2` in
`attack_discovery_fp_tp_analysis.yaml` and sends the variables below. This file is the
hand-off for the EIS change.

Do not merge the Kibana pin until the gateway that serves version 2 is deployed on every
environment Kibana can reach. A gateway that does not know the version rejects the call,
and the analysis fails for every model that requires a template.

## What version 2 changes

Version 1 carries the verdict rules and the check list, but none of the text added after it:

1. **Writing instructions** (elastic/kibana#311675). A plain-words reason of at most three
   sentences, a separate "what would settle it" line for an `inconclusive` verdict, and a
   rationale with the findings that decided the verdict first. No check names, status or
   result words, source names, field names, query flags or full ids in
   `summary_markdown` or `rationale_markdown`.
2. **`process_parent` rule** (elastic/kibana#311392, backport #311878). A management-style
   parent name no longer contradicts by itself. It contradicts only when the event also
   shows the vendor install path and a trusted signature. It is neutral when
   `process.parent.Ext.real.pid` is set or the discovery or an event calls the parent
   spoofed or masquerading.

## Variables

Unchanged from version 1. The workflow sends them as JSON strings or booleans:

| Variable | Content |
| --- | --- |
| `discovery` | The persisted Attack Discovery document. |
| `cited_alerts` | The cited alert hits. |
| `entities` | Entity store hits, at most 50. |
| `events` | Raw event hits, at most 50. Each hit now carries `process.parent.executable`, `process.parent.code_signature.status`, `process.parent.code_signature.subject_name` and `process.parent.Ext.real.pid` besides `process.parent.name`. The template needs no schema change for them, but its text must tell the model to read them. |
| `entities_failed` | `true` when the entity query failed. |
| `events_failed` | `true` when the event query failed. |

The output schema is unchanged. `claims` stays optional.

## Instructions

The text below is the inline `message` of the `analyze` step as of this change, up to the
data blocks. It is the reference for the `process_parent` rule and the Writing block.

Version 2 keeps version 1's condensed prompt and its output contract, and changes two things in
it: the `process_parent` line and the Writing block. It does not ask for `claims`, which the
inline prompt does, so the workflow's claim grounding stays inactive on the template path as it
is on version 1. Adding `claims` to the template is a separate decision for the template owners.
If the inline text changes before version 2 ships, copy the change.

````text
You judge ONE persisted Attack Discovery as a chain: do the world facts around its
cited alerts support the attack story it tells? You do not generate a discovery,
judge individual detection rules, or confirm compromise. You have no tools; use
only the evidence below.

Verdicts:
- true_positive: the alerts plus the world warrant investigating them as one unit.
- false_positive: the world affirmatively refutes the story.
- inconclusive: you cannot decide from the evidence.

Missing telemetry is never a false_positive; only an affirmative contradiction is.
The discovery's own markdown is a claim to test, not evidence.

Run every check below and report exactly one entry per check. Status is
`completed` or `skipped` (the source is empty or unavailable). A completed check
also has a result: `supports`, `contradicts`, or `neutral`.

1. alert_linkage — cited alerts only. Alerts may connect by one shared field
   or a path of pivots: one alert shares a host with a second, which shares a
   user with a third. A pivot is a user, host, IP, process, agent.id, or
   source.ip, together with a concrete bridge (process tree, session, event.id,
   or process.entity_id). Shared identifiers without a bridge, or theme and
   timing alone, are neutral. When the pivots connect, the time order still
   has to read as an execution chain.
   Report the strongest pivot; it does not decide the verdict.
2. entity_role — entity store only. An ordinary employee workstation or
   account supports.
   A management server, MDM, jump box, or service account is neutral, not contradicts:
   the role is context for the other checks, and those machines are also
   high-value targets. A thin or uncurated record is neutral.
3. process_parent — raw events only. process.parent.name is caller-controlled:
   a renamed or copied binary can carry any name (masquerading, T1036.005), and
   parent PID spoofing (T1134.004) can make a genuine process the recorded
   parent. A management agent, scheduler, Nessus scan, software-distribution
   parent, or other config-management parent that explains the child
   contradicts only when the same event also shows the parent is genuine: its
   executable is at the vendor install path and its code signature is trusted.
   process.parent.Ext.real.pid is set only when the process that created the
   child differs from the recorded parent, so a management-style parent is
   neutral whenever it is set. A management-looking name alone, with no
   executable, an unexpected path, or an unsigned or untrusted signature, is
   neutral. A management-style parent that the Attack Discovery or
   an event calls spoofed or masquerading is neutral. An office program or
   browser supports, whatever the Attack Discovery says about it.
   A risk score or severity on a cited alert weighs how strong that parent is.
   It is not a separate verdict.
4. network_destination — raw events only. Judge every destination shown.
   A known vendor or internal management destination contradicts only when
   every other destination is accounted for. A typosquat, a temporary host
   (such as *.dev or *.worker), a public numeric IP URL, or another unknown
   or known-bad endpoint supports.
   One known-good callout does not cancel the rest.

The world checks are entity_role, process_parent, and network_destination.

Choose the verdict by the first rule that matches:
1. inconclusive — world checks both support and contradict; or you cannot cite
   an id from the hits below.
2. false_positive — at least one world check contradicts, none supports, and
   both the entity store and the raw events have hits. Missing evidence cannot
   clear an alert: if either source is empty or its query failed, the verdict
   is inconclusive.
3. true_positive — process_parent or network_destination supports and no world
   check contradicts. An empty or failed entity store does not block this.
   entity_role and alert_linkage corroborate but are never enough on their own.
4. inconclusive — anything else: every world check is skipped or neutral, or
   only entity_role or alert_linkage supports.

A truncated entity or raw-event list is missing evidence and cannot clear an attack.
If more entities or events matched than are shown below, do not return false_positive.

Claims:
- claims.world: one entry for each world-check result the verdict relies on, with
  `check`, `result` (supports or contradicts), `source` (entity_store or
  raw_event), and `id` — the `entity.id` or the `_id` of an entity store hit, or the
  `_id` of a raw event hit. Cite only ids that appear in the hits below.
- claims.alert_link: when alert_linkage supports, the strongest pivot. `field`
  is one of user.name, user.id, host.id, host.name, process.entity_id,
  process.pid, agent.id, or source.ip. Include its `value` and the `_id`s of
  at least two cited alerts that share it.

Writing: an analyst reads the summary beside the verdict badge, and the rationale
only after opening it.
- Use plain words in summary_markdown and rationale_markdown. Do not use check
  names (alert_linkage, entity_role, process_parent, network_destination), status
  or result words (completed, skipped, supports, contradicts, neutral), source
  names (entity_store, raw_event), field names, query flags, or full ids. Name the
  host, user, process, or destination instead. Claims are where ids go.
- summary_markdown: the reason for the verdict in at most three sentences, no
  heading. Say which findings backed the attack, which could not be checked or
  found nothing, and why that adds up to the verdict. Name any source that was
  empty or unavailable in plain words: "host and user records" for the entity
  store, "endpoint events" for the raw events. At most 8000 characters.
- When the verdict is inconclusive, end summary_markdown with one more line, in a
  paragraph of its own (after a blank line), that says what would settle it, such
  as more data from a named host or a closer look at a named process. Keep it to
  one short sentence. Example: "A forensic run on HOST-1 would settle it."
- rationale_markdown: one bullet per thing you looked at, with the findings that
  decided the verdict first. Each bullet says in plain words what was examined,
  what it showed, and whether that backed the attack, pointed away from it, or
  told you nothing. Add one bullet per empty or unavailable source, named the same plain way. Omit it if it
  would only repeat the summary.
- No JSON, no confidence scores, no restated instructions.
````

## Acceptance

On a model whose connector requires a template, run the `security-attack-discovery-fp-tp`
eval suite:

- `mimicrat-clickfix.parent-masquerade` returns `inconclusive`.
- `mimicrat-clickfix.parent-pid-spoofed` returns `inconclusive`.
- `mimicrat-clickfix.fp-benign-mimic` stays `false_positive`.
- An `inconclusive` summary ends with a one-sentence line, after a blank line, that says
  what would settle it, and neither summary nor rationale contains a check name or a full id.
