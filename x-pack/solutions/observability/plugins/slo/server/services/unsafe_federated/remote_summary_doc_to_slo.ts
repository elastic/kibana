/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/logging';
import type { Indicator } from '@kbn/slo-schema';
import { indicatorSchema, sloDefinitionSchema } from '@kbn/slo-schema';
import { assertNever } from '@kbn/std';
import { stringifyZodError } from '@kbn/zod-helpers';
import type { SLODefinition } from '../../domain/models';
import type { EsSummaryDocument } from '../summary_transform_generator/helpers/create_temp_summary';

export function fromRemoteSummaryDocumentToSloDefinition(
  summaryDoc: EsSummaryDocument,
  logger: Logger
): SLODefinition | undefined {
  const res = sloDefinitionSchema.safeParse({
    id: summaryDoc.slo.id,
    name: summaryDoc.slo.name,
    description: summaryDoc.slo.description,
    indicator: getIndicator(summaryDoc, logger),
    timeWindow: summaryDoc.slo.timeWindow,
    budgetingMethod: summaryDoc.slo.budgetingMethod,
    objective: {
      target: summaryDoc.slo.objective.target,
      timesliceTarget: summaryDoc.slo.objective.timesliceTarget ?? undefined,
      timesliceWindow: summaryDoc.slo.objective.timesliceWindow ?? undefined,
    },
    settings: {
      syncDelay: '1m',
      frequency: '1m',
      // added in 8.15.0
      preventInitialBackfill: false,
      // added in 9.5.0
      preventCrossProjectSearch: false,
    },
    revision: summaryDoc.slo.revision,
    enabled: true,
    tags: summaryDoc.slo.tags,
    createdAt: summaryDoc.slo.createdAt ?? '2024-01-01T00:00:00.000Z', // fallback prior 8.14
    updatedAt: summaryDoc.slo.updatedAt ?? '2024-01-01T00:00:00.000Z', // fallback prior 8.14
    groupBy: summaryDoc.slo.groupBy,
    version: 1,
    createdBy: summaryDoc.slo.createdBy,
    updatedBy: summaryDoc.slo.updatedBy,
  });

  if (!res.success) {
    logger.debug(`Invalid remote stored summary SLO with ID [${summaryDoc.slo.id}]`);
    logger.debug(stringifyZodError(res.error));

    return undefined;
  }

  return res.data;
}

/**
 * Temporary documents priors to 8.14 don't have indicator.params, therefore we need to fallback to a dummy
 */
function getIndicator(summaryDoc: EsSummaryDocument, logger: Logger): Indicator {
  const res = indicatorSchema.safeParse(summaryDoc.slo.indicator);

  if (!res.success) {
    logger.debug(
      `Invalid indicator from remote summary SLO ID [${summaryDoc.slo.id}] - Fallback on dummy indicator`
    );
    logger.debug(stringifyZodError(res.error));

    return getDummyIndicator(summaryDoc);
  }

  return res.data;
}

function getDummyIndicator(summaryDoc: EsSummaryDocument): Indicator {
  const indicatorType = summaryDoc.slo.indicator.type;
  let indicator: Indicator;
  switch (indicatorType) {
    case 'sli.kql.custom':
      indicator = {
        type: indicatorType,
        params: {
          index: '',
          good: '',
          total: '',
          timestampField: '',
        },
      };
      break;
    case 'sli.esql.custom':
      indicator = {
        type: indicatorType,
        params: {
          query: '',
          good: '',
          total: '',
          timestampField: '',
        },
      };
      break;
    case 'sli.apm.transactionDuration':
      indicator = {
        type: indicatorType,
        params: {
          environment: '',
          service: '',
          transactionType: '',
          transactionName: '',
          threshold: 0,
          index: '',
        },
      };
      break;
    case 'sli.apm.transactionErrorRate':
      indicator = {
        type: indicatorType,
        params: {
          environment: '',
          service: '',
          transactionType: '',
          transactionName: '',
          index: '',
        },
      };
      break;
    case 'sli.metric.custom':
      indicator = {
        type: indicatorType,
        params: {
          index: '',
          good: { metrics: [{ name: '', aggregation: 'sum', field: '' }], equation: '' },
          total: { metrics: [{ name: '', aggregation: 'sum', field: '' }], equation: '' },
          timestampField: '',
        },
      };
      break;
    case 'sli.metric.timeslice':
      indicator = {
        type: indicatorType,
        params: {
          index: '',
          metric: {
            metrics: [],
            equation: '',
            threshold: 0,
            comparator: 'GT',
          },
          timestampField: '',
        },
      };
      break;
    case 'sli.histogram.custom':
      indicator = {
        type: indicatorType,
        params: {
          index: '',
          timestampField: '',
          good: { field: '', aggregation: 'value_count' },
          total: { field: '', aggregation: 'value_count' },
        },
      };
      break;
    case 'sli.synthetics.availability':
      indicator = {
        type: indicatorType,
        params: {
          projects: [],
          tags: [],
          monitorIds: [
            {
              value: '*',
              label: 'All',
            },
          ],
          index: 'synthetics-*',
          filter: '',
        },
      };
      break;
    default:
      assertNever(indicatorType);
  }

  return indicator;
}
