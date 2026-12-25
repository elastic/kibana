/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { readFile } from 'fs/promises';
import Path from 'path';

import pRetry from 'p-retry';
import { uniq } from 'lodash';
import semverGte from 'semver/functions/gte';
import semverGt from 'semver/functions/gt';
import semverCompareBuild from 'semver/functions/compare-build';
import semverLt from 'semver/functions/lt';
import semverParse from 'semver/functions/parse';

import { REPO_ROOT } from '@kbn/repo-info';

import { differsOnlyInPatch } from '../../../common/services';

import { DEFAULT_PRODUCT_VERSIONS_TIMEOUT_MS } from '../../config';

import { appContextService } from '..';

const MINIMUM_SUPPORTED_VERSION = '7.17.0';
const AGENT_VERSION_BUILD_FILE =
  'x-pack/platform/plugins/shared/fleet/target/agent_versions_list.json';

// Endpoint maintained by the web-team and hosted on the elastic website
const PRODUCT_VERSIONS_URL = 'https://www.elastic.co/api/product_versions';

// Cache available versions in memory for 1 hour
const CACHE_DURATION = 1000 * 60 * 60;
let CACHED_AVAILABLE_VERSIONS: string[] | undefined;
let LAST_FETCHED: number | undefined;

/**
 * Fetch the latest available version of Elastic Agent that is compatible with the current Kibana version.
 *
 * e.g. if the current Kibana version is 8.12.0, and there is an 8.12.2 patch release of agent available,
 * this function will return "8.12.2".
 */
export const getLatestAvailableAgentVersion = async ({
  includeCurrentVersion = false,
  ignoreCache = false,
}: {
  includeCurrentVersion?: boolean;
  ignoreCache?: boolean;
} = {}): Promise<string> => {
  const kibanaVersion = appContextService.getKibanaVersion();

  let latestCompatibleVersion;

  const versions = await getAvailableVersions({ includeCurrentVersion, ignoreCache });
  versions.sort(semverCompareBuild).reverse();

  if (versions && versions.length > 0 && versions.indexOf(kibanaVersion) !== 0) {
    latestCompatibleVersion =
      versions.find((version) => {
        return semverLt(version, kibanaVersion) || differsOnlyInPatch(version, kibanaVersion);
      }) || versions[0];
  } else {
    latestCompatibleVersion = kibanaVersion;
  }

  return latestCompatibleVersion;
};

export const getLatestAgentAvailableDockerImageVersion = async ({
  includeCurrentVersion = false,
  ignoreCache = false,
}: {
  includeCurrentVersion?: boolean;
  ignoreCache?: boolean;
} = {}): Promise<string> => {
  const fullVersion = await getLatestAvailableAgentVersion({ includeCurrentVersion, ignoreCache });
  return fullVersion.replace('+', '.');
};

export const getAvailableVersions = async ({
  includeCurrentVersion,
  ignoreCache = false, // This is only here to allow us to ignore the cache in tests
}: {
  includeCurrentVersion?: boolean;
  ignoreCache?: boolean;
} = {}): Promise<string[]> => {
  const logger = appContextService.getLogger();

  if (LAST_FETCHED && !ignoreCache) {
    const msSinceLastFetched = Date.now() - (LAST_FETCHED || 0);

    if (msSinceLastFetched < CACHE_DURATION && CACHED_AVAILABLE_VERSIONS !== undefined) {
      logger.debug(`Cache is valid, returning cached available versions`);

      return CACHED_AVAILABLE_VERSIONS;
    }

    logger.debug('Cache has expired, fetching available versions from disk + API');
  }

  const config = appContextService.getConfig();
  const kibanaVersion = appContextService.getKibanaVersion();

  let availableVersions: string[] = [];

  // First, grab available versions from the static file that's placed on disk at build time
  try {
    const file = await readFile(Path.join(REPO_ROOT, AGENT_VERSION_BUILD_FILE), 'utf-8');
    const data: string[] = JSON.parse(file);

    availableVersions = [...availableVersions, ...data];
  } catch (error) {
    // If we can't read from the file, the error is non-blocking. We'll try to source data from the
    // product versions API later.
    logger.debug(`Error reading file ${AGENT_VERSION_BUILD_FILE}: ${error.message}`);
  }

  // Next, fetch from the product versions API. This API call is aggressively cached, so we won't
  // fetch from the live API more than `TIME_BETWEEN_FETCHES` milliseconds.
  const apiVersions = await fetchAgentVersionsFromApi();

  // Take each version and compare to our `MINIMUM_SUPPORTED_VERSION`, also only get the version <= to the current cluster version (inclusive of patches) - we
  // only want support versions in the final result. We'll also sort by newest version first.
  availableVersions = uniq(
    [...availableVersions, ...apiVersions]
      .filter((v: any) => {
        const parsedVersion = semverParse(v);
        if (
          parsedVersion?.prerelease?.length &&
          !parsedVersion.prerelease.some(
            (prerelease) => typeof prerelease === 'string' && prerelease.includes('+build')
          )
        ) {
          return false;
        }
        return (
          semverGte(v, MINIMUM_SUPPORTED_VERSION) &&
          (!semverGt(v, kibanaVersion) || differsOnlyInPatch(v, kibanaVersion))
        );
      })
      .sort((a: any, b: any) => (semverGt(a, b) ? -1 : 1))
  );

  // if api versions are empty (air gapped or API not available), we add current kibana version, as the build file might not contain the latest released version
  if (
    includeCurrentVersion ||
    (apiVersions.length === 0 && !config?.internal?.onlyAllowAgentUpgradeToKnownVersions)
  ) {
    availableVersions = uniq([kibanaVersion, ...availableVersions]);
  }

  // Allow upgrading to the current stack version if this override flag is provided via `kibana.yml`.
  // This is useful for development purposes.
  if (availableVersions.length === 0 && !config?.internal?.onlyAllowAgentUpgradeToKnownVersions) {
    availableVersions = [kibanaVersion];
  }

  // Don't prime the cache in tests
  if (!ignoreCache) {
    CACHED_AVAILABLE_VERSIONS = availableVersions;
    LAST_FETCHED = Date.now();
  }

  return availableVersions;
};

async function fetchAgentVersionsFromApi() {
  // If the airgapped flag is set, do not attempt to reach out to the product versions API
  if (appContextService.getConfig()?.isAirGapped) {
    return [];
  }

  const logger = appContextService.getLogger();
  const timeoutMs =
    appContextService.getConfig()?.productVersionsApiTimeoutMs ??
    DEFAULT_PRODUCT_VERSIONS_TIMEOUT_MS;

  const options = {
    headers: {
      'Content-Type': 'application/json',
    },
  };

  // Use a fresh AbortController per attempt so a timed-out request doesn't carry its
  // already-aborted signal into the retry. `fetch` resolves as soon as the response headers
  // arrive, so the body is read here too — clearing the timer any earlier would leave the
  // body read unbounded, and a stalled body would hang every caller indefinitely.
  const fetchWithTimeout = async () => {
    const controller = new AbortController();
    const timeoutHandle = setTimeout(() => controller.abort(), timeoutMs);
    // `unref` so a pending timer can't keep the Node.js event loop alive (e.g. during shutdown).
    if (timeoutHandle.unref) {
      timeoutHandle.unref();
    }
    try {
      const response = await fetch(PRODUCT_VERSIONS_URL, {
        ...options,
        signal: controller.signal,
      }).catch((error) => {
        // p-retry doesn't retry TypeErrors, which is what fetch rejects with on network failures
        if (error instanceof TypeError) {
          throw new Error(`Request to ${PRODUCT_VERSIONS_URL} failed: ${error.message}`, {
            cause: error,
          });
        }
        throw error;
      });
      return { status: response.status, rawBody: await response.text() };
    } finally {
      clearTimeout(timeoutHandle);
    }
  };

  try {
    const { status, rawBody } = await pRetry(fetchWithTimeout, { retries: 1 });

    // We need to handle non-200 responses gracefully here to support airgapped environments where
    // Kibana doesn't have internet access to query this API
    if (status >= 400) {
      logger.debug(`Status code ${status} received from versions API: ${rawBody}`);
      return [];
    }

    const jsonBody = JSON.parse(rawBody);

    const versions: string[] = (jsonBody.length ? jsonBody[0] : [])
      .filter((item: any) => item?.title?.includes('Elastic Agent'))
      .map((item: any) => item?.version_number);

    return versions;
  } catch (error) {
    if (error.name === 'TimeoutError' || error.name === 'AbortError') {
      logger.warn(
        `Timed out fetching available agent versions from ${PRODUCT_VERSIONS_URL} after ${timeoutMs}ms. ` +
          `If this Kibana instance cannot reach the product versions API, set xpack.fleet.isAirGapped: true ` +
          `or increase xpack.fleet.productVersionsApiTimeoutMs.`
      );
      return [];
    }
    logger.debug(`Error fetching available versions from API: ${error.message}`);
    return [];
  }
}
