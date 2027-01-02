/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ScoutTestConfig } from '../types';
import { fetchJson, joinUrl } from './stack_http';

export interface StackIdentity {
  kibanaVersion: string;
  esVersion: string;
  esClusterUuid: string;
}

interface KibanaStatusResponse {
  version: { number: string };
}

interface EsInfoResponse {
  cluster_uuid: string;
  version: { number: string };
}

const getJson = async <T>(url: string, auth: ScoutTestConfig['auth']): Promise<T> => {
  const { httpStatus, body } = await fetchJson<T>(url, auth);
  if (httpStatus < 200 || httpStatus >= 300) {
    throw new Error(`GET ${url} failed with status ${httpStatus}`);
  }
  return body;
};

export interface ReadStackIdentityOptions {
  /** The Kibana version when a status response already gave it. Kibana is then not asked again. */
  kibanaVersion?: string;
}

const readKibanaVersion = async ({ hosts, auth }: ScoutTestConfig): Promise<string> => {
  const { version } = await getJson<KibanaStatusResponse>(
    joinUrl(hosts.kibana, '/api/status'),
    auth
  );
  return version.number;
};

/** Reads from the running stack which versions it runs and which Elasticsearch cluster it is. */
export const readStackIdentity = async (
  testConfig: ScoutTestConfig,
  { kibanaVersion: knownKibanaVersion }: ReadStackIdentityOptions = {}
): Promise<StackIdentity> => {
  const { hosts, auth } = testConfig;
  const [kibanaVersion, info] = await Promise.all([
    knownKibanaVersion ?? readKibanaVersion(testConfig),
    getJson<EsInfoResponse>(joinUrl(hosts.elasticsearch, '/'), auth),
  ]);

  return {
    kibanaVersion,
    esVersion: info.version.number,
    esClusterUuid: info.cluster_uuid,
  };
};

/**
 * Throws unless the stack after the restart is a newer version on the same Elasticsearch cluster.
 * Scenarios do not check this themselves.
 */
export const assertUpgradeHappened = (before: StackIdentity, after: StackIdentity): void => {
  if (after.esClusterUuid !== before.esClusterUuid) {
    throw new Error(
      `Not the same Elasticsearch cluster after the upgrade (before ${before.esClusterUuid}, after ${after.esClusterUuid}). The new version did not start on the data of the old one.`
    );
  }
  if (after.kibanaVersion === before.kibanaVersion) {
    throw new Error(`Kibana is still on ${before.kibanaVersion} after the upgrade`);
  }
  if (after.esVersion === before.esVersion) {
    throw new Error(`Elasticsearch is still on ${before.esVersion} after the upgrade`);
  }
};
