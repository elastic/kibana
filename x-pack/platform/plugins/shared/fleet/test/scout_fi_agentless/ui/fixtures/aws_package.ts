/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KbnClient } from '@kbn/scout';
import { expect } from '@kbn/scout/ui';

/**
 * How long a suite waits for the preconfigured `aws` package before its first test. On a loaded
 * CI host Fleet's Elasticsearch calls can time out for minutes while the package installs.
 */
export const AWS_PACKAGE_READY_TIMEOUT_MS = 240_000;

interface AwsPackageInfo {
  item: { version: string; status?: string; var_groups?: unknown[] };
}

/**
 * Waits until the `aws` package the server config preinstalls is installed with its var groups,
 * so the add and edit pages render its Setup Access selector. Returns the installed version.
 * Call from `beforeAll` after raising its timeout to AWS_PACKAGE_READY_TIMEOUT_MS.
 */
export async function waitForAwsPackage(kbnClient: KbnClient): Promise<string> {
  let version = '';
  await expect
    .poll(
      async () => {
        const { data } = await kbnClient.request<AwsPackageInfo>({
          method: 'GET',
          // `full` reads the package archive, where the var groups are.
          path: '/api/fleet/epm/packages/aws',
          query: { full: true },
        });
        version = data.item.version;
        return data.item.status === 'installed' && (data.item.var_groups?.length ?? 0) > 0;
      },
      { timeout: AWS_PACKAGE_READY_TIMEOUT_MS - 10_000, intervals: [1_000, 2_000, 5_000] }
    )
    .toBe(true);
  return version;
}
