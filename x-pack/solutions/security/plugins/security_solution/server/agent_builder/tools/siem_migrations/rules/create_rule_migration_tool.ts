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
import type { CreateSentinelRuleMigrationRulesRequestBody } from '../../../../../common/siem_migrations/model/api/rules/rule_migration.gen';
import { NonEmptyString } from '../../../../../common/api/model/primitives.gen';
import type { SecuritySolutionPluginCoreSetupDependencies } from '../../../../plugin_contract';
import type { ProductFeaturesService } from '../../../../lib/product_features_service/product_features_service';
import { createSelfClient, type SelfClient } from '../../../../common/self_client/self_client';
import { createSiemMigrationAvailability } from '../common/availability';
import { hasRuleMigrationPrivileges } from '../common/privileges';
import {
  createToolError,
  createToolErrorResult,
  createMissingPrivilegeError,
} from '../common/tool_results';
import {
  INVALID_JSON_ERROR_MESSAGE,
  INVALID_SENTINEL_RESOURCES_ERROR_MESSAGE,
} from '../common/file_errors';
import {
  CHAT_CREATE_VENDORS,
  RULES_FILE_BY_VENDOR,
  type ChatCreateVendor,
} from '../common/chat_create';
import { readTextFileAttachment } from '../common/read_text_file_attachment';
import { SIEM_MIGRATION_CREATE_RULE_MIGRATION_TOOL_ID } from './tool_ids';
import {
  createRuleMigration,
  type CreateRuleMigrationResult,
  type RuleMigrationRules,
} from './utils/create_rule_migration';
import { RULE_MIGRATION_SKILLS } from '../../../skills/siem_migration/rules/skill_catalog';

const schema = lazySchema(() =>
  z.object({
    name: NonEmptyString.max(256).describe('The name for the new rule migration.'),
    vendor: z
      .enum(CHAT_CREATE_VENDORS)
      .describe('The SIEM the user said the rules come from. Never infer it.'),
    attachment_id: NonEmptyString.max(64).describe(
      'The id of the `text_file` attachment in this conversation holding the rules export.'
    ),
  })
);

/** User-facing wording for the rules export each vendor needs (used in refusal messages). */
const EXPECTED_RULES_FILE: Record<ChatCreateVendor, string> = {
  'microsoft-sentinel': 'a Microsoft Sentinel rules export (.json)',
  qradar: 'a QRadar rules export (.xml)',
};

/**
 * Unwraps a parsed Sentinel ARM export: either the ARM template wrapper `{ "resources": [...] }`
 * or a bare array of resource objects. Returns `undefined` for any other shape — the same
 * unwrap as the UI's `extractResources` (rules_json_file_upload.tsx).
 */
const extractResources = (
  parsed: unknown
): CreateSentinelRuleMigrationRulesRequestBody['resources'] | undefined => {
  // The `as` casts below only run after the array shape is confirmed; per-resource schema
  // validation is deliberately left to the route (same split as the UI), so the parsed JSON
  // is asserted, not validated, here.
  if (Array.isArray(parsed)) {
    return parsed as CreateSentinelRuleMigrationRulesRequestBody['resources'];
  }
  if (parsed && typeof parsed === 'object' && 'resources' in parsed) {
    const { resources } = parsed;
    if (Array.isArray(resources)) {
      return resources as CreateSentinelRuleMigrationRulesRequestBody['resources'];
    }
  }
  return undefined;
};

export const createRuleMigrationTool = (
  core: SecuritySolutionPluginCoreSetupDependencies,
  logger: Logger,
  productFeaturesService: ProductFeaturesService
): BuiltinToolDefinition<typeof schema> => {
  const callSelfClient: SelfClient = createSelfClient({ core, logger });

  return {
    id: SIEM_MIGRATION_CREATE_RULE_MIGRATION_TOOL_ID,
    type: ToolType.builtin,
    annotations: {
      title: 'Create Rule Migration',
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
    availability: createSiemMigrationAvailability(core, productFeaturesService, logger),
    excludeFromMcp: true,
    description: `Create a rule migration from a SIEM rules export the user uploaded. Mutating.
\`vendor\` must be the vendor the user stated; never infer it from the file. The file must match it:
- \`microsoft-sentinel\`: a .json analytics-rules export (ARM template JSON)
- \`qradar\`: a .xml rules export from Use Case Explorer (Export → XML file option)
The tool refuses a file that does not match \`vendor\`. Do not call for Splunk exports. Do not read the file yourself; this tool parses and validates it.
Returns the new migration id, the number of rules imported and the missing resources. For QRadar, the rule count includes building-block rules, which are not translated.
See the ${RULE_MIGRATION_SKILLS.CREATE.id} skill for the full workflow.`,
    schema,
    tags: ['security', 'siem-migration', 'rules'],
    handler: async (
      { name, vendor, attachment_id: attachmentId },
      { request, spaceId, attachments }
    ) => {
      const hasPrivilege = await hasRuleMigrationPrivileges(core, request);

      if (!hasPrivilege) {
        return createMissingPrivilegeError('create a rule migration');
      }

      const file = await readTextFileAttachment(
        attachments,
        attachmentId,
        { request, spaceId },
        {
          expectedMimeType: RULES_FILE_BY_VENDOR[vendor].mimeType,
          expectedText: EXPECTED_RULES_FILE[vendor],
        }
      );
      if (!file.ok) {
        return createToolError(file.error);
      }

      let rules: RuleMigrationRules;
      if (vendor === 'microsoft-sentinel') {
        let parsed: unknown;
        try {
          parsed = JSON.parse(file.content);
        } catch {
          return createToolError(INVALID_JSON_ERROR_MESSAGE);
        }

        const resources = extractResources(parsed);
        if (!resources) {
          return createToolError(INVALID_SENTINEL_RESOURCES_ERROR_MESSAGE);
        }
        rules = { vendor, body: { resources } };
      } else {
        rules = { vendor, body: { xml: file.content } };
      }

      let result: CreateRuleMigrationResult;
      try {
        result = await createRuleMigration({ callSelfClient, request, name, rules });
      } catch (error) {
        // Pre-route refusal (e.g. an empty export — the client's EMPTY_RULES_ERROR).
        return createToolError(error instanceof Error ? error.message : String(error));
      }

      if (!result.ok) {
        // Relay the route's error verbatim (e.g. "No Scheduled or NRT rules found in the
        // provided JSON export"); the half-created migration has already been rolled back.
        return createToolErrorResult(result.response, `Failed to create rule migration "${name}"`);
      }

      return {
        results: [
          {
            tool_result_id: getToolResultId(),
            type: ToolResultType.other,
            data: {
              migration_id: result.migrationId,
              name,
              vendor,
              rules_count: result.count,
              missing_resources: result.missingResources ?? null,
              ...(result.missingResources === undefined ? { missing_resources_unknown: true } : {}),
            },
          },
        ],
      };
    },
  };
};
