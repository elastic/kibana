/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiProvider } from '@elastic/eui';
import { act, render, screen } from '@testing-library/react';

import type { HealthCellProps } from './health_cell';
import { HealthCell } from './health_cell';
import { MAX_HEALTH_DELAY_MS } from './health_status';

const renderCell = (props: Partial<HealthCellProps> = {}) =>
  render(
    <EuiProvider>
      <HealthCell name="logs" itemType="data_source" disabled={false} {...props} />
    </EuiProvider>
  );

describe('HealthCell', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('shows the disabled status without waiting when disabled', async () => {
    renderCell({ disabled: true });

    expect(await screen.findByTestId('dataFederationHealth-disabled')).toHaveTextContent(
      'Disabled'
    );
    expect(jest.getTimerCount()).toBe(0);
  });

  it('shows a loading indicator until the delayed status resolves', async () => {
    jest.spyOn(Math, 'random').mockReturnValueOnce(0.5).mockReturnValueOnce(1);

    renderCell();
    expect(screen.getByTestId('dataFederationHealthLoading')).toBeInTheDocument();

    await act(async () => {
      await jest.advanceTimersByTimeAsync(MAX_HEALTH_DELAY_MS);
    });

    expect(screen.queryByTestId('dataFederationHealthLoading')).not.toBeInTheDocument();
    expect(screen.getByTestId('dataFederationHealth-error')).toHaveTextContent('Error');
  });

  it('shows disabled immediately when the item becomes disabled', async () => {
    jest.spyOn(Math, 'random').mockReturnValueOnce(0).mockReturnValueOnce(0.5);

    const { rerender } = renderCell();
    expect(screen.getByTestId('dataFederationHealthLoading')).toBeInTheDocument();

    rerender(
      <EuiProvider>
        <HealthCell name="logs" itemType="data_source" disabled />
      </EuiProvider>
    );

    expect(await screen.findByTestId('dataFederationHealth-disabled')).toBeInTheDocument();
    expect(jest.getTimerCount()).toBe(0);
  });

  it('clears the pending delay on unmount', () => {
    jest.spyOn(Math, 'random').mockReturnValueOnce(0).mockReturnValueOnce(0.5);

    const { unmount } = renderCell();
    expect(jest.getTimerCount()).toBeGreaterThan(0);

    unmount();
    expect(jest.getTimerCount()).toBe(0);
  });
});
