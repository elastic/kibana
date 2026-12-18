/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { render, screen } from '@testing-library/react';
import React from 'react';
import { ReferenceChip } from './reference_chip';
import { TestProvider } from '../../../shared/mocks/test_providers';

describe('ReferenceChip', () => {
  it('draws its type token at 14px', () => {
    render(<ReferenceChip expression="steps.a.output" typeLabel="string" data-test-subj="chip" />, {
      wrapper: TestProvider,
    });

    const token = screen.getByTestId('chip').querySelector('.euiToken');
    expect(token).not.toBeNull();
    const style = getComputedStyle(token as Element);
    expect(style.inlineSize).toBe('14px');
    expect(style.blockSize).toBe('14px');
  });
});
