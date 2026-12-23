/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useKibana } from '../../hooks/use_kibana';
import { NewExperienceCallout } from './new_experience_callout';

jest.mock('../../hooks/use_kibana', () => ({ useKibana: jest.fn() }));

const telemetryClient = { trackNewExperienceCalloutDismissed: jest.fn() };

describe('NewExperienceCallout', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    localStorage.clear();
    jest.mocked(useKibana).mockReturnValue({
      services: { telemetryClient },
    } as unknown as ReturnType<typeof useKibana>);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('reports the dismissal with the whole seconds the callout was visible', async () => {
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    render(<NewExperienceCallout mapHref="/map" />);

    act(() => {
      jest.advanceTimersByTime(12_400);
    });
    await user.click(screen.getByRole('button', { name: /dismiss/i }));

    expect(telemetryClient.trackNewExperienceCalloutDismissed).toHaveBeenCalledTimes(1);
    expect(telemetryClient.trackNewExperienceCalloutDismissed).toHaveBeenCalledWith({
      seconds_visible: 12,
    });
    expect(screen.queryByTestId('streamsNewExperienceCallout')).not.toBeInTheDocument();
  });
});
