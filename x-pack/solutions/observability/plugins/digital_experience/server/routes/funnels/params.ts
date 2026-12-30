/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { lazySchema, z } from '@kbn/zod/v4';
import { JOURNEY_STEP_TYPES, MAX_JOURNEY_STEP_KEY_LENGTH } from '../../../common/analysis/step';
import {
  DEFAULT_FUNNEL_COUNT_BY,
  DEFAULT_FUNNEL_SCOPE,
  DEFAULT_FUNNEL_WINDOW,
  FUNNEL_CONDITION_OPERATORS,
  FUNNEL_MATCH_MODES,
  FUNNEL_SCOPES,
  FUNNEL_STEP_STATES,
  FUNNEL_WINDOW_ANCHORS,
  FUNNEL_WINDOW_UNITS,
  MAX_FUNNEL_FIELD_LENGTH,
  MAX_FUNNEL_ID_LENGTH,
  MAX_FUNNEL_LABEL_LENGTH,
  MAX_FUNNEL_MAX_IDENTITIES,
  MAX_FUNNEL_STEPS,
  MAX_FUNNEL_VALUE_LENGTH,
  funnelDefinitionIssue,
} from '../../../common/funnels';
import { filteredTimeRangeQuery, serviceNameParam } from '../params';

/** The most alternatives, conditions and exclusions of a step that a request takes. */
const MAX_STEP_PARTS = 10;

const matchSchema = () =>
  z.object({
    step: z.object({
      type: z.enum(JOURNEY_STEP_TYPES),
      key: z.string().min(1).max(MAX_JOURNEY_STEP_KEY_LENGTH),
    }),
    mode: z.enum(FUNNEL_MATCH_MODES),
  });

const stepSchema = () =>
  z.object({
    id: z.string().min(1).max(MAX_FUNNEL_ID_LENGTH),
    matches: z.array(matchSchema()).min(1).max(MAX_STEP_PARTS),
    conditions: z
      .array(
        z.object({
          field: z.string().min(1).max(MAX_FUNNEL_FIELD_LENGTH),
          operator: z.enum(FUNNEL_CONDITION_OPERATORS),
          value: z.union([z.string().max(MAX_FUNNEL_VALUE_LENGTH), z.number()]).optional(),
        })
      )
      .max(MAX_STEP_PARTS)
      .optional(),
    label: z.string().max(MAX_FUNNEL_LABEL_LENGTH).optional(),
    state: z.enum(FUNNEL_STEP_STATES).optional(),
    occurrence: z.object({ atLeast: z.number().int().min(1).max(1000) }).optional(),
    excludes: z.array(matchSchema()).max(MAX_STEP_PARTS).optional(),
  });

const countBySchema = () =>
  z.discriminatedUnion('type', [
    z.object({ type: z.literal('session') }),
    z.object({ type: z.literal('user') }),
    z.object({
      type: z.literal('attribute'),
      field: z.string().min(1).max(MAX_FUNNEL_FIELD_LENGTH),
    }),
  ]);

/**
 * A funnel's definition as a request takes it. What the definition reserves but no query reads yet
 * is part of its shape and refused with the reason (`funnelDefinitionIssue`).
 */
export const funnelDefinitionBody = () =>
  z
    .object({
      steps: z.array(stepSchema()).min(1).max(MAX_FUNNEL_STEPS),
      countBy: countBySchema().default(DEFAULT_FUNNEL_COUNT_BY),
      scope: z.enum(FUNNEL_SCOPES).default(DEFAULT_FUNNEL_SCOPE),
      window: z
        .object({
          value: z.number().int().min(1).max(129_600),
          unit: z.enum(FUNNEL_WINDOW_UNITS),
          anchor: z.enum(FUNNEL_WINDOW_ANCHORS),
        })
        .default(DEFAULT_FUNNEL_WINDOW),
      order: z.enum(['ordered', 'anyOrder']).optional(),
      holdConstant: z.string().max(MAX_FUNNEL_FIELD_LENGTH).optional(),
      schemaVersion: z.number().int().min(1).optional(),
      /** How the funnel is read, not what it is: see `FunnelReadOptions`. */
      maxIdentities: z.number().int().min(1).max(MAX_FUNNEL_MAX_IDENTITIES).optional(),
    })
    .superRefine((definition, ctx) => {
      const issue = funnelDefinitionIssue(definition);
      if (issue) {
        ctx.addIssue({ code: 'custom', message: issue });
      }
    });

/** The params of the funnel route: the time range and filters of the Overview, and the funnel. */
export const funnelRouteParams = lazySchema(() =>
  z.object({
    path: z.object({ serviceName: serviceNameParam() }),
    query: filteredTimeRangeQuery(),
    body: funnelDefinitionBody(),
  })
);
