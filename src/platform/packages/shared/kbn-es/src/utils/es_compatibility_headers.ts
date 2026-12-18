/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Client } from '@elastic/elasticsearch';
import { version as esClientVersion } from '@elastic/elasticsearch/package.json';

const getMajor = (version: string): number => Number.parseInt(version.split('.')[0], 10);

/**
 * Returns the REST compatibility headers the bundled client needs for an Elasticsearch node of an older major version.
 */
export const getEsCompatibilityHeaders = (
  esVersion: string,
  clientVersion: string = esClientVersion
): Record<string, string> | undefined => {
  const esMajor = getMajor(esVersion);

  if (Number.isNaN(esMajor) || esMajor >= getMajor(clientVersion)) {
    return undefined;
  }

  // An older node rejects every request with a body that asks for the client's newer major.
  const mediaType = `application/vnd.elasticsearch+json; compatible-with=${esMajor}`;
  return { accept: mediaType, 'content-type': mediaType };
};

/**
 * Returns a client that can send requests with a body to the node it is connected to, also when that node is one major behind.
 */
export const withEsCompatibilityHeaders = async (client: Client): Promise<Client> => {
  const { version } = await client.info();

  // Serverless reports a fixed 8.x version number and accepts the client's own major.
  if (version.build_flavor === 'serverless') {
    return client;
  }

  const headers = getEsCompatibilityHeaders(version.number);
  return headers ? client.child({ headers }) : client;
};
