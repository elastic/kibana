/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { evaluateKql } from '@kbn/eval-kql';
import { IF_CONDITION_MAX_LENGTH } from '@kbn/workflows';
import { lazySchema, z } from '@kbn/zod/v4';
import { significantEventFiltersSchema } from '../../../common/significant_event_filters';

export const ALERT_V2_TRIGGER_TYPE = 'alerting.alertStatusChanged';
export const ALERT_MATCH_ROWS_CONST = 'nightshift_alert_match_rows';

const alertMatchRowsSchema = lazySchema(() =>
  z
    .array(
      z.object({
        condition: z.string().min(1).max(IF_CONDITION_MAX_LENGTH),
        filters: significantEventFiltersSchema.optional(),
      })
    )
    .min(1)
    .max(100)
);

/** Evaluates each row's alert condition together with its own significant-event filters. */
export const matchesAlertRows = (
  rows: unknown,
  event: unknown,
  significantEventData: Record<string, unknown> | undefined
): boolean =>
  alertMatchRowsSchema.parse(rows).some(({ condition, filters }) => {
    if (!evaluateKql(condition, { event })) return false;
    if (!filters) return true;
    if (!significantEventData) return false;
    const { confidence, source_ids: storedSourceIds } = significantEventData;
    const sourceIds = typeof storedSourceIds === 'string' ? [storedSourceIds] : storedSourceIds;
    return (
      (!filters.sourceIds ||
        (Array.isArray(sourceIds) &&
          filters.sourceIds.some((sourceId) => sourceIds.includes(sourceId)))) &&
      (filters.minimumConfidence === undefined ||
        (typeof confidence === 'number' &&
          confidence <= 1 &&
          confidence >= filters.minimumConfidence))
    );
  });
