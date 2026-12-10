/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import { OnboardingCancellationBadge } from './onboarding_cancellation_badge';

jest.mock('../../hooks/use_kibana', () => ({
  useKibana: () => ({ services: { uiSettings: { get: () => 'YYYY-MM-DD' } } }),
}));

it('shows a generic badge for an unknown cancellation code', () => {
  render(<OnboardingCancellationBadge cancellation={{ code: 'future_code' }} />);
  expect(screen.getByText('Onboarding canceled')).toBeInTheDocument();
});
