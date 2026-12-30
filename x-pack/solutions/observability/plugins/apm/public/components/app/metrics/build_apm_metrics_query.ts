/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { APMIndices } from '@kbn/apm-sources-access-plugin/common/config_schema';
import type { DataView } from '@kbn/data-views-plugin/common';
import { buildMetricsEsqlQuery, type MetricsEsqlCondition } from '@kbn/observability-plugin/public';
import {
  ENVIRONMENT_ALL,
  ENVIRONMENT_NOT_DEFINED,
} from '../../../../common/environment_filter_values';
import { ENVIRONMENT_FIELDS } from '../../../../common/utils/environment_query';

export function buildApmMetricsQuery({
  apmIndices,
  dataView,
  environment,
  kuery,
  conditions = [],
}: {
  apmIndices?: APMIndices;
  dataView?: DataView;
  environment?: string;
  kuery?: string;
  conditions?: readonly MetricsEsqlCondition[];
}): string | undefined {
  const indexPattern = apmIndices?.metric;
  if (!indexPattern) {
    return undefined;
  }

  const environmentFields = dataView
    ? ENVIRONMENT_FIELDS.filter((field) => dataView.getFieldByName(field))
    : [];
  const metricsConditions: MetricsEsqlCondition[] = [...conditions];

  if (environment && environment !== ENVIRONMENT_ALL.value && environmentFields.length > 0) {
    metricsConditions.push(
      environment === ENVIRONMENT_NOT_DEFINED.value
        ? {
            type: 'or',
            conditions: [
              {
                type: 'equals',
                fields: environmentFields,
                value: ENVIRONMENT_NOT_DEFINED.value,
              },
              {
                type: 'missing',
                fields: environmentFields,
              },
            ],
          }
        : {
            type: 'equals',
            fields: environmentFields,
            value: environment,
          }
    );
  }

  return buildMetricsEsqlQuery({
    indexPattern,
    conditions: metricsConditions,
    kql: kuery,
  });
}
