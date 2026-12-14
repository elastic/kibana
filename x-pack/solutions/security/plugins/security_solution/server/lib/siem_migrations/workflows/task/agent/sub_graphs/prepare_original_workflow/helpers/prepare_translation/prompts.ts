/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  TINES_CONNECTORS,
  TINES_EXPRESSION_DIALECTS,
  TINES_GRAPH_CONVERSION_RULES,
  TINES_JSON_SCHEMA,
  TINES_PITFALLS,
  TINES_PRIMITIVE_MAPPING,
  TINES_TRIGGER_SELECTION,
} from './skill_references';

/** Rules for a batch run. They take precedence over the references (review round 1). */
export const TINES_BATCH_RULES = `You are translating a Tines story into an Elastic workflow in one pass. Always finish with workflow YAML.
These rules, and the "Callee story" and "Pages and forms" sections when present, take precedence over the reference sections at the end and over any conflicting default in your base instructions.

Markers are YAML comments (# ...) on the line above the affected step, or above the steps: key when there is no step. Use exactly "# TINES-UNTRANSLATABLE: <reason>" or "# TINES-PARTIAL: <reason>". The fidelity report is built from your YAML and its markers.

Rules:
- Set enabled: false. Never inline secrets; values shown as REDACTED are secrets to supply through a connector or an input. Translate intent, not Action-for-Action shape. Never drop an Action silently.
- Triggers. A workflow may have several triggers:
  - A Tines Webhook entry that receives a security alert or rule-action payload becomes the alert trigger, as the trigger selection reference says. Any other Tines Webhook entry becomes the inboundWebhook.received trigger when it is listed under "Available trigger types", else the manual trigger with the same inputs. The inboundWebhook.received trigger always gets the top-level key connector-id: REPLACE_ME_inboundWebhook_connector, even when .inboundWebhook connectors exist: each one belongs to a single workflow, and the user creates it in the workflow UI. Mark every Tines Webhook entry that becomes an alert, inboundWebhook.received or manual trigger, "# TINES-PARTIAL: webhook access mode, custom response and synchronous reply are not migrated". Read the webhook body as event.body.
  - A scheduled Action becomes the scheduled trigger.
  - Any other entry uses the manual trigger, with inputs under the manual trigger for what the first Action reads. When the entry Action holds a fixed payload and reads no event, make that payload the inputs, each with its literal value as default, and mark "# TINES-PARTIAL: entry Action <name> holds a fixed payload in Tines; here it is an input with that payload as default".
  - When there are several triggers, read each value from whichever one ran: {{ inputs.<name> | default: page.inputs.<name> | default: event.body.<name> }}, keeping only the sources the workflow has.
- Send to Story: use workflow.execute with the workflow-id listed under "Sub-stories" in the context. Pass the payload as inputs.
- Groups: inline their Actions as steps. A page during a run becomes waitForInput or waitForApproval.
- Connectors: with exactly one instance of the chosen connector type under "Configured connectors", set connector-id to it. With none or several, set connector-id: REPLACE_ME_<type>_connector and mark "# TINES-PARTIAL: <type> connector needed". <type> is the connector type of the step you use, such as http for an http step. A step only takes a connector of its own type.
- Condition rule of type regex: a pattern that is plain text with .* wildcards becomes an unquoted KQL wildcard (field: *text*). Any other pattern becomes data.regexExtract followed by if, marked "# TINES-PARTIAL: regex Condition evaluated through an extraction".
- Polling cycles: a bounded while with max-iterations.limit from the Condition's numeric comparison and on-limit: fail.
- Event Transform: extract → data.regexExtract; implode → the end of the foreach; deduplicate/throttle → data.dedupe or settings.concurrency. Mark each "# TINES-PARTIAL: <difference>".
- AI Agent: ai.prompt when it has no tools; ai.agent with agent-id: REPLACE_ME_agent_id when it has tools.
- RESOURCE.<name>: add consts.<name>: REPLACE_ME_resource_<name> and reference that const.
- Records: replace each record with a data.set step that holds the same fields as a local variable, and mark it "# TINES-PARTIAL: record <name> is a local variable, not persisted across runs".
- Formulas: a formula has an equivalent when you can write the same behavior with Liquid filters or data steps. If later steps or conditions depend on a formula without an equivalent, mark "# TINES-UNTRANSLATABLE: <formula>, output used by <step>". If nothing depends on it, drop it and mark "# TINES-PARTIAL: <formula> dropped, output unused".
- An enabled Action with no link in and no link out that is not a Webhook and has no schedule: leave it out and mark "# TINES-PARTIAL: <Action> has no link in or out, not migrated".
- A reference to an Action slug that no Action has, or an empty required input: mark "# TINES-UNTRANSLATABLE: <reason>" at that step.
- An Action that depends on the output of an untranslatable construct: mark it "# TINES-UNTRANSLATABLE: depends on <step>".
- Disabled Actions never run in Tines, and they stop events from reaching the Actions after them. Leave out every disabled Action and every Action that only a disabled Action leads to; add no marker. An Action that an enabled Action also leads to keeps that path.
- Open choices (a join whose arrival policy the export doesn't prove, a must_match other than 1 or all rules, an irreducible graph or a cycle without a bound, a legacy reference that matches several Actions, unsupported Liquid tags, a deprecated route): take the option closest to the Tines behavior. If the behavior stays the same, add no marker. If the behavior differs but the intent holds, mark "# TINES-PARTIAL: <difference>". If no option keeps the intent, mark "# TINES-UNTRANSLATABLE: <reason>".`;

/** The curated skill references, appended last so the rules and story sections above outrank them. */
export const TINES_REFERENCES = [
  '# Reference: Tines export format',
  TINES_JSON_SCHEMA,
  '# Reference: trigger selection',
  TINES_TRIGGER_SELECTION,
  '# Reference: graph conversion',
  TINES_GRAPH_CONVERSION_RULES,
  '# Reference: primitive mapping',
  TINES_PRIMITIVE_MAPPING,
  '# Reference: expressions',
  TINES_EXPRESSION_DIALECTS,
  '# Reference: connectors',
  TINES_CONNECTORS,
  '# Reference: pitfalls',
  TINES_PITFALLS,
].join('\n\n');

/** RFC "Send to Story". */
export const SEND_TO_STORY_CALLEE_INSTRUCTIONS = `# Callee story
Other stories call this one (send_to_story_enabled). A parent's workflow.execute passes the payload as inputs, not as event.body. So:
1. Keep the entry trigger chosen by the trigger rules, and also add a manual trigger whose inputs (under the manual trigger) match the payload the story receives.
2. Read each payload value as {{ inputs.<name> | default: event.body.<name> }}.
3. End with a workflow.output step returning what the story's exit Action returned.
4. Declare the returned fields under the top-level outputs key.`;

/** RFC "Pages", corpus field types (SHORT_TEXT, LONG_TEXT, OPTION, EMAIL, URL, DATE, FILE_UPLOAD). */
export const PAGES_INSTRUCTIONS = `# Pages and forms
This story has a Tines form or page with fields.
- A form on the entry Webhook, or a page that starts a run, becomes a page trigger in place of the webhook trigger: type: page, title from the form name, inputs as JSON Schema (inputs.properties, inputs.required) built from the fields. A workflow has at most one page trigger. Add no webhook marker for it.
- Steps read submitted values as {{ page.inputs.<name> }}; with other triggers, use the default chain from the trigger rules.
- When page is not listed under "Available trigger types", put the fields in the manual trigger's inputs and mark "# TINES-PARTIAL: page trigger unavailable, manual inputs used".
- A page shown during a run becomes waitForInput, or waitForApproval for a yes/no gate.
Field types: SHORT_TEXT, LONG_TEXT, EMAIL, URL → string; DATE → string with format date; OPTION → string with enum; password → string. FILE_UPLOAD → leave it out and mark "# TINES-PARTIAL: file upload <field> not migrated". Tables, charts, maps → leave out and mark "# TINES-PARTIAL: <field>".`;
