/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { lazySchema, z } from '@kbn/zod/v4';
import { StepCategory } from '@kbn/workflows';
import type { CommonStepDefinition } from '@kbn/workflows-extensions/common';
import {
  NIGHTSHIFT_DECISION_TREE_REINFORCEMENT_AGENT_ID,
  NIGHTSHIFT_INVESTIGATION_AGENT_ID,
} from '../..';

export const ensureInvestigationAgentStepInputSchema = lazySchema(() =>
  z.object({
    agent_id: z
      .enum([NIGHTSHIFT_INVESTIGATION_AGENT_ID, NIGHTSHIFT_DECISION_TREE_REINFORCEMENT_AGENT_ID])
      .optional()
      .describe(
        `Which investigation agent to install. Defaults to ${NIGHTSHIFT_INVESTIGATION_AGENT_ID}.`
      ),
  })
);

export const ensureInvestigationAgentStepOutputSchema = lazySchema(() =>
  z.object({
    space_id: z.string().describe('The space the investigation agent was ensured in'),
    agent_id: z.string().describe('The agent that was ensured'),
  })
);

export const ensureInvestigationAgentStepCommonDefinition: CommonStepDefinition<
  typeof ensureInvestigationAgentStepInputSchema,
  typeof ensureInvestigationAgentStepOutputSchema
> = {
  id: 'nightshift.ensureInvestigationAgent',
  label: 'Ensure Nightshift Investigation Agent',
  category: StepCategory.Ai,
  description:
    'Installs an investigation agent in the space this workflow runs in, so any caller can start an investigation without installing it first. Idempotent: an existing agent is left untouched.',
  exposure: 'managed_only',
  inputSchema: ensureInvestigationAgentStepInputSchema,
  outputSchema: ensureInvestigationAgentStepOutputSchema,
};
