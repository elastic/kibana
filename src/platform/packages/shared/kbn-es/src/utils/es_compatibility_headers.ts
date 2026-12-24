/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */
import type { Client } from '@elastic/elasticsearch';
import { SniffingTransport } from '@elastic/elasticsearch';
import { version as esClientVersion } from '@elastic/elasticsearch/package.json';
import type { ToolingLog } from '@kbn/tooling-log';

type TransportOptions = ConstructorParameters<typeof SniffingTransport>[0];
type CompatibilityHeaders = NonNullable<TransportOptions['vendoredHeaders']>;

const getMajor = (version: string): number => Number.parseInt(version.split('.')[0], 10);

/**
 * Returns the media types the bundled client has to send to an Elasticsearch node of an older major version.
 */
export const getEsCompatibilityHeaders = (
  esVersion: string,
  clientVersion: string = esClientVersion
): CompatibilityHeaders | undefined => {
  const esMajor = getMajor(esVersion);

  if (Number.isNaN(esMajor) || esMajor >= getMajor(clientVersion)) {
    return undefined;
  }

  // The same media types the client sends by default, with the major of the node instead of its own.
  // An older node rejects every request with a body that asks for the newer major.
  const jsonContentType = `application/vnd.elasticsearch+json; compatible-with=${esMajor}`;
  return {
    jsonContentType,
    ndjsonContentType: `application/vnd.elasticsearch+x-ndjson; compatible-with=${esMajor}`,
    accept: `${jsonContentType},text/plain`,
  };
};

const createCompatibleTransport = (
  vendoredHeaders: CompatibilityHeaders
): typeof SniffingTransport =>
  class CompatibleTransport extends SniffingTransport {
    constructor(options: TransportOptions) {
      super({ ...options, vendoredHeaders });
    }
  };

/**
 * Returns a client that can also send requests with a body to a node that is one major behind, and the given client otherwise.
 */
export const withEsCompatibilityHeaders = async (
  client: Client,
  log?: Pick<ToolingLog, 'warning'>
): Promise<Client> => {
  try {
    const { version } = await client.info();

    // Serverless reports a fixed 8.x version number and accepts the client's own major.
    if (version.build_flavor === 'serverless') {
      return client;
    }

    const headers = getEsCompatibilityHeaders(version.number);
    return headers ? client.child({ Transport: createCompatibleTransport(headers) }) : client;
  } catch (error) {
    // The version check is an extra. When it fails the client stays exactly as it was before.
    const reason = error instanceof Error ? error.message : String(error);
    log?.warning(
      `Could not read the Elasticsearch version, so the client keeps its default headers. ` +
        `A node of an older major rejects every request with a body (400 media_type_header_exception). Cause: ${reason}`
    );
    return client;
  }
};
