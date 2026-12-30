/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { APMIndices } from '@kbn/apm-sources-access-plugin/common/config_schema';
import type { DataView } from '@kbn/data-views-plugin/common';
import {
  ENVIRONMENT_ALL,
  ENVIRONMENT_NOT_DEFINED,
} from '../../../../common/environment_filter_values';
import { buildApmMetricsQuery } from './build_apm_metrics_query';

const apmIndices = { metric: 'metrics-apm*' } as APMIndices;
const dataView = {
  getFieldByName: jest.fn((field: string) => ({ name: field })),
} as unknown as DataView;

describe('buildApmMetricsQuery', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('returns undefined until the metric index pattern is available', () => {
    expect(
      buildApmMetricsQuery({
        apmIndices: {} as APMIndices,
        dataView,
      })
    ).toBeUndefined();
  });

  it('combines entity, service group, environment, and search-bar filters', () => {
    expect(
      buildApmMetricsQuery({
        apmIndices,
        dataView,
        environment: 'production',
        conditions: [
          {
            type: 'kql',
            value: 'service.language.name: nodejs',
          },
        ],
        kuery: 'service.name: checkout',
      })
    ).toBe(`TS metrics-apm*
| WHERE KQL("service.language.name: nodejs") AND (\`service.environment\` == "production" OR \`resource.attributes.deployment.environment.name\` == "production") AND KQL("service.name: checkout")`);
  });

  it('includes missing environment fields for the not-defined environment', () => {
    expect(
      buildApmMetricsQuery({
        apmIndices,
        dataView,
        environment: ENVIRONMENT_NOT_DEFINED.value,
      })
    ).toBe(`TS metrics-apm*
| WHERE ((\`service.environment\` == "ENVIRONMENT_NOT_DEFINED" OR \`resource.attributes.deployment.environment.name\` == "ENVIRONMENT_NOT_DEFINED") OR (\`service.environment\` IS NULL AND \`resource.attributes.deployment.environment.name\` IS NULL))`);
  });

  it('does not add an environment condition for all environments', () => {
    expect(
      buildApmMetricsQuery({
        apmIndices,
        dataView,
        environment: ENVIRONMENT_ALL.value,
      })
    ).toBe('TS metrics-apm*');
  });
});
