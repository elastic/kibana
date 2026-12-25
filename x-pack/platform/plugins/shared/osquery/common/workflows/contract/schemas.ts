/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { DurationSchema } from '@kbn/workflows';
import { z } from '@kbn/zod/v4';
import { OutputErrorCode } from './error_codes';
import { PLATFORM_IDS } from '../../constants';
import {
  DEFAULT_MAX_ROWS,
  isWithinMaxWait,
  MAX_AGENT_IDS,
  MAX_AGENT_POLICY_ID_LENGTH,
  MAX_AGENT_ID_LENGTH,
  MAX_AGENT_POLICY_IDS,
  MAX_ROWS,
} from './budget';

export const STEP_STATUSES = ['success', 'partial', 'failed', 'timed_out'] as const;
export type StepStatus = (typeof STEP_STATUSES)[number];

export const COMMON_INPUT_DESCRIPTIONS = {
  agent_ids: `Fleet agent ids to run on (up to ${MAX_AGENT_IDS}). Set exactly one of agent_ids, agent_policy_ids or agent_platforms.`,
  agent_policy_ids: `Fleet agent policy ids (up to ${MAX_AGENT_POLICY_IDS}); runs on their agents. Set exactly one targeting input.`,
  agent_platforms:
    'Osquery platforms to run on: linux, darwin or windows. Set exactly one targeting input.',
  wait_timeout:
    'How long to wait for results, as a duration such as 5m or 1m30s. Default 5m, maximum 30m.',
  max_rows: `Most rows returned per query, 1 to ${MAX_ROWS}. Default ${DEFAULT_MAX_ROWS}.`,
} as const;

/** Raw input fields shared by both steps, to be spread into `z.object`. */
export const commonInputShape = () => ({
  agent_ids: z
    .array(z.string().min(1).max(MAX_AGENT_ID_LENGTH))
    .min(1)
    .max(MAX_AGENT_IDS)
    .optional()
    .describe(COMMON_INPUT_DESCRIPTIONS.agent_ids),
  agent_policy_ids: z
    .array(z.string().min(1).max(MAX_AGENT_POLICY_ID_LENGTH))
    .min(1)
    .max(MAX_AGENT_POLICY_IDS)
    .optional()
    .describe(COMMON_INPUT_DESCRIPTIONS.agent_policy_ids),
  // osquery platform ids, as on saved queries and packs. The step expands `linux` to the Fleet
  // platform values (`ubuntu`, `centos`, ...) of the agents in scope before dispatch.
  agent_platforms: z
    .array(z.enum(PLATFORM_IDS))
    .min(1)
    .max(PLATFORM_IDS.length)
    .optional()
    .describe(COMMON_INPUT_DESCRIPTIONS.agent_platforms),
  // The same format as the step-level `timeout` (`5m`, `1m30s`, `90000ms`).
  wait_timeout: DurationSchema.refine(
    isWithinMaxWait,
    'wait_timeout must be above zero and at most 30m'
  )
    .optional()
    .describe(COMMON_INPUT_DESCRIPTIONS.wait_timeout),
  max_rows: z
    .number()
    .int()
    .min(1)
    .max(MAX_ROWS)
    .optional()
    .describe(COMMON_INPUT_DESCRIPTIONS.max_rows),
});

export interface TargetInput {
  agent_ids?: string[];
  agent_policy_ids?: string[];
  agent_platforms?: string[];
}

/** Exactly one of the three targeting inputs must be set. */
export const hasExactlyOneTarget = (input: TargetInput): boolean =>
  [input.agent_ids, input.agent_policy_ids, input.agent_platforms].filter(
    (target) => target !== undefined
  ).length === 1;

export const EXACTLY_ONE_TARGET_MESSAGE =
  'Set exactly one of agent_ids, agent_policy_ids or agent_platforms';

export const agentsSummarySchema = () =>
  z.object({
    total: z.number(),
    responded: z.number(),
    pending: z.number(),
    failed: z.number(),
  });

export const resultRowSchema = () =>
  z.object({
    agent: z.object({ id: z.string(), name: z.string().optional() }),
    '@timestamp': z.string().optional(),
    columns: z.record(z.string(), z.string()),
    ecs: z.record(z.string(), z.unknown()),
  });

export const commonOutputShape = () => ({
  error_code: z.enum(OutputErrorCode).optional(),
  action_id: z.string().optional(),
  dropped_agent_ids: z.array(z.string().min(1).max(MAX_AGENT_ID_LENGTH)).max(MAX_AGENT_IDS),
});

/** What one query reports: the whole output of `runQuery`, one `queries[]` entry of `runPack`. */
export const queryResultShape = () => ({
  status: z.enum(STEP_STATUSES),
  agents: agentsSummarySchema(),
  rows: z.array(resultRowSchema()),
  row_count: z.number(),
  truncated: z.boolean(),
});
