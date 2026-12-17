/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '../../connector_spec';
import type { Connection } from './client';
import { buildFilterGroup, editInputs, openctiRequest, toPage } from './client';
import { INDICATOR_ADD, INDICATOR_FIELD_PATCH, INDICATORS } from './queries';
import type { CreateIndicatorInput, GetIndicatorsInput, UpdateIndicatorInput } from './types';
import {
  CreateIndicatorInputSchema,
  GetIndicatorsInputSchema,
  UpdateIndicatorInputSchema,
} from './types';

export const indicatorActions: ConnectorSpec['actions'] = {
  createIndicator: {
    isTool: true,
    // An upsert: it can change an existing indicator with the same pattern.
    scope: 'destroy',
    description:
      'Create an OpenCTI indicator from a detection pattern, for example a STIX pattern for an IP address seen in an alert. ' +
      'When an indicator with the same pattern exists, OpenCTI updates and returns it (same id): the name, description and score sent replace the stored ones, the start of validity is reset to now unless validFrom is sent, labels sent are added to the stored ones, and markings sent are added, except that a marking of a kind already set (such as TLP) replaces the stored one only when it is more restrictive. ' +
      'When the stored indicator has a higher confidence than the connector account, its values are kept without an error and only labels are added; compare the answer with what you sent. ' +
      'Returns the indicator: id, standard_id, name, pattern, pattern_type, x_opencti_score, confidence, validity dates (the end set by OpenCTI decay rules), revoked, labels and markings.',
    input: CreateIndicatorInputSchema,
    handler: async (ctx, input: CreateIndicatorInput) => {
      const data = await openctiRequest<{ indicatorAdd: Record<string, unknown> }>(
        ctx,
        'createIndicator',
        INDICATOR_ADD,
        {
          input: {
            name: input.name,
            pattern: input.pattern,
            pattern_type: input.patternType,
            x_opencti_main_observable_type: input.mainObservableType,
            description: input.description,
            x_opencti_score: input.score,
            confidence: input.confidence,
            valid_from: input.validFrom,
            indicator_types: input.indicatorTypes,
            objectLabel: input.labelIds,
            objectMarking: input.markingIds,
            createdBy: input.createdBy,
          },
        }
      );
      return data.indicatorAdd;
    },
  },

  getIndicators: {
    isTool: true,
    scope: 'read',
    description:
      'Search OpenCTI indicators to enrich an alert with known threat intel: by exact name or pattern, by pattern type, observable type, score range, labels, revoked state or creation date, or by fuzzy full-text search. ' +
      'Filters combine with AND. Returns one page: indicators (id, name, pattern unless includePattern is false, pattern_type, score, confidence, validity, revoked, labels, markings), nextCursor for the next page (null on the last page) and total, the number of matches. ' +
      'Only indicators the connector account may see are returned.',
    input: GetIndicatorsInputSchema,
    handler: async (ctx, input: GetIndicatorsInput) => {
      const filters = buildFilterGroup([
        ['ids', input.ids],
        ['name', input.name],
        ['pattern', input.pattern],
        ['pattern_type', input.patternType],
        ['x_opencti_main_observable_type', input.mainObservableType],
        ['x_opencti_score', input.minScore, 'gte'],
        ['x_opencti_score', input.maxScore, 'lte'],
        ['revoked', input.revoked],
        ['objectLabel', input.labels],
        ['created_at', input.createdAfter, 'gte'],
      ]);
      const data = await openctiRequest<{ indicators: Connection<Record<string, unknown>> }>(
        ctx,
        'getIndicators',
        INDICATORS,
        {
          first: input.first,
          after: input.after,
          search: input.search,
          filters,
          orderBy: input.orderBy,
          orderMode: input.orderMode,
          includePattern: input.includePattern,
        }
      );
      const { items, nextCursor, total } = toPage(data.indicators);
      return { indicators: items, nextCursor, total };
    },
  },

  updateIndicator: {
    // Not for agents: revoking an indicator or lowering its score takes it out of what OpenCTI
    // streams to detection tools.
    isTool: false,
    scope: 'destroy',
    description:
      'Change fields of an existing OpenCTI indicator in place: score, confidence, description or revoked. Fields not sent stay as they are. ' +
      'Use it to raise or lower a score as an investigation evolves, or to revoke an indicator that turned out benign. ' +
      'OpenCTI computes the end of validity from its decay rules, again after a score change, and caps a confidence above the account level without an error. ' +
      'OpenCTI refuses the change (FUNCTIONAL_ERROR) when the indicator has a higher confidence than the connector account may write. ' +
      'Returns the indicator id and its score, confidence, description, valid_until, revoked and updated_at after the change.',
    input: UpdateIndicatorInputSchema,
    handler: async (ctx, input: UpdateIndicatorInput) => {
      const data = await openctiRequest<{ indicatorFieldPatch: Record<string, unknown> }>(
        ctx,
        'updateIndicator',
        INDICATOR_FIELD_PATCH,
        {
          id: input.id,
          input: editInputs({
            x_opencti_score: input.score,
            confidence: input.confidence,
            description: input.description,
            revoked: input.revoked,
          }),
        }
      );
      return data.indicatorFieldPatch;
    },
  },
};
