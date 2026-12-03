/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import type { KibanaRequest } from '@kbn/core/server';
import { lazySchema, z } from '@kbn/zod/v4';
import { ToolType } from '@kbn/agent-builder-common';
import { ToolResultType } from '@kbn/agent-builder-common/tools/tool_result';
import type { BuiltinSkillBoundedTool } from '@kbn/agent-builder-server/skills';
import { ALERTING_TOOL_IDS } from '@kbn/alerting-v2-constants';
import { ruleAttachmentDataSchema } from '@kbn/alerting-v2-schemas';
import { ensureToolPrivilege } from '../../common/unauthorized_tool_result';
import { ALERTING_LOG_CODES } from '../../../lib/errors/error_codes';
import type { RuleChangesHistoryClientContract } from '../../../lib/rule_changes_history';
import type { LoggerServiceContract } from '../../../lib/services/logger_service/logger_service';
import type { PrivilegeChecker } from '../../../lib/services/privilege_checker/privilege_checker';

const getRuleVersionSchema = lazySchema(() =>
  z.object({
    ruleId: z.string().min(1).max(256).describe('The id of the saved rule.'),
    version: z
      .number()
      .int()
      .min(1)
      .describe(
        'The rule version to read, for example the `rule_version` of a failed execution. Versions start at 1 and increase with every saved change.'
      ),
  })
);

export interface GetRuleVersionToolDeps {
  logger: LoggerServiceContract;
  getRuleChangesHistoryClient: (context: {
    request: KibanaRequest;
  }) => Pick<RuleChangesHistoryClientContract, 'getRuleVersion'>;
  getPrivilegeChecker: (context: { request: KibanaRequest }) => PrivilegeChecker;
}

export const getRuleVersionTool = ({
  logger,
  getRuleChangesHistoryClient,
  getPrivilegeChecker,
}: GetRuleVersionToolDeps): BuiltinSkillBoundedTool<typeof getRuleVersionSchema> => ({
  id: ALERTING_TOOL_IDS.getRuleVersion,
  type: ToolType.builtin,
  description: `Read a saved alerting V2 rule exactly as it was at a given version, from the rule change history. Use it to see the rule that a past execution ran, which can differ from the current rule after later edits. Read-only: it does not attach the rule and cannot be edited with ${ALERTING_TOOL_IDS.manageRule}. Use ${ALERTING_TOOL_IDS.attachRule} for the current rule.`,
  schema: getRuleVersionSchema,
  handler: async ({ ruleId, version }, { request, spaceId }) => {
    const unauthorized = await ensureToolPrivilege({
      privilegeChecker: getPrivilegeChecker({ request }),
      feature: 'rules',
      level: 'read',
      action: 'read rule version',
    });
    if (unauthorized) {
      return unauthorized;
    }

    try {
      const { snapshot } = await getRuleChangesHistoryClient({ request }).getRuleVersion({
        ruleId,
        version,
      });
      const parsed = ruleAttachmentDataSchema.safeParse(snapshot);
      if (!parsed.success) {
        return {
          results: [
            {
              type: ToolResultType.error,
              data: {
                message: `Version ${version} of rule "${ruleId}" is stored in a format that cannot be read.`,
              },
            },
          ],
        };
      }

      return {
        results: [
          {
            type: ToolResultType.other,
            data: { version, rule: parsed.data },
          },
        ],
      };
    } catch (error) {
      const isNotFound = Boom.isBoom(error) && error.output.statusCode === 404;
      if (!isNotFound) {
        logger.warn({
          message: 'Failed to read rule version',
          code: ALERTING_LOG_CODES.AGENT_BUILDER_GET_RULE_VERSION_FAILED,
          labels: { rule_id: ruleId, space_id: spaceId },
          error,
        });
      }
      const message = error instanceof Error ? error.message : String(error);
      return {
        results: [
          {
            type: ToolResultType.error,
            data: {
              message: isNotFound
                ? `Version ${version} of rule "${ruleId}" was not found in the change history.`
                : `Failed to read version ${version} of rule "${ruleId}": ${message}`,
            },
          },
        ],
      };
    }
  },
});
