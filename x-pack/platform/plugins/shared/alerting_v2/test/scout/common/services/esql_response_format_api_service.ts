/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KbnClient, ScoutLogger } from '@kbn/scout';
import { measurePerformanceAsync } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import { ESQL_RESPONSE_FORMAT_FEATURE_FLAG } from '../../../../common/feature_flags';
import type { EsqlResponseFormatName } from '../../../../server/lib/services/query_service/formats';
import { COMMON_HEADERS, POLL_INTERVAL_MS, POLL_TIMEOUT_MS } from '../constants';

const OVERRIDES_PATH = '/internal/feature-flags/overrides';

type OverrideValue = boolean | number | string;

interface FeatureFlagsOverridesResponse {
  runtimeOverrides: Record<string, OverrideValue>;
  evaluatedFlags: Array<{ key: string; value: unknown }>;
}

/**
 * Test-time control of the `alertingV2.esqlResponseFormat` feature flag, through
 * the superuser runtime overrides that take effect without restarting Kibana.
 */
export interface EsqlResponseFormatApiService {
  /** Overrides the flag and resolves once the server evaluates it to `format`. */
  set: (format: EsqlResponseFormatName) => Promise<void>;
  /** Restores the override in place before the first `set`, or removes it when there was none. */
  reset: () => Promise<void>;
}

export const getEsqlResponseFormatApiService = ({
  log,
  kbnClient,
}: {
  log: ScoutLogger;
  kbnClient: KbnClient;
}): EsqlResponseFormatApiService => {
  const flagPath = `${OVERRIDES_PATH}/${ESQL_RESPONSE_FORMAT_FEATURE_FLAG}`;

  /** Captured by the first `set` after a `reset`; `value` is undefined when no override existed. */
  let overrideBeforeSet: { value: OverrideValue | undefined } | undefined;

  const readOverrides = async (): Promise<FeatureFlagsOverridesResponse> => {
    const { data } = await kbnClient.request<FeatureFlagsOverridesResponse>({
      method: 'GET',
      path: OVERRIDES_PATH,
      headers: COMMON_HEADERS,
    });
    return data;
  };

  const readEvaluatedFormat = async (): Promise<unknown> => {
    const { evaluatedFlags } = await readOverrides();
    return evaluatedFlags.find(({ key }) => key === ESQL_RESPONSE_FORMAT_FEATURE_FLAG)?.value;
  };

  const putOverride = (value: OverrideValue) =>
    kbnClient.request({ method: 'PUT', path: flagPath, headers: COMMON_HEADERS, body: { value } });

  return {
    set: (format) =>
      measurePerformanceAsync(log, `esqlResponseFormat.set[${format}]`, async () => {
        if (!overrideBeforeSet) {
          const { runtimeOverrides } = await readOverrides();
          overrideBeforeSet = { value: runtimeOverrides[ESQL_RESPONSE_FORMAT_FEATURE_FLAG] };
        }

        await putOverride(format);

        // The executor reads the flag through a subscription, which re-evaluates it shortly after the write.
        await expect
          .poll(readEvaluatedFormat, {
            message: `${ESQL_RESPONSE_FORMAT_FEATURE_FLAG} should evaluate to ${format}`,
            timeout: POLL_TIMEOUT_MS,
            intervals: [POLL_INTERVAL_MS],
          })
          .toBe(format);
      }),
    reset: () =>
      measurePerformanceAsync(log, 'esqlResponseFormat.reset', async () => {
        if (!overrideBeforeSet) {
          return;
        }

        const { value } = overrideBeforeSet;
        overrideBeforeSet = undefined;

        if (value === undefined) {
          await kbnClient.request({ method: 'DELETE', path: flagPath, headers: COMMON_HEADERS });
        } else {
          await putOverride(value);
        }
      }),
  };
};
