/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { badRequest } from '@hapi/boom';
import type { KibanaRequest } from '@kbn/core/server';
import type { SandboxConnector } from '../../common/sandbox_connectors';
import { createNativeConnectorExecute } from '../lib/native_connector_execute';
import type { NightshiftInvestigationsRouteHandlerResources } from './types';

const HTTP_CONNECTOR_TYPE_ID = '.http';

export interface ImportSource {
  /** "PagerDuty" or "Rootly", for error messages. */
  service: string;
  /** The service's own connector type, e.g. `.rootly`. */
  nativeTypeId: string;
  /** Where a native connector's requests go: its credentials are bound to this host. */
  nativeBaseUrl: string;
  /** An HTTP connector whose id or name matches is also accepted. */
  httpNamePattern: RegExp;
}

/**
 * Picks the connector an import reads through, and returns how to run a request with it: the
 * requested one, else the service's own connector type, else an HTTP connector named after it.
 */
export const resolveImportConnector = async ({
  source,
  request,
  requestedId,
  listSandboxConnectors,
  executeConnector,
  getConnectorSandboxCredentials,
  nativeTimeoutMs,
}: {
  source: ImportSource;
  request: KibanaRequest;
  requestedId?: string;
  /** Per-request timeout of a native connector's calls; the default suits a scan. */
  nativeTimeoutMs?: number;
} & Pick<
  NightshiftInvestigationsRouteHandlerResources,
  'listSandboxConnectors' | 'executeConnector' | 'getConnectorSandboxCredentials'
>): Promise<{
  connector: SandboxConnector;
  execute: (call: {
    method: 'GET';
    path: string;
    query?: Record<string, string | number>;
    headers: Record<string, string>;
  }) => ReturnType<NightshiftInvestigationsRouteHandlerResources['executeConnector']>;
}> => {
  const connectors = await listSandboxConnectors(request);
  const isHttpForService = ({ id, name, connector_type_id: type }: SandboxConnector) =>
    type === HTTP_CONNECTOR_TYPE_ID &&
    (source.httpNamePattern.test(id) || source.httpNamePattern.test(name));
  const connector = requestedId
    ? connectors.find(({ id }) => id === requestedId)
    : (connectors.find(({ connector_type_id: type }) => type === source.nativeTypeId) ??
      connectors.find(isHttpForService));
  if (!connector) {
    throw badRequest(
      requestedId
        ? `Connector "${requestedId}" was not found, or it is not a ${source.service} connector you can use.`
        : `No ${source.service} connector was found. Create one, or pass connector_id.`
    );
  }
  if (connector.connector_type_id === source.nativeTypeId) {
    return {
      connector,
      execute: createNativeConnectorExecute({
        baseUrl: source.nativeBaseUrl,
        timeoutMs: nativeTimeoutMs,
        getCredentials: () => getConnectorSandboxCredentials(request, connector.id),
      }),
    };
  }
  if (connector.connector_type_id !== HTTP_CONNECTOR_TYPE_ID) {
    throw badRequest(
      `Connector "${connector.id}" is neither a ${source.service} nor an HTTP connector.`
    );
  }
  return { connector, execute: (call) => executeConnector(request, connector.id, call) };
};
