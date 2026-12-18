/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, lazySchema } from '@kbn/zod/v4';
import { ToolType, ToolResultType } from '@kbn/agent-builder-common';
import { getToolResultId } from '@kbn/agent-builder-server/tools';
import type { BuiltinToolDefinition } from '@kbn/agent-builder-server';
import type { Logger } from '@kbn/logging';
import { SecurityAgentBuilderAttachments } from '../../../../../common/constants';
import type { SecuritySolutionPluginCoreSetupDependencies } from '../../../../plugin_contract';
import type { ProductFeaturesService } from '../../../../lib/product_features_service/product_features_service';
import { buildRenderAttachmentTag } from '../../entity_analytics/attachment_utils';
import { createSiemMigrationAvailability } from '../common/availability';
import { hasRuleMigrationPrivileges } from '../common/privileges';
import { createMissingPrivilegeError } from '../common/tool_results';
import { SIEM_MIGRATION_SHOW_CREATE_RULE_MIGRATION_CARD_TOOL_ID } from './tool_ids';

const schema = lazySchema(() => z.object({}));

export const showCreateRuleMigrationCardTool = (
  core: SecuritySolutionPluginCoreSetupDependencies,
  logger: Logger,
  productFeaturesService: ProductFeaturesService
): BuiltinToolDefinition<typeof schema> => ({
  id: SIEM_MIGRATION_SHOW_CREATE_RULE_MIGRATION_CARD_TOOL_ID,
  type: ToolType.builtin,
  availability: createSiemMigrationAvailability(core, productFeaturesService, logger),
  annotations: {
    title: 'Show Create Rule Migration Card',
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  description: `Show a card in this chat that lets the user create a new Automatic Rule Migration through a guided setup: choose the source SIEM, upload the rules export, upload missing resources, then translate. The tool does not create the migration; the user does it from the card. If the conversation already has a card the user has not created a migration from, the same card is returned.

Returns a \`renderTag\` string. Copy it VERBATIM onto its own line, with a blank line before and after it, never inside backticks, a code block, a list item or a table. Do not assemble the tag yourself. If the result has no \`renderTag\`, emit no tag and do not mention a card.`,
  schema,
  tags: ['security', 'siem-migration', 'rules'],
  handler: async (_params, { request, attachments }) => {
    const hasPrivilege = await hasRuleMigrationPrivileges(core, request);
    if (!hasPrivilege) {
      return createMissingPrivilegeError('create a rule migration');
    }

    const unlinkedCard = attachments
      .getActive()
      .find(
        (attachment) =>
          attachment.type === SecurityAgentBuilderAttachments.createRuleMigration &&
          !attachment.origin
      );
    const card =
      unlinkedCard ??
      (await attachments.add({
        type: SecurityAgentBuilderAttachments.createRuleMigration,
        data: {},
        description: 'Create rule migration',
      }));

    return {
      results: [
        {
          tool_result_id: getToolResultId(),
          type: ToolResultType.other,
          data: {
            renderTag: buildRenderAttachmentTag({
              attachmentId: card.id,
              version: card.current_version,
            }),
          },
        },
      ],
    };
  },
});
