/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import {
  getCancellationBadgeColor,
  OnboardingCancellationBadge,
} from './onboarding_cancellation_badge';

jest.mock('../../hooks/use_kibana', () => ({
  useKibana: () => ({ services: { uiSettings: { get: () => 'YYYY-MM-DD' } } }),
}));

it.each([undefined, { code: 'future_code' }])(
  'shows Canceled for cancellation metadata %j',
  (cancellation) => {
    render(<OnboardingCancellationBadge cancellation={cancellation} />);
    expect(screen.getByText('Canceled')).toBeInTheDocument();
  }
);

it.each([
  { code: 'invalid_query', expectedColor: 'warning' },
  { code: 'no_documents', expectedColor: 'hollow' },
  { code: undefined, expectedColor: 'hollow' },
  { code: 'future_code', expectedColor: 'hollow' },
])('maps $code to $expectedColor', ({ code, expectedColor }) => {
  expect(getCancellationBadgeColor(code)).toBe(expectedColor);
});
