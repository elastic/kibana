/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { ApdexScore } from './apdex_score';

describe('ApdexScore', () => {
  it.each([
    [0.95, '0.95', 'good', 'Good'],
    [0.8, '0.80', 'fair', 'Fair'],
    [0.51, '0.51', 'poor', 'Poor'],
  ])('shows %s as %s, rated %s', async (score, text, rating, label) => {
    render(<ApdexScore score={score} data-test-subj="score" />);

    const element = screen.getByTestId('score');
    expect(element).toHaveTextContent(text);
    expect(element).toHaveAttribute('data-rating', rating);

    fireEvent.mouseOver(element);
    expect(await screen.findByRole('tooltip')).toHaveTextContent(label);
  });
});
