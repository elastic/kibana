/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/*
 * Curated from elastic/agent-skills-sandbox skills/kibana/tines-to-workflows/references @ 76ea8fa
 * for batch translation by the generate-workflow graph: Tines knowledge kept verbatim, instructions
 * the generator already covers or that need a user removed. Kibana owns this copy: edit it here.
 */

export const TINES_FIDELITY_REPORT_SCHEMA = `# Fidelity Report Schema

Return a fidelity report with every translated workflow. Counts provide a summary; construct-level details are the
authority.

## Contents

- Verdicts
- Report Shape
- Required Construct Fields
- Mapping Table
- Counting Rules

## Verdicts

| Verdict         | Meaning                                                                                          |
| --------------- | ------------------------------------------------------------------------------------------------ |
| \`translated\`     | Behavior is represented by a target primitive with verified equivalent semantics                 |
| \`partial\`      | The workflow preserves useful intent but has a documented behavioral difference or unresolved id |
| \`untranslatable\` | No approved target representation exists                                                         |

Do not report a score without counts and details.

## Report Shape

\`\`\`json
{
  "constructs": [
    {
      "action_guid": "action-guid",
      "action_name": "Send alert",
      "action_slug": "send_alert",
      "construct": "Agents::EmailAgent",
      "verdict": "partial",
      "target": "email connector action",
      "reason": "The connector instance is deployment-specific."
    }
  ]
}
\`\`\`

## Required Construct Fields

| Field            | Requirement                                                                           |
| ---------------- | ------------------------------------------------------------------------------------- |
| \`action_guid\`    | Tines GUID or \`null\` when absent                                                      |
| \`action_name\`    | Original display name                                                                 |
| \`construct\`      | Action type, transform mode, formula, graph pattern, trigger, credential, or resource |
| \`verdict\`        | \`translated\`, \`partial\`, or \`untranslatable\`                                           |
| \`target\`         | Selected Kibana primitive or \`null\`                                                   |
| \`reason\`         | Specific evidence for the verdict                                                     |
| \`remediation\`    | Next action needed, or \`null\`                                                         |

Create separate rows for:

- Each enabled Action.
- Each disabled Action that is intentionally skipped.
- Each graph rewrite such as a fan-in join, explode scope, or polling cycle.
- Each formula.
- Each credential and resource requirement.
- Each trigger approximation.

One row may reference another, but do not hide an untranslatable formula inside an otherwise translated Action.

## Mapping Table

Also present a concise user-facing table:

| Tines Action    | Kibana step                    | Intent             | Fidelity and deviations                              |
| --------------- | ------------------------------ | ------------------ | ---------------------------------------------------- |
| Lookup user     | \`lookup_user\` (\`http\`)         | Fetch user record  | Partial: connector id unresolved                    |
| Prepare message | \`prepare_message\` (\`data.set\`) | Build notification | Translated                                            |
| Send email      | \`send_email\` (email connector) | Notify operator    | Partial: connector action discovered, id unresolved |

The mapping table is a view of the detailed report, not a substitute.

## Counting Rules

- Count each detail row exactly once.
- A partial Action with two untranslatable formulas has one partial Action row and two untranslatable formula rows.
- A placeholder connector id makes the dependency row partial; the Action can be translated only if connector behavior
  is otherwise proven.
- Validation success does not upgrade semantic fidelity. Schema-valid YAML can still be partial.`;
