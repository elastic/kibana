/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core/server/mocks';
import type { BoundInferenceClient } from '@kbn/inference-common';
import type { EvidenceRound } from '@kbn/evals-plugin/server';
import { SET_HYPOTHESES_TOOL_ID } from '@kbn/agentic-investigations-plugin/common';
import { createAlertOutcomeRcaReportingGapJudge } from '@kbn/nightshift-investigation-evaluators';
import { isEvidenceToolCall } from '../../investigation_round';

const judge = createAlertOutcomeRcaReportingGapJudge(isEvidenceToolCall);
const processSteps: EvidenceRound['steps'] = [
  { tool_id: SET_HYPOTHESES_TOOL_ID, arguments: { hypotheses: ['RECORDED'] }, result: 'ok' },
  {
    tool_id: 'platform.core.sandbox_bash',
    arguments: { command: 'cat /workspace/wiki/services/payments.md' },
    result: 'SEEDED_WIKI_PAGE',
  },
];

const evaluate = (steps: EvidenceRound['steps'], chatComplete: jest.Mock) =>
  judge.evaluate({
    round: { input: { message: 'Investigate' }, steps, response: { message: 'Report' } },
    referenceData: { alert_outcome: 'Pool exhaustion.' },
    inferenceClient: { chatComplete } as unknown as BoundInferenceClient,
    log: loggingSystemMock.createLogger(),
  });

it('leaves out recorded conclusions and seeded workspace reads from the transcript', async () => {
  const chatComplete = jest.fn().mockResolvedValue({
    toolCalls: [
      {
        function: {
          arguments: {
            ground_truth_has_verified_cause: true,
            cause_in_transcript: 3,
            cause_in_report: 1,
            transcript_only_signals: '',
            reasoning: 'r',
          },
        },
      },
    ],
  });
  await evaluate(
    [{ tool_id: 'transcript', result: 'many idle connections' }, ...processSteps],
    chatComplete
  );
  const { messages } = chatComplete.mock.calls[0][0];
  expect(messages).toHaveLength(4);
  expect(JSON.stringify(messages)).toContain('many idle connections');
  expect(JSON.stringify(messages)).not.toContain('RECORDED');
  expect(JSON.stringify(messages)).not.toContain('SEEDED_WIKI_PAGE');
});

it('skips scoring when the round only contains recorded conclusions and seeded reads', async () => {
  const chatComplete = jest.fn();
  const result = await evaluate(processSteps, chatComplete);
  expect(chatComplete).not.toHaveBeenCalled();
  expect(result).toEqual({ scores: [], notApplicable: { reason: 'no investigation transcript' } });
});
