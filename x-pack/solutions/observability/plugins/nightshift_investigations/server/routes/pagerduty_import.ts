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
      'Reads PagerDuty through its HTTP connector and records suggested owners, a team page and a service page, each with a link to it in PagerDuty. Escalation routes and retired services are skipped. Existing pages keep their text and only gain PagerDuty as a source. Safe to run again; pass dry_run to see what would be written.',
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
  }) => {
    if (!isWikiEnabled()) throw notFound(getWikiNotEnabledMessage());

    const connectors = await listSandboxConnectors(request);
    const requested = params?.body?.connector_id;
    const connector = requested
      ? connectors.find(({ id }) => id === requested)
      : connectors.find(
          ({ id, name, connector_type_id: type }) =>
            type === '.http' && (PAGERDUTY_PATTERN.test(id) || PAGERDUTY_PATTERN.test(name))
        );
    if (!connector) {
      throw badRequest(
        requested
          ? `Connector "${requested}" was not found, or it is not an HTTP connector you can use.`
          : 'No PagerDuty HTTP connector was found. Create one (URL https://api.pagerduty.com) or pass connector_id.'
      );
    }
    if (connector.connector_type_id !== '.http') {
      throw badRequest(`Connector "${connector.id}" is not an HTTP connector.`);
    }

    const client = createPagerDutyClient({
      execute: (call) => executeConnector(request, connector.id, call),
    });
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
