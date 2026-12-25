/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { buildMetricsEsqlQuery } from './build_metrics_esql_query';

describe('buildMetricsEsqlQuery', () => {
  it('builds entity conditions and escapes search-bar KQL', () => {
    expect(
      buildMetricsEsqlQuery({
        indexPattern: 'metrics-*',
        conditions: [
          {
            type: 'equals',
            fields: ['service.name'],
            value: 'checkout',
          },
          {
            type: 'in',
            field: 'host.name',
            values: ['host-1', 'host"2'],
          },
        ],
        kql: 'status: "500"',
      })
    ).toBe(`TS metrics-*
| WHERE \`service.name\` == "checkout" AND \`host.name\` IN ("host-1", "host\\"2") AND KQL("status: \\"500\\"")`);
  });

  it('builds nested OR and missing-field conditions', () => {
    expect(
      buildMetricsEsqlQuery({
        indexPattern: 'metrics-*',
        conditions: [
          {
            type: 'or',
            conditions: [
              {
                type: 'equals',
                fields: ['service.environment', 'deployment.environment.name'],
                value: 'production',
              },
              {
                type: 'missing',
                fields: ['service.environment', 'deployment.environment.name'],
              },
            ],
          },
        ],
      })
    ).toBe(`TS metrics-*
| WHERE ((\`service.environment\` == "production" OR \`deployment.environment.name\` == "production") OR (\`service.environment\` IS NULL AND \`deployment.environment.name\` IS NULL))`);
  });

  it('builds a source-only timeseries query when no conditions are present', () => {
    expect(buildMetricsEsqlQuery({ indexPattern: 'metrics-*' })).toBe('TS metrics-*');
  });
});
