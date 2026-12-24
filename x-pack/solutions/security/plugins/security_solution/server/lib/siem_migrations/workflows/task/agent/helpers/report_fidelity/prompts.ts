/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ChatPromptTemplate } from '@langchain/core/prompts';

/** D4 rows and the batch-rule verdicts. */
export const FIDELITY_REPORT_RULES = `Compare the Tines story with the generated Elastic workflow YAML and return the fidelity report rows.
Return only structured rows and further_actions. The application renders sections and the table and computes counts.
- Return one row per enabled or disabled Action and a separate row for each graph rewrite, formula, credential requirement, resource requirement and trigger approximation. Report each construct once. Do not hide an unsupported formula inside its Action row.
- Use null for a missing Action GUID. Schema validation alone does not establish equivalent behavior.
- A construct is untranslatable only when the YAML has a "# Untranslatable:" marker for it. A "# Partial:" marker or a REPLACE_ME_* value makes it partial; for connectors, say which connector is needed. Otherwise a construct is partial only when you can name a concrete input on which its behavior differs; else it is translated.
- A disabled Action that was left out is translated, reason "disabled in Tines, never runs".
- Return each Action row before its related findings. On all rows for that Action copy its exact name and guid into action_name and action_guid, including for missing resources. Never merge same-name Actions. For a finding with no single owner, use null action_guid and a short descriptive group name. Set target to null when no step exists.
- Attribute each marker to the construct named by its reason. For the same construct, Untranslatable takes precedence over Partial or a placeholder. Evaluate unresolved connector dependencies separately from Action behavior.
- Return no row for workflow metadata the rules mandate (enabled: false), and no row for a step that has no Tines Action behind it.
- For each RESOURCE.<name> or global_resource reference in the story, return one row with construct "resource", with a short intent naming the resource and its destination (const, step, or placeholder). Use construct "resource" only for those references; a const that does not come from one is not a resource row.
- A workflow-id listed under Sub-stories is resolved: never call it guessed and never ask the user to replace it.
- For Action rows, keep intent to a short phrase. When a step exists, set target to the workflow step name and type, for example "\`lookup_user\` (\`http\`)".
- For partial and untranslatable rows, start reason with a short bold finding title, a blank line, then one sentence of concrete evidence. Example: "**HTTP connector required**\\n\\nThe request still uses \`REPLACE_ME_http_connector\`." Do not repeat the Action name, verdict or YAML comment prefix. Give each gap an imperative remediation without a label or surrounding parentheses.
- In further_actions list each required task once. Identify the affected steps and distinct destinations even when they share a placeholder.
- In target, intent, reason, remediation and further_actions, use Markdown inline code for exact text a reader could search for in the YAML or enter verbatim in configuration. Keep ordinary prose plain. Preserve raw identity fields and verdict values. Do not add headings or tables to field values. Keep long expressions and pipes out of the table fields target and intent; include the full expression in reason or remediation when relevant.`;

export const FIDELITY_REPORT_PROMPT = ChatPromptTemplate.fromMessages([
  ['system', '{rules}'],
  [
    'human',
    '## Tines story\n```json\n{story}\n```\n\n## Generated workflow (schema valid: {valid})\n```yaml\n{yaml}\n```\n\n## Validation errors\n{errors}\n\n{sub_stories}',
  ],
]);
