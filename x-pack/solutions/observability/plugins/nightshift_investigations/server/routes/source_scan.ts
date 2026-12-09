/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { badRequest, notFound } from '@hapi/boom';
import { z } from '@kbn/zod/v4';
import { NIGHTSHIFT_API_PRIVILEGES } from '@kbn/nightshift-shared';
import { SCAN_SOURCES, type SourceScanStatus } from '../../common/source_scan';
import { getWikiNotEnabledMessage } from './error_messages';
import { createNightshiftInvestigationsServerRoute } from './create_server_route';
import { resolveImportConnector } from './import_connector';
import { wikiWritePrivileges } from './write_wiki_page';
import { createPagerDutyClient } from '../pagerduty/pagerduty_client';
import { createRootlyClient } from '../rootly/rootly_client';
import { githubScanRunner, pagerDutyScanRunner, rootlyScanRunner } from '../source_scan/run_scan';
import { createScanJobManager, type ScanJobManager } from '../source_scan/scan_jobs';

// One manager per server process: a scan's status lives in memory, which is enough for a demo.
let jobs: ScanJobManager | undefined;

const SOURCE_SERVICES = {
  rootly: {
    service: 'Rootly',
    nativeTypeId: '.rootly',
    nativeBaseUrl: 'https://api.rootly.com/v1',
    httpNamePattern: /rootly/i,
  },
  pagerduty: {
    service: 'PagerDuty',
    nativeTypeId: '.pagerduty_mcp',
    nativeBaseUrl: 'https://api.pagerduty.com',
    httpNamePattern: /pagerduty/i,
  },
};

const sourceParam = z.enum(SCAN_SOURCES);

export const startSourceScanRoute = createNightshiftInvestigationsServerRoute({
  endpoint: 'POST /internal/nightshift/sources/{source}/_scan',
  options: {
    access: 'internal',
    summary: 'Start the first scan of a connected source',
    description:
      'Starts the first pass over GitHub, Rootly or PagerDuty in the background and returns at once with a scan id. One scan runs per source at a time: while one is running its status is returned instead. Read its progress with GET on the same path.',
  },
  security: { authz: { requiredPrivileges: wikiWritePrivileges } },
  params: z.object({
    path: z.object({ source: sourceParam }),
    body: z
      .object({
        connector_id: z.string().min(1).max(200).optional(),
        orgs: z
          .array(z.string().regex(/^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/))
          .max(5)
          .optional(),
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
    getSpaceId,
  }): Promise<{ started: boolean; status: SourceScanStatus }> => {
    if (!isWikiEnabled()) throw notFound(getWikiNotEnabledMessage());
    const { source } = params.path;
    const requested = params.body?.connector_id;
    const scanLogger = logger.get('source_scan');
    jobs ??= createScanJobManager({ logger: scanLogger });
    const shared = { ownership: ownershipClient, request, logger: scanLogger };
    const getWikiStore = () => getWikiPageStore(request);

    // The caller's own connector, so Actions decides what they may use. Checked before anything
    // starts, so a missing connector is an error to the caller and not a failed scan.
    if (source === 'github') {
      const connectors = await listSandboxConnectors(request);
      const connector = requested
        ? connectors.find(({ id }) => id === requested)
        : connectors.find(({ connector_type_id: type }) => type === '.github');
      if (!connector || connector.connector_type_id !== '.github') {
        throw badRequest(
          requested
            ? `Connector "${requested}" was not found, or it is not a GitHub connector you can use.`
            : 'No GitHub connector was found. Create one or pass connector_id.'
        );
      }
      return jobs.start({
        spaceId: getSpaceId(request),
        source,
        connectorId: connector.id,
        run: githubScanRunner({
          ...shared,
          connectorId: connector.id,
          options: { orgs: params.body?.orgs },
          callTool: (name, args) =>
            executeConnector(request, connector.id, {
              subAction: 'callTool',
              subActionParams: { name, arguments: args },
            }),
        }),
      });
    }

    const { connector, execute } = await resolveImportConnector({
      source: SOURCE_SERVICES[source],
      request,
      requestedId: requested,
      listSandboxConnectors,
      executeConnector,
      getConnectorSandboxCredentials,
    });
    return jobs.start({
      spaceId: getSpaceId(request),
      source,
      connectorId: connector.id,
      run:
        source === 'rootly'
          ? rootlyScanRunner({
              ...shared,
              connectorId: connector.id,
              getWikiStore,
              client: createRootlyClient({ execute }),
            })
          : pagerDutyScanRunner({
              ...shared,
              connectorId: connector.id,
              getWikiStore,
              client: createPagerDutyClient({ execute }),
            }),
    });
  },
});

export const getSourceScanRoute = createNightshiftInvestigationsServerRoute({
  endpoint: 'GET /internal/nightshift/sources/{source}/_scan',
  options: {
    access: 'internal',
    summary: 'Status of the latest scan of a source',
    description:
      'Returns the latest scan of the source in this space: running (with what it has found so far), done or failed. Null when none has run since the server started.',
  },
  security: { authz: { requiredPrivileges: [NIGHTSHIFT_API_PRIVILEGES.read] } },
  params: z.object({ path: z.object({ source: sourceParam }) }),
  handler: async ({
    request,
    params,
    getSpaceId,
  }): Promise<{ status: SourceScanStatus | null }> => ({
    status: jobs?.get(getSpaceId(request), params.path.source) ?? null,
  }),
});

export const sourceScanRoutes = { ...startSourceScanRoute, ...getSourceScanRoute };
