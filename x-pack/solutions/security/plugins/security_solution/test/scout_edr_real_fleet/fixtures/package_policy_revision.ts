/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { GetOnePackagePolicyResponse } from '@kbn/fleet-plugin/common';
import { API_VERSIONS, packagePolicyRouteService } from '@kbn/fleet-plugin/common';
import type { KbnClient } from '@kbn/scout-security';

/**
 * `edr_real_fleet` sets `packagerTaskInterval` to 5s. The host then has to
 * check in and report the applied revision.
 */
export const PACKAGER_INTERVAL_MS = 5_000;
/** Three packager ticks with no change, so a bump already queued by enrollment is not the write. */
const STABLE_REVISION_MS = 15_000;
const SETTLE_TIMEOUT_MS = 60_000;

/** Returns the endpoint package policy revision once `read` reports the same value for three packager ticks. */
export const waitForStablePackagePolicyRevision = async (
  read: () => Promise<number>
): Promise<number> => {
  let current = await read();
  let stableSince = Date.now();
  const deadline = Date.now() + SETTLE_TIMEOUT_MS;

  while (Date.now() < deadline) {
    await new Promise((resolve) => {
      setTimeout(resolve, PACKAGER_INTERVAL_MS);
    });
    const next = await read();
    if (next !== current) {
      current = next;
      stableSince = Date.now();
    } else if (Date.now() - stableSince >= STABLE_REVISION_MS) {
      return current;
    }
  }

  throw new Error(`endpoint package policy revision did not settle at ${current}`);
};

/** Reads the current revision of the package policy `packagePolicyId` through Fleet. */
export const readPackagePolicyRevision = async (
  kbnClient: KbnClient,
  packagePolicyId: string
): Promise<number> => {
  const { data } = await kbnClient.request<GetOnePackagePolicyResponse>({
    method: 'GET',
    path: packagePolicyRouteService.getInfoPath(packagePolicyId),
    headers: { 'elastic-api-version': API_VERSIONS.public.v1 },
    retries: 0,
  });
  return data.item.revision;
};
