/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, lazySchema } from '@kbn/zod/v4';
import type { KibanaRequest, Logger } from '@kbn/core/server';
import { ToolType } from '@kbn/agent-builder-common';
import { ToolResultType } from '@kbn/agent-builder-common/tools/tool_result';
import type { BuiltinToolDefinition } from '@kbn/agent-builder-server';
import { createErrorResult } from '@kbn/agent-builder-server';
import { MAX_NAME_LENGTH } from '../../../common/ownership';
import type { OwnershipClient } from '../../ownership/ownership_client';
import { suggestOwnersFromGithub, type GithubOwnerLookup } from '../../github/find_service_owner';

export const OWNERSHIP_FIND_IN_GITHUB_TOOL_ID = 'platform.nightshift.ownership.find_in_github';

const MAX_SERVICES_PER_CALL = 10;

const findInGithubSchema = lazySchema(() =>
  z.object({
    services: z
      .array(z.string().min(1).max(MAX_NAME_LENGTH))
      .min(1)
      .max(MAX_SERVICES_PER_CALL)
      .describe('Services whose owner is not known. Names as the investigation uses them.'),
  })
);

/**
 * Looks for the owner of services in GitHub: the repository named for the service, then its
 * OWNERS.yaml, catalog-info.yaml or CODEOWNERS. What it finds is only ever suggested (with the
 * file as evidence); a person confirms it.
 */
export const createOwnershipFindInGithubTool = ({
  getOwnership,
  getGithubOwnerLookup,
  logger,
}: {
  getOwnership: () => OwnershipClient | undefined;
  getGithubOwnerLookup: (request: KibanaRequest) => Promise<GithubOwnerLookup | undefined>;
  logger: Logger;
}): BuiltinToolDefinition<typeof findInGithubSchema> => ({
  id: OWNERSHIP_FIND_IN_GITHUB_TOOL_ID,
  type: ToolType.builtin,
  description:
    'Find who owns services in GitHub. For each service it finds the repository named for it and reads OWNERS.yaml, catalog-info.yaml or the CODEOWNERS default owner. Call it for every causal or impacted service that has no owner. The owner it finds is suggested with the file as evidence, and a person confirms it. The result lists what was found and what was not.',
  tags: ['investigation', 'ownership'],
  schema: findInGithubSchema,
  annotations: {
    title: 'Find service owners in GitHub',
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: true,
  },
  excludeFromMcp: true,
  handler: async ({ services }, context) => {
    const ownership = getOwnership();
    if (!ownership) {
      return {
        results: [
          createErrorResult({ message: 'Teams and services are not available.', metadata: {} }),
        ],
      };
    }
    const github = await getGithubOwnerLookup(context.request);
    if (!github) {
      return {
        results: [
          createErrorResult({
            message: 'No GitHub connector is available, so owners cannot be looked up there.',
            metadata: {},
          }),
        ],
      };
    }
    const { owners } = await suggestOwnersFromGithub({
      ownership,
      request: context.request,
      github,
      services,
      logger,
    });
    const found = new Set(owners.map(({ service }) => service));
    return {
      results: [
        {
          type: ToolResultType.other,
          data: {
            found: owners.map(({ service, owner, repoUrl, fileUrl, file }) => ({
              service,
              owner,
              repository: repoUrl,
              file,
              url: fileUrl,
            })),
            not_found: services.filter((service) => !found.has(service)),
            note: 'Found owners are suggestions for a person to confirm.',
          },
        },
      ],
    };
  },
});
