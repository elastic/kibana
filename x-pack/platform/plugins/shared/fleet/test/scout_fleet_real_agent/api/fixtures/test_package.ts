/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import execa from 'execa';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import type { EsClient } from '@kbn/scout';

const API_VERSION_HEADER = { 'elastic-api-version': '2023-10-31' };
const UPLOAD_ATTEMPTS = 5;
const UPLOAD_RETRY_DELAY_MS = 5000;

// The test packages of the Fleet API integration tests. Some are copies of packages of the registry
// with an agent version condition added, which the packages of the registry do not have (yet).
const TEST_PACKAGES_DIR = path.resolve(
  __dirname,
  '../../../../../../../test/fleet_api_integration/apis/fixtures/test_packages'
);

interface KbnClientLike {
  request: <T>(options: {
    method: string;
    path: string;
    headers?: Record<string, string>;
    body?: unknown;
  }) => Promise<{ data: T }>;
}

export interface UploadedTestPackage {
  name: string;
  version: string;
  /**
   * Uninstalls the package and deletes the data streams its agents created, which Fleet keeps: an
   * upload of the package refuses data streams of its datasets that it does not own. The package
   * policies of the package have to be deleted and the agents stopped first.
   */
  uninstall: (esClient: EsClient) => Promise<void>;
}

/**
 * Uploads a package of the Fleet API integration tests, so a test can use its agent version
 * conditions. A package cannot be uploaded under the name of a package of the registry, so it gets
 * the prefix `scout_`.
 */
export const uploadTestPackage = async (
  kbnClient: KbnClientLike,
  packageName: string,
  packageVersion: string
): Promise<UploadedTestPackage> => {
  const uploadName = `scout_${packageName}`;
  const workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'scout-fleet-package-'));
  try {
    const packageDir = path.join(workDir, `${uploadName}-${packageVersion}`);
    await fs.cp(path.join(TEST_PACKAGES_DIR, packageName, packageVersion), packageDir, {
      recursive: true,
    });
    const manifestPath = path.join(packageDir, 'manifest.yml');
    const manifest = await fs.readFile(manifestPath, 'utf8');
    await fs.writeFile(manifestPath, manifest.replace(/^name:.*$/m, `name: ${uploadName}`));

    const { stdout: archive } = await execa(
      'tar',
      ['-czf', '-', '-C', workDir, `${uploadName}-${packageVersion}`],
      { encoding: null }
    );

    // Fleet accepts one upload every 10 seconds: retry while it answers with too many requests
    for (let attempt = 1; ; attempt++) {
      try {
        await kbnClient.request({
          method: 'POST',
          path: '/api/fleet/epm/packages',
          headers: { ...API_VERSION_HEADER, 'content-type': 'application/gzip' },
          body: archive,
        });
        break;
      } catch (error) {
        const isTooManyRequests =
          (error as { status?: number }).status === 429 ||
          String(error).includes('Too many requests');
        if (attempt >= UPLOAD_ATTEMPTS || !isTooManyRequests) {
          throw error;
        }
        await new Promise((resolve) => setTimeout(resolve, UPLOAD_RETRY_DELAY_MS));
      }
    }
  } finally {
    await fs.rm(workDir, { recursive: true, force: true });
  }

  return {
    name: uploadName,
    version: packageVersion,
    uninstall: async (esClient: EsClient) => {
      try {
        await kbnClient.request({
          method: 'DELETE',
          path: `/api/fleet/epm/packages/${uploadName}/${packageVersion}`,
          headers: API_VERSION_HEADER,
          body: { force: true },
        });
      } finally {
        // deleted by name: a wildcard delete is refused by `action.destructive_requires_name`
        const { data_streams: dataStreams } = await esClient.indices.getDataStream({
          name: `*-${uploadName}.*`,
          expand_wildcards: 'all',
        });
        if (dataStreams.length > 0) {
          await esClient.indices.deleteDataStream({ name: dataStreams.map(({ name }) => name) });
        }
      }
    },
  };
};
