/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, lazySchema } from '@kbn/zod/v4';
import { ToolType, ToolResultType } from '@kbn/agent-builder-common';
import { AttachmentType } from '@kbn/agent-builder-common/attachments';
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
import { SIEM_MIGRATION_CREATE_SENTINEL_RULE_MIGRATION_TOOL_ID } from './tool_ids';
import {
  createSentinelRuleMigration,
  type CreateSentinelRuleMigrationResult,
} from './utils/create_sentinel_rule_migration';
import { RULE_MIGRATION_SKILLS } from '../../../skills/siem_migration/rules/skill_catalog';

const schema = lazySchema(() =>
  z.object({
    name: NonEmptyString.max(256).describe('The name for the new rule migration.'),
    attachment_id: NonEmptyString.max(64).describe(
      'The id of the `text_file` attachment in this conversation holding the Sentinel analytics-rules ARM export (JSON).'
    ),
  })
);

// Server-side copies of the UI's `FILE_UPLOAD_ERROR` wording
// (public/siem_migrations/common/translations/file_upload_error.ts). That module lives in
// `public/` and cannot be imported server-side, so the messages are duplicated here — keep
// them in sync. Per-resource schema validation is left to the route.
const INVALID_JSON_ERROR_MESSAGE = 'The file does not contain valid JSON';
const INVALID_SENTINEL_RESOURCES_ERROR_MESSAGE =
  'The file does not contain valid Sentinel rules. Rules file must conform to ARM templates exported by Sentinel';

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

export const createSentinelRuleMigrationTool = (
  core: SecuritySolutionPluginCoreSetupDependencies,
  logger: Logger,
  productFeaturesService: ProductFeaturesService
): BuiltinToolDefinition<typeof schema> => {
  const callSelfClient: SelfClient = createSelfClient({ core, logger });

  return {
    id: SIEM_MIGRATION_CREATE_SENTINEL_RULE_MIGRATION_TOOL_ID,
    type: ToolType.builtin,
    annotations: {
      title: 'Create Sentinel Rule Migration',
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
    availability: createSiemMigrationAvailability(core, productFeaturesService, logger),
    confirmation: { askUser: 'always' },
    excludeFromMcp: true,
    description: `Create a Microsoft Sentinel rule migration from an uploaded Sentinel analytics-rules ARM export (JSON). Mutating.
\`attachment_id\` must be the id of a \`text_file\` attachment in this conversation. Do not call for Splunk or QRadar exports. Do not read the file yourself; this tool parses and validates it.
Returns the new migration id, the number of rules imported and any missing watchlists.
See the ${RULE_MIGRATION_SKILLS.CREATE.id} skill for the full workflow.`,
    schema,
    tags: ['security', 'siem-migration', 'rules'],
    handler: async ({ name, attachment_id: attachmentId }, { request, spaceId, attachments }) => {
      const hasPrivilege = await hasRuleMigrationPrivileges(core, request);

      if (!hasPrivilege) {
        return createMissingPrivilegeError('create a Sentinel rule migration');
      }

      const record = attachments.getAttachmentRecord(attachmentId);
      if (record?.type !== AttachmentType.textFile) {
        return createToolError(`No uploaded file with id ${attachmentId}`);
      }

      let content: string;
      try {
        content = await attachments.readContent(attachmentId, { request, spaceId });
      } catch (error) {
        return createToolError(
          `Failed to read the uploaded file: ${
            error instanceof Error ? error.message : String(error)
          }`
        );
      }

      let parsed: unknown;
      try {
        parsed = JSON.parse(content);
      } catch {
        return createToolError(INVALID_JSON_ERROR_MESSAGE);
      }

      const resources = extractResources(parsed);
      if (!resources) {
        return createToolError(INVALID_SENTINEL_RESOURCES_ERROR_MESSAGE);
      }

      let result: CreateSentinelRuleMigrationResult;
      try {
        result = await createSentinelRuleMigration({ callSelfClient, request, name, resources });
      } catch (error) {
        // Pre-route refusal (e.g. an empty resources list — the client's EMPTY_RULES_ERROR).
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
              rules_count: result.count,
              missing_resources: result.missingResources,
            },
          },
        ],
      };
    },
  };
};
