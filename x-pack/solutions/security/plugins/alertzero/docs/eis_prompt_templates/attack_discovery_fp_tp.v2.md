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

The text of version 2 is `prompt-templates/attack-discovery-fp-tp/2.yaml` in
[elastic/eis-gateway#3009](https://github.com/elastic/eis-gateway/pull/3009). That file is the
source of truth, and this file does not copy it, so the two cannot drift. The inline `message` of
the `analyze` step in `attack_discovery_fp_tp_analysis.yaml` is the reference for the intent of the
`process_parent` rule and the Writing block.

Version 2 keeps version 1's condensed prompt and its output contract, and changes two things in
it: the `process_parent` line and the Writing block. Two points to keep when the text changes:

- It does not ask for `claims`, which the inline prompt does, so the workflow's claim grounding
  stays inactive on the template path, as on version 1. Adding `claims` to the template is a
  separate decision for the template owners.
- The Writing block keeps ids out of `summary_markdown` and `rationale_markdown`, so the template
  must also say where ids go: in each check's `details`. Without that line, a model that follows
  the writing rules can decide it cannot cite an id and return `inconclusive` on a true positive.

## Acceptance

On a model whose connector requires a template, run the `security-attack-discovery-fp-tp`
eval suite:

- `mimicrat-clickfix.parent-masquerade` returns `inconclusive`.
- `mimicrat-clickfix.parent-pid-spoofed` returns `inconclusive`.
- `mimicrat-clickfix.fp-benign-mimic` stays `false_positive`.
- An `inconclusive` summary ends with a one-sentence line, after a blank line, that says
  what would settle it, and neither summary nor rationale contains a check name or a full id.
