/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiProvider } from '@elastic/eui';
import { act, render, screen } from '@testing-library/react';
import { SLOW_LOAD_DELAY_MS, SlowNetworkLoadCallout } from './slow_network_load_callout';

const TEST_SUBJ = 'digitalExperienceMobileNetworkSlowLoad';

const renderCallout = (isLoading: boolean) =>
  render(<SlowNetworkLoadCallout isLoading={isLoading} />, { wrapper: EuiProvider });

describe('SlowNetworkLoadCallout', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('says nothing before the load lasts the delay', () => {
    renderCallout(true);
    act(() => jest.advanceTimersByTime(SLOW_LOAD_DELAY_MS - 1));

    expect(screen.queryByTestId(TEST_SUBJ)).not.toBeInTheDocument();
  });

  it('says a slow load is expected once it lasts the delay', () => {
    renderCallout(true);
    act(() => jest.advanceTimersByTime(SLOW_LOAD_DELAY_MS));

    expect(screen.getByTestId(TEST_SUBJ)).toHaveTextContent(
      'Loading the network requests can take a while'
    );
  });

  it('goes away once the requests are loaded', () => {
    const { rerender } = renderCallout(true);
    act(() => jest.advanceTimersByTime(SLOW_LOAD_DELAY_MS));

    rerender(<SlowNetworkLoadCallout isLoading={false} />);

    expect(screen.queryByTestId(TEST_SUBJ)).not.toBeInTheDocument();
  });
});
