/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z } from '@kbn/zod/v4';
import type { Logger } from '@kbn/core/server';
import type { Attachment } from '@kbn/agent-builder-common/attachments';
import type { AttachmentTypeDefinition } from '@kbn/agent-builder-server/attachments';
import { SecurityAgentBuilderAttachments } from '../../../common/constants';
import { SIEM_RULE_MIGRATION_STATS_PATH } from '../../../common/siem_migrations/constants';
import type { GetRuleMigrationStatsResponse } from '../../../common/siem_migrations/model/api/rules/rule_migration.gen';
import type { SecuritySolutionPluginCoreSetupDependencies } from '../../plugin_contract';
import { createSelfClient } from '../../common/self_client/self_client';
import {
  SIEM_MIGRATION_SHOW_CREATE_RULE_MIGRATION_CARD_TOOL_ID,
  SIEM_MIGRATION_GET_ALL_RULE_MIGRATION_STATS_TOOL_ID,
} from '../tools/siem_migrations';
import { RULE_MIGRATION_SKILLS } from '../skills/siem_migration/rules/skill_catalog';

const createdMigrationSchema = z
  .object({
    migration_id: z.string().min(1).max(256),
    migration_name: z.string().min(1).max(500),
    vendor: z.string().max(64).optional(),
  })
  .strict();

/**
 * Empty until the user creates a migration from the card. Then `onOriginUpdated` writes the
 * migration in, which the agent sees as an attachment update.
 */
const createRuleMigrationDataSchema = z.union([createdMigrationSchema, z.object({}).strict()]);

type CreateRuleMigrationData = z.infer<typeof createRuleMigrationDataSchema>;

const isCreated = (
  data: CreateRuleMigrationData
): data is z.infer<typeof createdMigrationSchema> => 'migration_id' in data;

export const HANDOVER_FAILED_MESSAGE =
  'The migration was created, but the assistant could not be told about it. Mention its name in the chat.';

export const createCreateRuleMigrationAttachmentType = ({
  core,
  logger,
}: {
  core: SecuritySolutionPluginCoreSetupDependencies;
  logger: Logger;
}): AttachmentTypeDefinition => {
  const callSelfClient = createSelfClient({ core, logger });

  return {
    id: SecurityAgentBuilderAttachments.createRuleMigration,
    isReadonly: true,
    validate: (input) => {
      const parseResult = createRuleMigrationDataSchema.safeParse(input);
      if (parseResult.success) {
        return { valid: true, data: parseResult.data };
      }
      return { valid: false, error: parseResult.error.message };
    },
    onOriginUpdated: async (attachment, { request, conversationId }) => {
      // `origin` is client-supplied: read the migration as the user to confirm it exists and is
      // visible to them, and to get its name.
      const response = await callSelfClient<GetRuleMigrationStatsResponse>(
        request,
        SIEM_RULE_MIGRATION_STATS_PATH.replace(
          '{migration_id}',
          encodeURIComponent(attachment.origin)
        ),
        { method: 'GET' }
      );
      if (!response.ok || !response.body) {
        throw new Error(HANDOVER_FAILED_MESSAGE);
      }
      const { id, name, vendor } = response.body;

      const [, startPlugins] = await core.getStartServices();
      if (!startPlugins.agentBuilder) {
        throw new Error(HANDOVER_FAILED_MESSAGE);
      }
      const attachmentsClient = await startPlugins.agentBuilder.attachments.getScopedClient({
        request,
      });
      await attachmentsClient.update({
        conversationId,
        attachmentId: attachment.id,
        data: { migration_id: id, migration_name: name, ...(vendor ? { vendor } : {}) },
        description: `Rule migration "${name}" created from this card`,
      });
    },
    format: (attachment: Attachment<string, unknown>) => ({
      getRepresentation: () => {
        const data = attachment.data as CreateRuleMigrationData;
        return {
          type: 'text' as const,
          value: isCreated(data)
            ? `Create rule migration card. The user created the rule migration "${
                data.migration_name
              }" (SIEM: ${data.vendor ?? 'unknown'}, migration_id: ${data.migration_id}) from it.`
            : 'Create rule migration card. The user has not created a migration from it yet.',
        };
      },
    }),
    getTools: () => [SIEM_MIGRATION_GET_ALL_RULE_MIGRATION_STATS_TOOL_ID],
    getAgentDescription: () =>
      `
## Create Rule Migration Card

Renders as an Upload rules panel with a **Create migration** button. The button changes to
**Continue setup** once the user created a migration from it. The user does every step in the card
(source SIEM, rules export, missing resources, translate); never ask for the file, vendor or name
in chat.

- Only \`${SIEM_MIGRATION_SHOW_CREATE_RULE_MIGRATION_CARD_TOOL_ID}\` creates this card.
- When the user creates a migration from the card, the card is updated with that migration: its
  description names it, and its content holds the migration name, SIEM and migration_id. Use that
  migration directly when the user asks about "my migration" or "the one I just created"; use the
  migration_id with tools, and refer to the migration by name.
- If the card was not updated (no migration in it) but the user says they created one, use the
  name they give. Otherwise call \`${SIEM_MIGRATION_GET_ALL_RULE_MIGRATION_STATS_TOOL_ID}\` (newest
  first), take the newest migration (of the SIEM they mentioned, if any) and confirm it by name
  before acting on it.
- For progress or translation results, use the \`${RULE_MIGRATION_SKILLS.SUMMARIZE.id}\` skill.
- Never mention attachment or migration ids to the user.
`.trim(),
  };
};
