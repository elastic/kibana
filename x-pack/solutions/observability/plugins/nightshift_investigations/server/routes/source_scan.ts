/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { badRequest, conflict, notFound } from '@hapi/boom';
import { z, lazySchema } from '@kbn/zod/v4';
import { NIGHTSHIFT_API_PRIVILEGES } from '@kbn/nightshift-shared';
import {
  DATA_SCAN_CONNECTOR_ID,
  DATA_SCAN_CONNECTOR_NAME,
  DATA_SCAN_SOURCE,
  SCAN_FEED_PAGE_SIZE,
  SCAN_SOURCES,
  type CheckSourceResponse,
  type GetScanResponse,
  type ListScansResponse,
  type ScanFeedResponse,
  type SourceScanStatus,
} from '../../common/source_scan';
import { getWikiNotEnabledMessage } from './error_messages';
import { createNightshiftInvestigationsServerRoute } from './create_server_route';
import { resolveImportConnector } from './import_connector';
import { wikiWritePrivileges } from './write_wiki_page';
import { connectorDataScanSearch, elasticsearchCheckParams } from '../data_scan/connector_search';
import { withRateLimitRetry } from '../github/rate_limit';
import { createPagerDutyClient } from '../pagerduty/pagerduty_client';
import { createRootlyClient } from '../rootly/rootly_client';
import {
  CHECK_REQUESTS,
  CHECK_TIMEOUT_MS,
  checkCredentials,
} from '../source_scan/check_credentials';
import {
  dataScanRunner,
  githubScanRunner,
  pagerDutyScanRunner,
  rootlyScanRunner,
} from '../source_scan/run_scan';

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

const ES_CONNECTOR_TYPE_ID = '.elasticsearch';
const esConnectorNotFound = (id: string) =>
  badRequest(
    `Connector "${id}" was not found, or it is not an Elasticsearch connector you can use.`
  );

const sourceParam = lazySchema(() => z.enum(SCAN_SOURCES));

export const startSourceScanRoute = createNightshiftInvestigationsServerRoute({
  endpoint: 'POST /internal/nightshift/sources/{source}/_scan',
  options: {
    access: 'internal',
    summary: 'Start the first scan of a connected source',
    description:
      'Starts the first pass over GitHub, Rootly or PagerDuty in the background and returns at once with a scan id. One scan runs per source at a time: while one is running its status is returned instead. Read its progress with GET on the same path. The source elasticsearch is the data scan: it reads services, where they run and what they call from the telemetry in this cluster, as the caller, over the last 24 hours; without connector_id it reads this cluster as the caller (once per space at a time); with the id of an External Elasticsearch connector (.elasticsearch) it runs the same searches on that remote cluster through the connector, once per connector.',
  },
  security: { authz: { requiredPrivileges: wikiWritePrivileges } },
  params: lazySchema(() =>
    z.object({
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
    })
  ),
  handler: async ({
    request,
    context,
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
    getSeenServices,
  }): Promise<{ started: boolean; status: SourceScanStatus }> => {
    if (!isWikiEnabled()) throw notFound(getWikiNotEnabledMessage());
    const { source } = params.path;
    const requested = params.body?.connector_id;
    const scanLogger = logger.get('source_scan');
    const store = getScanStatusStore(request);
    const shared = {
      ownership: ownershipClient,
      request,
      logger: scanLogger,
      // The weave after the scan links names seen in the data too (cached, a few seconds at most).
      getObservedNames: async () => (await getSeenServices(request)).map(({ name }) => name),
      // After the weave, services still without an owner are looked up in the person's GitHub.
      getGithubOwnerLookup: async () => {
        const connector = (await listSandboxConnectors(request)).find(
          ({ connector_type_id: type }) => type === '.github'
        );
        return connector
          ? {
              connectorId: connector.id,
              connectorName: connector.name,
              callTool: withRateLimitRetry((name: string, args: Record<string, unknown>) =>
                executeConnector(request, connector.id, {
                  subAction: 'callTool',
                  subActionParams: { name, arguments: args },
                })
              ),
            }
          : undefined;
      },
    };
    const getWikiStore = () => getWikiPageStore(request);

    // `data` is the local scan's own id (the client passes it back), never a connector.
    if (source === DATA_SCAN_SOURCE && requested && requested !== DATA_SCAN_CONNECTOR_ID) {
      // A remote cluster, read through the caller's connector: Actions keeps the credentials.
      const connector = (await listSandboxConnectors(request)).find(({ id }) => id === requested);
      if (!connector || connector.connector_type_id !== ES_CONNECTOR_TYPE_ID) {
        throw esConnectorNotFound(requested);
      }
      return scanJobs.start({
        spaceId: getSpaceId(request),
        source,
        connectorId: connector.id,
        connectorName: connector.name,
        store,
        run: dataScanRunner({
          ...shared,
          connectorId: connector.id,
          connectorName: connector.name,
          // Reporter shows the connector; evidence_source stays the elasticsearch brand.
          observer: connector.name,
          evidenceSource: 'elasticsearch',
          search: connectorDataScanSearch((call) => executeConnector(request, connector.id, call)),
        }),
      });
    }

    if (source === DATA_SCAN_SOURCE) {
      // No connector and no credentials: the caller's own access to the data is the limit.
      const esClient = (await context.core).elasticsearch.client.asCurrentUser;
      return scanJobs.start({
        spaceId: getSpaceId(request),
        source,
        connectorId: DATA_SCAN_CONNECTOR_ID,
        connectorName: DATA_SCAN_CONNECTOR_NAME,
        store,
        run: dataScanRunner({
          ...shared,
          connectorId: DATA_SCAN_CONNECTOR_ID,
          connectorName: DATA_SCAN_CONNECTOR_NAME,
          esClient,
        }),
      });
    }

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
          connectorName: connector.name,
          options: { orgs: params.body?.orgs },
          // GitHub's MCP endpoint rate limits a scan this size; a limited call is tried again.
          callTool: withRateLimitRetry((name, args) =>
            executeConnector(request, connector.id, {
              subAction: 'callTool',
              subActionParams: { name, arguments: args },
            })
          ),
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
              connectorName: connector.name,
              getWikiStore,
              client: createRootlyClient({ execute }),
            })
          : pagerDutyScanRunner({
              ...shared,
              connectorId: connector.id,
              connectorName: connector.name,
              getWikiStore,
              client: createPagerDutyClient({ execute }),
            }),
    });
  },
});

export const checkSourceRoute = createNightshiftInvestigationsServerRoute({
  endpoint: 'POST /internal/nightshift/sources/{source}/_check',
  options: {
    access: 'internal',
    summary: 'Check that a connector of a source can sign in',
    description:
      'Makes one small read-only request (Elasticsearch a size 0 search, PagerDuty GET /abilities, Rootly GET /teams?page[size]=1, GitHub a one-result repository search) with the connector credentials and answers ok, auth_failed (401 or 403, with a hint) or unreachable (timeout or server error: go on and scan). Never returns the credentials.',
  },
  security: { authz: { requiredPrivileges: wikiWritePrivileges } },
  params: lazySchema(() =>
    z.object({
      path: z.object({ source: sourceParam }),
      body: z.object({ connector_id: z.string().min(1).max(200) }),
    })
  ),
  handler: async ({
    request,
    params,
    isWikiEnabled,
    listSandboxConnectors,
    executeConnector,
    getConnectorSandboxCredentials,
  }): Promise<CheckSourceResponse> => {
    if (!isWikiEnabled()) throw notFound(getWikiNotEnabledMessage());
    const { source } = params.path;
    const connectorId = params.body.connector_id;
    if (source === DATA_SCAN_SOURCE) {
      if (connectorId === DATA_SCAN_CONNECTOR_ID) {
        // The local data scan has no connector: nothing to sign in to, it runs as the caller.
        return { result: 'ok' };
      }
      const connector = (await listSandboxConnectors(request)).find(({ id }) => id === connectorId);
      if (!connector || connector.connector_type_id !== ES_CONNECTOR_TYPE_ID) {
        throw esConnectorNotFound(connectorId);
      }
      return checkCredentials({
        source,
        native: true,
        execute: () => executeConnector(request, connector.id, elasticsearchCheckParams),
      });
    }

    if (source === 'github') {
      const connectors = await listSandboxConnectors(request);
      const connector = connectors.find(({ id }) => id === connectorId);
      if (!connector || connector.connector_type_id !== '.github') {
        throw badRequest(
          `Connector "${connectorId}" was not found, or it is not a GitHub connector you can use.`
        );
      }
      return checkCredentials({
        source,
        native: true,
        execute: () =>
          executeConnector(request, connector.id, {
            subAction: 'callTool',
            subActionParams: {
              name: CHECK_REQUESTS.github.tool,
              arguments: CHECK_REQUESTS.github.arguments,
            },
          }),
      });
    }

    const { connector, execute } = await resolveImportConnector({
      source: SOURCE_SERVICES[source],
      request,
      requestedId: connectorId,
      listSandboxConnectors,
      executeConnector,
      getConnectorSandboxCredentials,
      nativeTimeoutMs: CHECK_TIMEOUT_MS,
    });
    return checkCredentials({
      source,
      native: connector.connector_type_id === SOURCE_SERVICES[source].nativeTypeId,
      execute: () => execute(CHECK_REQUESTS[source]),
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
  params: lazySchema(() => z.object({ path: z.object({ source: sourceParam }) })),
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
  params: lazySchema(() =>
    z.object({
      path: z.object({ source: sourceParam, scan_id: z.string().min(1).max(100) }),
    })
  ),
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
  params: lazySchema(() =>
    z.object({
      query: z.object({
        scan_ids: z.string().min(1).max(1000),
        since: z.string().max(20).optional(),
        limit: z.coerce.number().int().min(1).max(SCAN_FEED_PAGE_SIZE).optional(),
      }),
    })
  ),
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
  params: lazySchema(() => z.object({ path: z.object({ scan_id: z.string().min(1).max(100) }) })),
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
  ...checkSourceRoute,
  ...getSourceScanRoute,
  ...stopSourceScanRoute,
  ...listScansRoute,
  ...scanFeedRoute,
  ...getScanRoute,
};
