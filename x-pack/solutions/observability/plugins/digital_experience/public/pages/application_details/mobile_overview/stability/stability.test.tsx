/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import type { MobileFreezesResponse } from '../../../../../common/types/mobile';
import { useTimeRange } from '../../../../hooks/use_time_range';
import { FreezesChart } from './freezes_chart';
import { Stability } from './stability';
import type { MobileFreezesState } from './use_mobile_freezes';

jest.mock('./freezes_chart', () => ({
  FreezesChart: jest.fn(() => <div data-test-subj="freezesChart" />),
}));
jest.mock('../../../../hooks/use_time_range');

const setTimeRange = jest.fn();

const FREEZES: MobileFreezesResponse = {
  histogram: { interval: { value: 60, unit: 's' }, start: 0, end: 3_600_000 },
  points: [{ timestamp: 0, anr: 2, hang: 1 }],
  totals: { anr: 2, hang: 1 },
};

const renderSection = (state: Partial<MobileFreezesState>) =>
  render(
    <Stability
      freezesState={{
        freezes: undefined,
        isLoading: false,
        error: undefined,
        refresh: jest.fn(),
        ...state,
      }}
    />,
    {
      wrapper: ({ children }) => (
        <I18nProvider>
          <EuiProvider>{children}</EuiProvider>
        </I18nProvider>
      ),
    }
  );

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(useTimeRange).mockReturnValue({
    timeRange: { rangeFrom: 'now-1h', rangeTo: 'now' },
    isTimeRangeInUrl: true,
    setTimeRange,
  });
});

describe('Stability', () => {
  it('heads a chart of the ANRs and one of the hangs, side by side, with its title', () => {
    renderSection({ freezes: FREEZES });

    expect(screen.getByRole('heading', { name: 'Stability' })).toBeInTheDocument();
    expect(screen.getAllByTestId('freezesChart')).toHaveLength(2);
    expect(jest.mocked(FreezesChart).mock.calls.map(([props]) => props)).toEqual(
      (['anr', 'hang'] as const).map((kind) => ({
        kind,
        points: FREEZES.points,
        total: FREEZES.totals[kind],
        histogram: FREEZES.histogram,
        onTimeRangeSelect: setTimeRange,
      }))
    );
  });

  it('shows its loading state', () => {
    renderSection({ isLoading: true });

    expect(screen.getByTestId('digitalExperienceMobileStabilityLoading')).toBeInTheDocument();
    expect(FreezesChart).not.toHaveBeenCalled();
  });

  it('shows its error with a retry', () => {
    const refresh = jest.fn();
    renderSection({ error: new Error('boom'), refresh });

    expect(screen.getByTestId('digitalExperienceMobileStabilityError')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('digitalExperienceMobileStabilityRetry'));
    expect(refresh).toHaveBeenCalled();
  });

  it('says no freezes were found in the readable data, without a chart, when there were none', () => {
    renderSection({ freezes: { ...FREEZES, points: [], totals: { anr: 0, hang: 0 } } });

    // Not "the app never froze": the SDKs may not report freezes, or the user can't read the logs
    expect(screen.getByTestId('digitalExperienceMobileStabilityEmpty')).toHaveTextContent(
      'No ANRs (EDOT Android) or hangs (EDOT iOS) in the data you can read'
    );
    expect(FreezesChart).not.toHaveBeenCalled();
  });
});
