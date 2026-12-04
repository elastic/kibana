/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, lazySchema } from '@kbn/zod/v4';
import { ToolType, ToolResultType } from '@kbn/agent-builder-common';
import { TEXT_FILE_MIME_BY_EXTENSION } from '@kbn/agent-builder-common/attachments';
import { getToolResultId } from '@kbn/agent-builder-server/tools';
import type { BuiltinToolDefinition } from '@kbn/agent-builder-server';
import type { Logger } from '@kbn/logging';
import { SIEM_RULE_MIGRATION_STATS_PATH } from '../../../../../common/siem_migrations/constants';
import type { GetRuleMigrationStatsResponse } from '../../../../../common/siem_migrations/model/api/rules/rule_migration.gen';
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
  RESOURCE_FILE_KINDS,
  RESOURCE_KIND_VENDOR,
  type ChatCreateVendor,
} from '../common/chat_create';
import { readTextFileAttachment } from '../common/read_text_file_attachment';
import { MigrationId } from '../common/schemas';
import { SIEM_MIGRATION_ADD_RULE_MIGRATION_RESOURCES_TOOL_ID } from './tool_ids';
import { readMissingResources, withMigrationId } from './utils/read_missing_resources';
import {
  addRuleMigrationResources,
  type ResourceFileInput,
  type ResourceFileResult,
} from './utils/add_rule_migration_resources';
import { RULE_MIGRATION_SKILLS } from '../../../skills/siem_migration/rules/skill_catalog';

const schema = lazySchema(() =>
  z.object({
    migration_id: MigrationId,
    files: z
      .array(
        z.object({
          kind: z.enum(RESOURCE_FILE_KINDS),
          attachment_id: NonEmptyString.max(64),
        })
      )
      .min(1),
  })
);

const VENDOR_LABEL: Record<ChatCreateVendor, string> = {
  'microsoft-sentinel': 'Microsoft Sentinel',
  qradar: 'QRadar',
};

export const addRuleMigrationResourcesTool = (
  core: SecuritySolutionPluginCoreSetupDependencies,
  logger: Logger,
  productFeaturesService: ProductFeaturesService
): BuiltinToolDefinition<typeof schema> => {
  const callSelfClient: SelfClient = createSelfClient({ core, logger });

  return {
    id: SIEM_MIGRATION_ADD_RULE_MIGRATION_RESOURCES_TOOL_ID,
    type: ToolType.builtin,
    annotations: {
      title: 'Add Rule Migration Resources',
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
    availability: createSiemMigrationAvailability(core, productFeaturesService, logger),
    excludeFromMcp: true,
    description: `Add Automatic Migration resource files the user uploaded to an existing rule migration. Mutating; the user confirms.
Each file needs the \`kind\` the user's answer or message gave it, and the kind must belong to the migration's vendor:
- \`watchlist\` (Microsoft Sentinel migrations): a .json Sentinel watchlist ARM resource or template
- \`reference_set\` (QRadar migrations): a .json QRadar reference set export
- \`mitre_mappings\` (QRadar migrations): a .json QRadar MITRE mappings export; only before the migration is first started
Do not read the files yourself; this tool converts and validates them. Uploaded resources only affect rules translated afterwards.
Pass every file in one call; they are uploaded together, like the UI's upload. Returns, per file, whether it was added, the resource name it was stored under, whether that name was in the migration's missing list, and the resources still missing.
See the ${RULE_MIGRATION_SKILLS.CREATE.id} skill for the full workflow.`,
    schema,
    tags: ['security', 'siem-migration', 'rules'],
    handler: async ({ migration_id: migrationId, files }, { request, spaceId, attachments }) => {
      const hasPrivilege = await hasRuleMigrationPrivileges(core, request);

      if (!hasPrivilege) {
        return createMissingPrivilegeError('add rule migration resources');
      }

      const statsResponse = await callSelfClient<GetRuleMigrationStatsResponse>(
        request,
        withMigrationId(SIEM_RULE_MIGRATION_STATS_PATH, migrationId),
        { method: 'GET' }
      );
      if (!statsResponse.ok) {
        return createToolErrorResult(
          statsResponse,
          `Failed to get rule migration stats for "${migrationId}"`
        );
      }
      // The stats route answers 204 No Content when the migration has no rules.
      if (!statsResponse.body) {
        return createToolError('This migration has no rules.');
      }
      const { vendor, status } = statsResponse.body;
      if (vendor !== 'microsoft-sentinel' && vendor !== 'qradar') {
        return createToolError(
          'Resources for this migration can only be uploaded in LaunchPad → Manage Automatic Migrations.'
        );
      }
      const mismatchedFile = files.find((file) => RESOURCE_KIND_VENDOR[file.kind] !== vendor);
      if (mismatchedFile) {
        return createToolError(
          `\`${mismatchedFile.kind}\` files belong to ${
            VENDOR_LABEL[RESOURCE_KIND_VENDOR[mismatchedFile.kind]]
          } migrations; this migration is ${VENDOR_LABEL[vendor]}.`
        );
      }
      if (status !== 'ready' && files.some((file) => file.kind === 'mitre_mappings')) {
        return createToolError(
          "MITRE mappings can only be added before the migration's first translation run, as in the UI."
        );
      }

      const before = await readMissingResources(callSelfClient, request, migrationId);
      const missingNames = before && new Set(before.map((resource) => resource.name));

      const fileNames: Array<string | undefined> = files.map(() => undefined);
      const perFileResults: ResourceFileResult[] = new Array(files.length);
      const readableIndexes: number[] = [];
      const readableFiles: ResourceFileInput[] = [];
      for (const [index, file] of files.entries()) {
        const read = await readTextFileAttachment(
          attachments,
          file.attachment_id,
          { request, spaceId },
          { expectedMimeType: TEXT_FILE_MIME_BY_EXTENSION.json, expectedText: 'a .json export' }
        );
        if (read.ok) {
          fileNames[index] = read.fileName;
          readableIndexes.push(index);
          readableFiles.push({
            attachmentId: file.attachment_id,
            fileName: read.fileName,
            kind: file.kind,
            content: read.content,
          });
        } else {
          perFileResults[index] = { status: 'failed', kind: file.kind, error: read.error };
        }
      }

      const uploadResults = await addRuleMigrationResources({
        callSelfClient,
        request,
        migrationId,
        files: readableFiles,
        missingNames,
      });
      uploadResults.forEach((uploadResult, uploadIndex) => {
        perFileResults[readableIndexes[uploadIndex]] = uploadResult;
      });

      const after = await readMissingResources(callSelfClient, request, migrationId);

      const failureLines: string[] = [];
      perFileResults.forEach((result, index) => {
        if (result.status === 'failed') {
          failureLines.push(`- ${fileNames[index] ?? files[index].attachment_id}: ${result.error}`);
        }
      });
      if (failureLines.length === files.length) {
        return createToolError(
          `No resources were added; every file failed:\n${failureLines.join('\n')}`
        );
      }

      return {
        results: [
          {
            tool_result_id: getToolResultId(),
            type: ToolResultType.other,
            data: {
              migration_id: migrationId,
              files: files.map((file, index) => ({
                attachment_id: file.attachment_id,
                file_name: fileNames[index],
                ...perFileResults[index],
              })),
              missing_resources: after ?? null,
              ...(after === undefined ? { missing_resources_unknown: true } : {}),
            },
          },
        ],
      };
    },
  };
};
