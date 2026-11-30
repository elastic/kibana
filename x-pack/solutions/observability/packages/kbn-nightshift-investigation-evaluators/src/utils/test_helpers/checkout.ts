/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { InvestigationJudgeOutput } from '../investigation_types';

export const example = {
  input: { question: 'Why did checkout fail?' },
  expected: { reference_answer: 'A bad deploy broke checkout.' },
  metadata: { case_id: 'checkout' },
};

export const output = (
  overrides: Partial<InvestigationJudgeOutput> = {}
): InvestigationJudgeOutput => ({
  query: example.input.question,
  structured_report: {
    summary: 'Checkout errors rose after a deploy.',
    hypotheses: [{ candidate: 'Bad deploy', confidence: 0.8, status: 'investigating' }],
  },
  tool_call_trajectory: [{ tool_id: 'bash', params: { command: 'curl' }, result: 'errors' }],
  ...overrides,
});
