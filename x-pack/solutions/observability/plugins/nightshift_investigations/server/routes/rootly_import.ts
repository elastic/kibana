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
  DEFAULT_MAX_INCIDENTS,
  DEFAULT_MAX_SERVICES,
  DEFAULT_SINCE_DAYS,
  importFromRootly,
} from '../rootly/import_rootly';
import { createRootlyClient, RootlyRequestError } from '../rootly/rootly_client';

const ROOTLY_PATTERN = /rootly/i;

export const rootlyImportRoute = createNightshiftInvestigationsServerRoute({
  endpoint: 'POST /internal/nightshift/rootly/_import',
  options: {
    access: 'internal',
    summary: 'Import teams, services and retrospectives from Rootly',
    description:
      'Reads Rootly through its HTTP connector and records suggested owners, service pages and a page per published retrospective. Existing pages keep their text and only gain Rootly as a source. Safe to run again.',
    // A full run reads a few dozen pages and about a hundred incidents.
    timeout: { idleSocket: 10 * 60 * 1000 },
  },
  security: { authz: { requiredPrivileges: wikiWritePrivileges } },
  params: z.object({
    body: z
      .object({
        connector_id: z.string().min(1).max(200).optional(),
        max_incidents: z.number().int().min(0).max(500).optional(),
        since_days: z.number().int().min(1).max(3650).optional(),
        max_services: z.number().int().min(0).max(700).optional(),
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

    // The caller's own connector, so Actions decides what they may use.
    const connectors = await listSandboxConnectors(request);
    const requested = params?.body?.connector_id;
    const connector = requested
      ? connectors.find(({ id }) => id === requested)
      : connectors.find(
          ({ id, name, connector_type_id: type }) =>
            type === '.http' && (ROOTLY_PATTERN.test(id) || ROOTLY_PATTERN.test(name))
        );
    if (!connector) {
      throw badRequest(
        requested
          ? `Connector "${requested}" was not found, or it is not an HTTP connector you can use.`
          : 'No Rootly HTTP connector was found. Create one (URL https://api.rootly.com/v1) or pass connector_id.'
      );
    }
    if (connector.connector_type_id !== '.http') {
      throw badRequest(`Connector "${connector.id}" is not an HTTP connector.`);
    }

    const client = createRootlyClient({
      execute: (call) => executeConnector(request, connector.id, call),
    });
    try {
      return await importFromRootly({
        client,
        ownership: ownershipClient,
        getWikiStore: () => getWikiPageStore(request),
        request,
        options: {
          connectorId: connector.id,
          maxIncidents: params?.body?.max_incidents ?? DEFAULT_MAX_INCIDENTS,
          sinceDays: params?.body?.since_days ?? DEFAULT_SINCE_DAYS,
          maxServices: params?.body?.max_services ?? DEFAULT_MAX_SERVICES,
        },
        logger: logger.get('rootly'),
      });
    } catch (error) {
      if (error instanceof RootlyRequestError) {
        throw badRequest(error.message);
      }
      throw error;
    }
  },
});
