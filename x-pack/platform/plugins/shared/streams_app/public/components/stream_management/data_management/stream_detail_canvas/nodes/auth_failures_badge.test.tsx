/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { AuthFailuresBadge, getAuthFailureSeverity } from './auth_failures_badge';

describe('getAuthFailureSeverity', () => {
  it.each<[number | null, 'warning' | 'danger']>([
    [0.05, 'warning'],
    [4.94, 'warning'],
    [4.96, 'danger'],
    [5, 'danger'],
    [100, 'danger'],
    [null, 'danger'],
  ])('a share of %s is %s', (percentage, expected) => {
    expect(getAuthFailureSeverity(percentage)).toBe(expected);
  });
});

describe('AuthFailuresBadge', () => {
  it('shows the share in its label and the rate in its tooltip', async () => {
    render(
      <AuthFailuresBadge
        failure={{ rate: 0.5, unit: '{request}', percentage: 12 }}
        dataTestSubj="badge"
      />
    );

    expect(screen.getByTestId('badge').textContent).toBe('12% Auth failures');

    fireEvent.mouseOver(screen.getByTestId('badge'));

    expect(
      await screen.findByText(
        '12% of requests failed authentication or authorization · 0.50 requests/s'
      )
    ).toBeTruthy();
  });

  it('has no number in its label when the share is unknown', async () => {
    render(
      <AuthFailuresBadge
        failure={{ rate: 0.5, unit: '{request}', percentage: null }}
        dataTestSubj="badge"
      />
    );

    expect(screen.getByTestId('badge').textContent).toBe('Auth failures');

    fireEvent.mouseOver(screen.getByTestId('badge'));

    expect(
      await screen.findByText('Requests failed authentication or authorization · 0.50 requests/s')
    ).toBeTruthy();
  });
});
