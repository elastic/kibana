/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createInferenceClient, evaluate, round } from '../../../utils/test_helpers/recovery';
import { recoveryEvidenceFamiliesJudge } from '.';

describe('nightshift_recovery_evidence_families', () => {
  it('scores the families the judge says were queried, each with a cited call, and tags them', async () => {
    const { prompt, inferenceClient } = createInferenceClient({
      families: [
        { id: 'alert_documents', queried: true, step: 1 },
        { id: 'rule_event_log', queried: true, step: 2 },
        // A claim without a call the round made does not count.
        { id: 'apm_metrics', queried: true, step: 0 },
        { id: 'source_code', queried: false, step: 0 },
      ],
    });

    const { scores } = await evaluate(recoveryEvidenceFamiliesJudge, inferenceClient);

    expect(prompt.mock.calls[0][0].toolChoice).toEqual({
      function: 'score_recovery_evidence_families',
    });
    expect(prompt.mock.calls[0][0].input.family_list).toContain('- alert_documents:');
    expect(scores).toEqual([
      expect.objectContaining({
        name: 'recovery_evidence_families',
        score: 2 / 9,
        label: '2/9 families',
        metadata: { tags: ['family:alert_documents', 'family:rule_event_log'] },
      }),
    ]);
  });

  it('scores a round with no tool calls 0 instead of skipping it, without a model call', async () => {
    const { prompt, inferenceClient } = createInferenceClient({ families: [] });

    const { scores, notApplicable } = await evaluate(
      recoveryEvidenceFamiliesJudge,
      inferenceClient,
      { ...round, steps: [] }
    );

    expect(prompt).not.toHaveBeenCalled();
    expect(notApplicable).toBeUndefined();
    expect(scores).toEqual([
      expect.objectContaining({ score: 0, label: '0/9 families', metadata: { tags: [] } }),
    ]);
  });
});
