/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { badRequest, conflict, notFound } from '@hapi/boom';
import { z } from '@kbn/zod/v4';
import { NIGHTSHIFT_API_PRIVILEGES } from '@kbn/nightshift-shared';
import {
  SCAN_FEED_PAGE_SIZE,
  SCAN_SOURCES,
  type GetScanResponse,
  type ListScansResponse,
  type ScanFeedResponse,
  type SourceScanStatus,
} from '../../common/source_scan';
import { getWikiNotEnabledMessage } from './error_messages';
import { createNightshiftInvestigationsServerRoute } from './create_server_route';
import { resolveImportConnector } from './import_connector';
import { wikiWritePrivileges } from './write_wiki_page';
import { createPagerDutyClient } from '../pagerduty/pagerduty_client';
import { createRootlyClient } from '../rootly/rootly_client';
import { githubScanRunner, pagerDutyScanRunner, rootlyScanRunner } from '../source_scan/run_scan';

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
    scanJobs,
    getScanStatusStore,
  }): Promise<{ started: boolean; status: SourceScanStatus }> => {
    if (!isWikiEnabled()) throw notFound(getWikiNotEnabledMessage());
    const { source } = params.path;
    const requested = params.body?.connector_id;
    const scanLogger = logger.get('source_scan');
    const store = getScanStatusStore(request);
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
      return scanJobs.start({
        spaceId: getSpaceId(request),
        source,
        connectorId: connector.id,
        connectorName: connector.name,
        store,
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
    return scanJobs.start({
      spaceId: getSpaceId(request),
      source,
      connectorId: connector.id,
      connectorName: connector.name,
      store,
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
      'Returns the latest scan of any connector of the source in this space: running (with what it has found so far), done, failed, stopped or interrupted. Null when none has run.',
  },
  security: { authz: { requiredPrivileges: [NIGHTSHIFT_API_PRIVILEGES.read] } },
  params: z.object({ path: z.object({ source: sourceParam }) }),
  handler: async ({
    request,
    params,
    getSpaceId,
    scanJobs,
    getScanStatusStore,
  }): Promise<{ status: SourceScanStatus | null }> => ({
    status:
      (await scanJobs.latestForSource(
        getSpaceId(request),
        getScanStatusStore(request),
        params.path.source
      )) ?? null,
  }),
});

export const stopSourceScanRoute = createNightshiftInvestigationsServerRoute({
  endpoint: 'POST /internal/nightshift/sources/{source}/_scan/{scan_id}/_stop',
  options: {
    access: 'internal',
    summary: 'Stop a running scan',
    description:
      'Stops a running scan between two pages or batches: what it wrote so far stays, and its state becomes stopped. A scan that already ended is returned as it is.',
  },
  security: { authz: { requiredPrivileges: wikiWritePrivileges } },
  params: z.object({
    path: z.object({ source: sourceParam, scan_id: z.string().min(1).max(100) }),
  }),
  handler: async ({
    request,
    params,
    getSpaceId,
    scanJobs,
    getScanStatusStore,
  }): Promise<GetScanResponse> => {
    const spaceId = getSpaceId(request);
    const { source, scan_id: scanId } = params.path;
    const store = getScanStatusStore(request);
    const known = await scanJobs.getScan(spaceId, store, scanId);
    if (!known || known.source !== source) {
      throw notFound(`No ${source} scan "${scanId}".`);
    }
    const stopped = scanJobs.stop(spaceId, scanId);
    if (stopped) {
      return { status: stopped };
    }
    if (known.state === 'running') {
      // Saved as running with a live heartbeat, but not run by this Kibana node.
      throw conflict('This scan runs on another Kibana node. Try again in a moment.');
    }
    return { status: known };
  },
});

export const listScansRoute = createNightshiftInvestigationsServerRoute({
  endpoint: 'GET /internal/nightshift/scans',
  options: {
    access: 'internal',
    summary: 'Scans of every connected source',
    description:
      'Returns the latest scan of every connector in this space with its earlier scans, and whether any is running or failed recently.',
  },
  security: { authz: { requiredPrivileges: [NIGHTSHIFT_API_PRIVILEGES.read] } },
  handler: async ({
    request,
    getSpaceId,
    scanJobs,
    getScanStatusStore,
  }): Promise<ListScansResponse> => scanJobs.list(getSpaceId(request), getScanStatusStore(request)),
});

export const scanFeedRoute = createNightshiftInvestigationsServerRoute({
  endpoint: 'GET /internal/nightshift/scans/_feed',
  options: {
    access: 'internal',
    summary: 'What running scans added since a cursor',
    description:
      'Returns the teams, services, incidents and wiki entries the given scans added since the cursor, the same record merged into one node across scans and sources, with a cursor to pass back. Kept in memory while a scan runs and shortly after; empty after a restart.',
  },
  security: { authz: { requiredPrivileges: [NIGHTSHIFT_API_PRIVILEGES.read] } },
  params: z.object({
    query: z.object({
      scan_ids: z.string().min(1).max(1000),
      since: z.string().max(20).optional(),
      limit: z.coerce.number().int().min(1).max(SCAN_FEED_PAGE_SIZE).optional(),
    }),
  }),
  handler: async ({
    request,
    params,
    getSpaceId,
    scanJobs,
    getScanStatusStore,
  }): Promise<ScanFeedResponse> => {
    const scanIds = [
      ...new Set(
        params.query.scan_ids
          .split(',')
          .map((id) => id.trim())
          .filter(Boolean)
      ),
    ].slice(0, 10);
    if (scanIds.length === 0) {
      throw badRequest('Pass at least one scan id in scan_ids.');
    }
    return scanJobs.readFeed({
      spaceId: getSpaceId(request),
      store: getScanStatusStore(request),
      scanIds,
      since: params.query.since,
      limit: params.query.limit,
    });
  },
});

export const getScanRoute = createNightshiftInvestigationsServerRoute({
  endpoint: 'GET /internal/nightshift/scans/{scan_id}',
  options: {
    access: 'internal',
    summary: 'One scan',
    description: 'Returns one scan of this space with what it found, by kind.',
  },
  security: { authz: { requiredPrivileges: [NIGHTSHIFT_API_PRIVILEGES.read] } },
  params: z.object({ path: z.object({ scan_id: z.string().min(1).max(100) }) }),
  handler: async ({
    request,
    params,
    getSpaceId,
    scanJobs,
    getScanStatusStore,
  }): Promise<GetScanResponse> => {
    const status = await scanJobs.getScan(
      getSpaceId(request),
      getScanStatusStore(request),
      params.path.scan_id
    );
    if (!status) {
      throw notFound(`No scan "${params.path.scan_id}".`);
    }
    return { status };
  },
});

export const sourceScanRoutes = {
  ...startSourceScanRoute,
  ...getSourceScanRoute,
  ...stopSourceScanRoute,
  ...listScansRoute,
  ...scanFeedRoute,
  ...getScanRoute,
};
