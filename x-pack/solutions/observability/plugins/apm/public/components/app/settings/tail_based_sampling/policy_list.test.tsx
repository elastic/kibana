/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import type { TailSamplingPolicy } from '@kbn/apm-api-shared';
import { PolicyList } from './policy_list';

function renderPolicy(policy: TailSamplingPolicy) {
  render(<PolicyList policies={[policy]} onDelete={jest.fn()} onAddCustomPolicy={jest.fn()} />);
  return screen.getByTestId('apmTailBasedSamplingPolicyRow');
}

describe('PolicyList', () => {
  it('describes a status code policy', () => {
    const row = renderPolicy({
      name: 'keep-errors',
      type: 'status_code',
      status_code: { status_codes: ['ERROR'] },
    });

    expect(row).toHaveTextContent('Status is ERROR');
  });

  it('describes a latency policy with only a lower bound', () => {
    const row = renderPolicy({
      name: 'keep-slow',
      type: 'latency',
      latency: { threshold_ms: 1000 },
    });

    expect(row).toHaveTextContent('Duration is at least 1000ms');
  });

  it('describes a latency policy with an upper bound as a range', () => {
    const row = renderPolicy({
      name: 'keep-medium',
      type: 'latency',
      latency: { threshold_ms: 1000, upper_threshold_ms: 2000 },
    });

    expect(row).toHaveTextContent('Duration is between 1000ms and 2000ms');
    expect(row).not.toHaveTextContent('at least');
  });

  it('describes a probabilistic policy', () => {
    const row = renderPolicy({
      name: 'sample-the-rest',
      type: 'probabilistic',
      probabilistic: { sampling_percentage: 10 },
    });

    expect(row).toHaveTextContent('Random 10% traces');
  });
});
