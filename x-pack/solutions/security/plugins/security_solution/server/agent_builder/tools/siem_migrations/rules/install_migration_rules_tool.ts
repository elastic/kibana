/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ToolResultType, ToolType } from '@kbn/agent-builder-common';
import type { BuiltinToolDefinition } from '@kbn/agent-builder-server';
import { ALERTING_CLONE_API_KEY_HEADER } from '@kbn/alerting-plugin/common';
import { getToolResultId } from '@kbn/agent-builder-server/tools';
import type { Logger } from '@kbn/logging';
import { RULES_API_ALL } from '@kbn/security-solution-features/constants';
import { z, lazySchema } from '@kbn/zod/v4';
import { NonEmptyString } from '../../../../../common/api/model/primitives.gen';
import { SIEM_RULE_MIGRATION_INSTALL_PATH } from '../../../../../common/siem_migrations/constants';
import {
  InstallMigrationRulesRequestBody,
  type InstallMigrationRulesResponse,
} from '../../../../../common/siem_migrations/model/api/rules/rule_migration.gen';
import type { SecuritySolutionPluginCoreSetupDependencies } from '../../../../plugin_contract';
import type { ProductFeaturesService } from '../../../../lib/product_features_service/product_features_service';
import { createSelfClient, type SelfClient } from '../../../../common/self_client/self_client';
import { createSiemMigrationAvailability } from '../common/availability';
import { createMissingPrivilegeError, createToolErrorResult } from '../common/tool_results';
import { hasRuleMigrationPrivileges } from '../common/privileges';
import { RULE_MIGRATION_SKILLS } from '../../../skills/siem_migration/rules/skill_catalog';
import { SIEM_MIGRATION_INSTALL_RULE_MIGRATION_TOOL_ID } from './tool_ids';

const schema = lazySchema(() =>
  InstallMigrationRulesRequestBody.extend({
    migration_id: NonEmptyString.describe('The id of the rule migration whose rules to install.'),
    ids: z
      .array(NonEmptyString)
      .min(1)
      .max(200)
      .optional()
      .describe(
        'Optional migration rule item ids to install. Omit to install all installable rules.'
      ),
  })
);

const buildPath = (migrationId: string): string =>
  SIEM_RULE_MIGRATION_INSTALL_PATH.replace('{migration_id}', encodeURIComponent(migrationId));

// An agent run on Task Manager authenticates with the run's API key, which is invalidated once
// the run is over. Declaring it as borrowed makes alerting give each installed rule a key of its
// own instead of storing the run's key on the rule. The header is ignored for session requests.
const borrowedKeyHeaders = { [ALERTING_CLONE_API_KEY_HEADER]: 'true' };

export const installMigrationRulesTool = (
  core: SecuritySolutionPluginCoreSetupDependencies,
  logger: Logger,
  productFeaturesService: ProductFeaturesService
): BuiltinToolDefinition<typeof schema> => {
  const callSelfClient: SelfClient = createSelfClient({ core, logger });

  return {
    id: SIEM_MIGRATION_INSTALL_RULE_MIGRATION_TOOL_ID,
    type: ToolType.builtin,
    annotations: {
      title: 'Install Migration Rules',
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
    availability: createSiemMigrationAvailability(core, productFeaturesService, logger),
    confirmation: { askUser: 'always' },
    description: `Install fully translated rules from an Automatic Rule Migration. Mutating.

See the ${RULE_MIGRATION_SKILLS.INSTALL.id} skill for the full workflow.`,
    schema,
    tags: ['security', 'siem-migration', 'rules'],
    handler: async (input, { request }) => {
      const { migration_id: migrationId, ids, enabled } = input;
      const canInstall = await hasRuleMigrationPrivileges(core, request, [RULES_API_ALL]);

      if (!canInstall) {
        return createMissingPrivilegeError(
          'install migration rules',
          'Security > Automatic Migration: All and Detection Rules: All'
        );
      }

      const response = await callSelfClient<InstallMigrationRulesResponse>(
        request,
        buildPath(migrationId),
        {
          method: 'POST',
          body: { ids: ids && ids.length > 0 ? ids : undefined, enabled },
          headers: borrowedKeyHeaders,
        }
      );

      if (!response.ok) {
        return createToolErrorResult(response, 'Failed to install migration rules');
      }

      return {
        results: [
          {
            tool_result_id: getToolResultId(),
            type: ToolResultType.other,
            data: response.body,
          },
        ],
      };
    },
  };
};
