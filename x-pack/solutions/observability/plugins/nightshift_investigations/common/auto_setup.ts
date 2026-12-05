/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { lazySchema, z } from '@kbn/zod/v4';

export const MAX_AUTO_SETUP_EXISTING_LENGTH = 50_000;

const sampledSchema = lazySchema(() => z.object({ dataStream: z.string(), count: z.number() }));

const ruleSchema = lazySchema(() =>
  z.object({
    name: z.string(),
    description: z.string(),
    index: z.string(),
    timeField: z.string(),
    esQuery: z.string(),
    threshold: z.number(),
    timeWindowSize: z.number(),
    timeWindowUnit: z.enum(['m', 'h', 'd']),
    rationale: z.string(),
    benefit: z.string(),
    basedOn: z.array(z.string()),
  })
);

const automationSchema = lazySchema(() =>
  z.object({
    name: z.string(),
    description: z.string(),
    promptTemplate: z.string(),
    triggerKind: z.enum(['alert', 'schedule']),
    ruleNames: z.array(z.string()),
    schedulePreset: z.enum(['hourly', 'daily', 'weekly']),
    time: z.string(),
    dailyDispatchLimit: z.number(),
    rationale: z.string(),
    benefit: z.string(),
    basedOn: z.array(z.string()),
  })
);

const changeSchema = lazySchema(() =>
  z.object({
    kind: z.enum(['rule', 'automation']),
    id: z.string(),
    name: z.string(),
    action: z.enum(['edit', 'disable', 'delete']),
    threshold: z.number().optional(),
    timeWindowSize: z.number().optional(),
    timeWindowUnit: z.enum(['m', 'h', 'd']).optional(),
    esQuery: z.string().optional(),
    promptTemplate: z.string().optional(),
    dailyDispatchLimit: z.number().optional(),
    rationale: z.string(),
    benefit: z.string(),
    basedOn: z.array(z.string()),
  })
);

const quotasSchema = lazySchema(() =>
  z.object({
    automatic_investigation: z.number(),
    manual_investigation: z.number(),
    total_investigation: z.number(),
    rationale: z.string(),
    benefit: z.string(),
    basedOn: z.array(z.string()),
  })
);

export const autoSetupOutputSchema = lazySchema(() =>
  z.object({
    sampled: z.array(sampledSchema),
    rules: z.array(ruleSchema),
    automations: z.array(automationSchema),
    quotas: quotasSchema,
    changes: z.array(changeSchema),
  })
);

export type AutoSetupOutput = z.infer<typeof autoSetupOutputSchema>;
export type AutoSetupRule = AutoSetupOutput['rules'][number];
export type AutoSetupAutomation = AutoSetupOutput['automations'][number];
export type AutoSetupChange = AutoSetupOutput['changes'][number];

export type AutoSetupStatus = 'running' | 'succeeded' | 'failed';

export interface AutoSetupExecution {
  execution_id: string;
  status: AutoSetupStatus;
  error?: string;
  suggestions?: AutoSetupOutput;
}

export interface GetAutoSetupResponse {
  execution?: AutoSetupExecution;
}

export interface StartAutoSetupResponse {
  execution_id: string;
}
