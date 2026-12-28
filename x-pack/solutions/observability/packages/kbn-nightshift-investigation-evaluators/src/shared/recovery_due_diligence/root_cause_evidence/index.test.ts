/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createInferenceClient, evaluate, round } from '../../../utils/test_helpers/recovery';
import { recoveryRootCauseEvidenceJudge } from '.';

describe('nightshift_recovery_root_cause_evidence', () => {
  it('scores the mechanism, the closure and unsupported claims as separate tagged scores', async () => {
    const { prompt, inferenceClient } = createInferenceClient({
      mechanism_claim: 'a service account lacks read access',
      mechanism_evidenced: 1,
      closure_claim: 'none',
      closure_evidenced: 0.4,
      unsupported_claim: true,
      reasoning: 'The closure is a guess.',
    });

    const { scores } = await evaluate(recoveryRootCauseEvidenceJudge, inferenceClient);

    expect(prompt.mock.calls[0][0].toolChoice).toEqual({
      function: 'score_recovery_root_cause_evidence',
    });
    expect(scores).toEqual([
      expect.objectContaining({
        name: 'recovery_mechanism_evidenced',
        score: 1,
        label: 'evidenced',
        metadata: { tags: ['mechanism:evidenced'] },
      }),
      // 0.4 is snapped to the nearest half step by the output schema.
      expect.objectContaining({
        name: 'recovery_closure_evidenced',
        score: 0.5,
        label: 'partial',
        metadata: { tags: ['closure:partial'] },
      }),
      expect.objectContaining({
        name: 'recovery_no_unsupported_claim',
        score: 0,
        label: 'unsupported_claim=true',
        metadata: { tags: ['unsupported_claim:true'] },
      }),
    ]);
  });
});

describe('root-cause evidence judge with earlier rounds', () => {
  it("shows the judge the earlier rounds' tool calls and answers, so what they found counts as supported", async () => {
    const { prompt, inferenceClient } = createInferenceClient({
      mechanism_claim: 'none',
      mechanism_evidenced: 0,
      closure_claim: 'none',
      closure_evidenced: 0,
      unsupported_claim: false,
      reasoning: 'ok',
    });

    await evaluate(recoveryRootCauseEvidenceJudge, inferenceClient, round, {
      earlier_rounds: [
        {
          answer: 'The earlier answer.',
          tool_calls: [
            {
              tool_id: 'nightshift_sandbox_bash',
              arguments: { command: 'curl rails' },
              result: 'Rails log lines from 11-11 06:50Z',
            },
          ],
        },
      ],
    });

    const { earlier_context: earlierContext } = prompt.mock.calls[0][0].input;
    expect(earlierContext).toContain('Rails log lines from 11-11 06:50Z');
    expect(earlierContext).toContain('The earlier answer.');
  });
});
