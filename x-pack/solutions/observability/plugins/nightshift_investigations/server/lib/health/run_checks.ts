/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ServerHealthArea, HealthCheck, NightshiftHealth } from '../../../common/health';
import { getWorstHealthStatus } from '../../../common/health';
import { getHealthUnverifiedMessage } from '../../routes/error_messages';

export const runHealthChecks = async (
  checks: Record<ServerHealthArea, () => Promise<HealthCheck[]>>
): Promise<NightshiftHealth> => {
  const results = await Promise.all(
    (Object.entries(checks) as Array<[ServerHealthArea, () => Promise<HealthCheck[]>]>).map(
      ([area, run]) =>
        run().catch(
          (): HealthCheck[] => [
            {
              area,
              status: 'unverified',
              item: area,
              reason: getHealthUnverifiedMessage(),
              fix: 'none',
            },
          ]
        )
    )
  );
  const all = results.flat();
  return { status: getWorstHealthStatus(all), checks: all };
};
