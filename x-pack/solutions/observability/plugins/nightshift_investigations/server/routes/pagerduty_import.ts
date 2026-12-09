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
import { resolveImportConnector } from './import_connector';
import { wikiWritePrivileges } from './write_wiki_page';
import {
  DEFAULT_MAX_NEW_TEAMS,
  DEFAULT_MAX_SERVICES,
  importFromPagerDuty,
} from '../pagerduty/import_pagerduty';
import { createPagerDutyClient, PagerDutyRequestError } from '../pagerduty/pagerduty_client';

const PAGERDUTY_PATTERN = /pagerduty/i;

export const pagerDutyImportRoute = createNightshiftInvestigationsServerRoute({
  endpoint: 'POST /internal/nightshift/pagerduty/_import',
  options: {
    access: 'internal',
    summary: 'Import teams and services from PagerDuty',
    description:
      'Reads PagerDuty through its own connector or an HTTP connector and records suggested owners, a team page and a service page, each with a link to it in PagerDuty. Escalation routes and retired services are skipped. Existing pages keep their text and only gain PagerDuty as a source. Safe to run again; pass dry_run to see what would be written.',
    timeout: { idleSocket: 10 * 60 * 1000 },
  },
  security: { authz: { requiredPrivileges: wikiWritePrivileges } },
  params: z.object({
    body: z
      .object({
        connector_id: z.string().min(1).max(200).optional(),
        max_services: z.number().int().min(0).max(700).optional(),
        max_new_teams: z.number().int().min(0).max(200).optional(),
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
    getConnectorSandboxCredentials,
  }) => {
    if (!isWikiEnabled()) throw notFound(getWikiNotEnabledMessage());

    // The caller's own connector, so Actions decides what they may use.
    const { connector, execute } = await resolveImportConnector({
      source: {
        service: 'PagerDuty',
        nativeTypeId: '.pagerduty_mcp',
        nativeBaseUrl: 'https://api.pagerduty.com',
        httpNamePattern: PAGERDUTY_PATTERN,
      },
      request,
      requestedId: params?.body?.connector_id,
      listSandboxConnectors,
      executeConnector,
      getConnectorSandboxCredentials,
    });
    const client = createPagerDutyClient({ execute });
    try {
      return await importFromPagerDuty({
        client,
        ownership: ownershipClient,
        getWikiStore: () => getWikiPageStore(request),
        request,
        options: {
          connectorId: connector.id,
          maxServices: params?.body?.max_services ?? DEFAULT_MAX_SERVICES,
          maxNewTeams: params?.body?.max_new_teams ?? DEFAULT_MAX_NEW_TEAMS,
          dryRun: params?.body?.dry_run ?? false,
        },
        logger: logger.get('pagerduty'),
      });
    } catch (error) {
      if (error instanceof PagerDutyRequestError) {
        throw badRequest(error.message);
      }
      throw error;
    }
  },
});
