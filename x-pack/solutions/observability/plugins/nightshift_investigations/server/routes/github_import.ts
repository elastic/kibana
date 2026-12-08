/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { badRequest, notFound } from '@hapi/boom';
import { z } from '@kbn/zod/v4';
import { getWikiNotEnabledMessage } from './error_messages';
import { createNightshiftInvestigationsServerRoute } from './create_server_route';
import { wikiWritePrivileges } from './write_wiki_page';
import { DEFAULT_MAX_REPOS, importFromGithub } from '../github/import_github';

const REPO = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;

export const githubImportRoute = createNightshiftInvestigationsServerRoute({
  endpoint: 'POST /internal/nightshift/github/_import',
  options: {
    access: 'internal',
    summary: 'Import suggested owners from GitHub CODEOWNERS',
    description:
      'Reads the CODEOWNERS file of repositories named like a known service (or the ones given) through the GitHub connector, and records the teams that own each repository by default as suggested owners. Existing pages gain a link to the file they were read from. Safe to run again; pass dry_run to see what would be written.',
    timeout: { idleSocket: 10 * 60 * 1000 },
  },
  security: { authz: { requiredPrivileges: wikiWritePrivileges } },
  params: z.object({
    body: z
      .object({
        connector_id: z.string().min(1).max(200).optional(),
        orgs: z
          .array(z.string().regex(/^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/))
          .max(5)
          .optional(),
        repos: z.array(z.string().regex(REPO)).max(200).optional(),
        max_repos: z.number().int().min(0).max(300).optional(),
        dry_run: z.boolean().optional(),
      })
      .optional(),
  }),
  handler: async ({
    request,
    params,
    logger,
    getWikiPageStore,
    isWikiEnabled,
    ownershipClient,
    listSandboxConnectors,
    executeConnector,
  }) => {
    if (!isWikiEnabled()) throw notFound(getWikiNotEnabledMessage());

    const connectors = await listSandboxConnectors(request);
    const requested = params?.body?.connector_id;
    const connector = requested
      ? connectors.find(({ id }) => id === requested)
      : connectors.find(({ connector_type_id: type }) => type === '.github');
    if (!connector) {
      throw badRequest(
        requested
          ? `Connector "${requested}" was not found, or you cannot use it.`
          : 'No GitHub connector was found. Create one or pass connector_id.'
      );
    }
    if (connector.connector_type_id !== '.github') {
      throw badRequest(`Connector "${connector.id}" is not a GitHub connector.`);
    }

    return importFromGithub({
      callTool: (name, args) =>
        executeConnector(request, connector.id, {
          subAction: 'callTool',
          subActionParams: { name, arguments: args },
        }),
      ownership: ownershipClient,
      getWikiStore: () => getWikiPageStore(request),
      request,
      options: {
        connectorId: connector.id,
        orgs: params?.body?.orgs,
        repos: params?.body?.repos,
        maxRepos: params?.body?.max_repos ?? DEFAULT_MAX_REPOS,
        dryRun: params?.body?.dry_run ?? false,
      },
      logger: logger.get('github'),
    });
  },
});
