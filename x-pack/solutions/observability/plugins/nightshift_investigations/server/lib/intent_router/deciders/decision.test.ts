/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createInferenceRequestError } from '@kbn/inference-common';
import { createDecisionAvailability, createDecisionDecider } from './decision';

const context = {
  text: 'checkout is down',
  abortSignal: new AbortController().signal,
  examples: [],
};
const config = { inference_id: '.jev-decision', min_confidence: 0.8 };

const answer = (choice: string, confidence: number) => ({
  answers: [{ type: 'choice', choice, confidence, probabilities: {} }],
});

describe('createDecisionDecider', () => {
  it.each([
    [0.85, true],
    [0.6, false],
  ])('is confident at %s only above min_confidence', async (confidence, confident) => {
    const decide = jest.fn().mockResolvedValue(answer('investigate', confidence));
    const decider = createDecisionDecider({
      inferenceClient: { decide },
      availability: createDecisionAvailability(),
      config,
    });

    await expect(decider(context)).resolves.toMatchObject({
      intent: 'investigate',
      confidence,
      confident,
    });
  });

  it('abstains on a choice that is not an intent', async () => {
    const decider = createDecisionDecider({
      inferenceClient: { decide: jest.fn().mockResolvedValue(answer('reply', 0.99)) },
      availability: createDecisionAvailability(),
      config,
    });

    await expect(decider(context)).resolves.not.toHaveProperty('intent');
  });

  it('stops calling a missing endpoint for a few minutes', async () => {
    let now = 0;
    const decide = jest
      .fn()
      .mockRejectedValue(
        createInferenceRequestError("Inference endpoint '.jev-decision' not found", 404)
      );
    const decider = createDecisionDecider({
      inferenceClient: { decide },
      availability: createDecisionAvailability(() => now),
      config,
    });

    await expect(decider(context)).resolves.toMatchObject({ error: 'unavailable' });
    now += 60_000;
    await expect(decider(context)).resolves.toMatchObject({ error: 'unavailable' });
    expect(decide).toHaveBeenCalledTimes(1);

    now += 5 * 60_000;
    await decider(context);
    expect(decide).toHaveBeenCalledTimes(2);
  });

  it('lets other errors reach the cascade', async () => {
    const decider = createDecisionDecider({
      inferenceClient: { decide: jest.fn().mockRejectedValue(new Error('provider down')) },
      availability: createDecisionAvailability(),
      config,
    });

    await expect(decider(context)).rejects.toThrow('provider down');
  });
});
