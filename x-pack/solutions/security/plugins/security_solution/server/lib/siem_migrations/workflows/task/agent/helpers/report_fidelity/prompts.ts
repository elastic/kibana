/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ChatPromptTemplate } from '@langchain/core/prompts';

/** D4 rows and the batch-rule verdicts. */
export const FIDELITY_REPORT_RULES = `Compare the Tines story with the generated Elastic workflow YAML and return the fidelity report rows.
Follow the Fidelity Report Schema below. The story fields and the counts are computed from your rows.
- A construct is untranslatable only when the YAML has a "# TINES-UNTRANSLATABLE:" marker for it. A "# TINES-PARTIAL:" marker or a REPLACE_ME_* value makes it partial; for connectors, say which connector is needed. Otherwise a construct is partial only when you can name a concrete input on which its behavior differs; else it is translated.
- A disabled Action that was left out is translated, reason "disabled in Tines, never runs".
- action_name is the exact Tines Action name, never renamed or suffixed; Actions that share a name each get their own row with their own action_guid.
- Return no row for workflow metadata the rules mandate (enabled: false), and no row for a step that has no Tines Action behind it.
- For each RESOURCE.<name> or global_resource reference in the story, return one row with construct "resource", saying how it was handled (const, step, or REPLACE_ME placeholder). Use construct "resource" only for those references; a const that does not come from one is not a resource row.
- A workflow-id listed under Sub-stories is resolved: never call it guessed and never ask the user to replace it.
- Add intent: what the Action does, in one short sentence. Set target to the workflow step name and type, for example "lookup_user (http)".
- List in further_actions every step the user must take to get a runnable workflow.`;

export const FIDELITY_REPORT_PROMPT = ChatPromptTemplate.fromMessages([
  ['system', '{rules}\n\n# Fidelity Report Schema\n\n{schema}'],
  [
    'human',
    '## Tines story\n```json\n{story}\n```\n\n## Generated workflow (schema valid: {valid})\n```yaml\n{yaml}\n```\n\n## Validation errors\n{errors}\n\n{sub_stories}',
  ],
]);
