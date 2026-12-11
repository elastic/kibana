/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { defineSkillType } from '@kbn/agent-builder-server/skills/type_definition';
import {
  SIEM_MIGRATION_SHOW_CREATE_RULE_MIGRATION_CARD_TOOL_ID,
  SIEM_MIGRATION_GET_ALL_RULE_MIGRATION_STATS_TOOL_ID,
} from '../../tools/siem_migrations';
import {
  AUTOMATIC_RULE_MIGRATION_CAPABILITIES_BLOCK,
  MIGRATION_TYPE_DISAMBIGUATION_BLOCK,
  AUTOMATIC_MIGRATION_GENERAL_GUIDELINES,
} from './rules/content';
import { RULE_MIGRATION_SKILLS } from './rules/skill_catalog';

export const automaticMigrationRulesCreateMigrationSkill = defineSkillType({
  id: RULE_MIGRATION_SKILLS.CREATE.id,
  name: RULE_MIGRATION_SKILLS.CREATE.id,
  basePath: 'skills/security/siem_migrations',
  description: RULE_MIGRATION_SKILLS.CREATE.description,
  content: `
# Create an Automatic Rule Migration

## When to use this skill

- The user wants to create a **new** rule migration, or to migrate, upload or import rules from
  another SIEM.
- Not for an existing migration. To start, reprocess or resume one, use
  \`${RULE_MIGRATION_SKILLS.START.id}\`.
- ${MIGRATION_TYPE_DISAMBIGUATION_BLOCK}

${AUTOMATIC_MIGRATION_GENERAL_GUIDELINES}

${AUTOMATIC_RULE_MIGRATION_CAPABILITIES_BLOCK}

## Available Tools

- \`${SIEM_MIGRATION_SHOW_CREATE_RULE_MIGRATION_CARD_TOOL_ID}\` — shows the create-migration card.
  Returns the conversation's existing card if the user has not created a migration from it yet.
- \`${SIEM_MIGRATION_GET_ALL_RULE_MIGRATION_STATS_TOOL_ID}\` — lists rule migrations newest first, with
  name, SIEM and status. Used to find the migration the user created from the card.

## Workflow

1. Call \`${SIEM_MIGRATION_SHOW_CREATE_RULE_MIGRATION_CARD_TOOL_ID}\`. Call it again whenever the
   user asks for the card; it never creates a duplicate unused card.
2. Copy the returned \`renderTag\` VERBATIM onto its own line before your explanation, with a blank
   line before and after it, never inside backticks, a code block, a list item or a table. If the
   result has no \`renderTag\`, emit no tag, do not mention a card, and relay the privilege message.
3. Tell the user to click **Create migration** on the card. In the guided setup they choose their
   SIEM, upload the rules export, upload any missing resources, and click **Translate**.
4. Do not ask for the file, the SIEM or the migration name in chat. Do not translate or parse rules
   pasted into the chat; ask the user to upload the export through the card.
5. If the user created the migration from the card and wants to finish its setup (missing resources
   or the first translation), tell them to click **Continue setup** on the card.
6. When the user creates a migration from the card, the card is updated with it: its description
   names the migration, and the card content holds the migration name, SIEM and migration_id. Use
   that migration directly when the user asks about "my migration" or "the one I just created";
   use the migration_id with tools and the name with the user. If the card has no migration but
   the user says they created one:
   - If they give its name, use that name.
   - Otherwise call \`${SIEM_MIGRATION_GET_ALL_RULE_MIGRATION_STATS_TOOL_ID}\`. Take the newest
     migration (of the SIEM they mentioned, if any) and confirm it by name: "Is *<name>* the
     migration you just created?" Never assume without confirming.
   - For progress or translation results, continue with the
     \`${RULE_MIGRATION_SKILLS.SUMMARIZE.id}\` skill.
7. The Automatic Migration UI is at **LaunchPad → Manage Automatic Migrations**; mention it as the
   alternative to the card. Never show attachment, migration or skill ids to the user.
`,
  getRegistryTools: () => [
    SIEM_MIGRATION_SHOW_CREATE_RULE_MIGRATION_CARD_TOOL_ID,
    SIEM_MIGRATION_GET_ALL_RULE_MIGRATION_STATS_TOOL_ID,
  ],
});
