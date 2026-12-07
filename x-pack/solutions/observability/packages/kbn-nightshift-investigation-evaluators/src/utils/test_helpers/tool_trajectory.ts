/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { InvestigationJudgeOutput } from '../investigation_types';

export const example = {
  input: { question: 'Why?' },
  expected: undefined,
  metadata: { case_id: 'c' },
};

export const step = (toolId: string, params: Record<string, unknown>, result = 'ok') => ({
  tool_id: toolId,
  params,
  result,
});

export const output = (
  overrides: Partial<InvestigationJudgeOutput> = {}
): InvestigationJudgeOutput => ({
  query: 'Why?',
  investigation_id: 'run-1',
  structured_report: { conclusion: 'A memory-backed cause.' },
  tool_call_trajectory: [step('bash', {}), step('bash', {}), step('bash', {})],
  tool_call_count: 3,
  ...overrides,
});
