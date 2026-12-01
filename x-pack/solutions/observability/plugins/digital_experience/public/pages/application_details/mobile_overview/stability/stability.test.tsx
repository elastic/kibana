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
import type {
  MobileCrashRateResponse,
  MobileFreezesResponse,
} from '../../../../../common/types/mobile';
import { useTimeRange } from '../../../../hooks/use_time_range';
import { CrashRateChart } from './crash_rate_chart';
import { FreezesChart } from './freezes_chart';
import { Stability } from './stability';
import type { MobileCrashRateState } from './use_mobile_crash_rate';
import type { MobileFreezesState } from './use_mobile_freezes';

jest.mock('./crash_rate_chart', () => ({
  CrashRateChart: jest.fn(() => <div data-test-subj="digitalExperienceMobileCrashRateChart" />),
}));
jest.mock('./freezes_chart', () => ({
  FreezesChart: jest.fn(() => <div data-test-subj="freezesChart" />),
}));
jest.mock('../../../../hooks/use_time_range');

const setTimeRange = jest.fn();

const CRASH_RATE: MobileCrashRateResponse = {
  histogram: { interval: { value: 60, unit: 's' }, start: 0, end: 3_600_000 },
  points: [{ timestamp: 0, sessions: 200, crashedSessions: 1, crashRate: 0.005 }],
};

const FREEZES: MobileFreezesResponse = {
  histogram: { interval: { value: 60, unit: 's' }, start: 0, end: 3_600_000 },
  points: [{ timestamp: 0, anr: 2, hang: 1 }],
  totals: { anr: 2, hang: 1 },
};

const renderSection = ({
  crashRateState,
  freezesState,
}: {
  crashRateState?: Partial<MobileCrashRateState>;
  freezesState?: Partial<MobileFreezesState>;
}) =>
  render(
    <Stability
      crashRateState={{
        crashRate: CRASH_RATE,
        isLoading: false,
        error: undefined,
        refresh: jest.fn(),
        ...crashRateState,
      }}
      freezesState={{
        freezes: FREEZES,
        isLoading: false,
        error: undefined,
        refresh: jest.fn(),
        ...freezesState,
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
  it('heads the crash rate chart, then a chart of the ANRs and one of the hangs, with its title', () => {
    renderSection({});

    expect(screen.getByRole('heading', { name: 'Stability' })).toBeInTheDocument();
    expect(jest.mocked(CrashRateChart).mock.calls[0][0]).toEqual({
      points: CRASH_RATE.points,
      histogram: CRASH_RATE.histogram,
      onTimeRangeSelect: setTimeRange,
    });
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

  it.each([
    ['the crash rate', { crashRateState: { crashRate: undefined, isLoading: true } }],
    ['the freezes', { freezesState: { freezes: undefined, isLoading: true } }],
  ])('shows its loading state while %s load', (_, states) => {
    renderSection(states);

    expect(screen.getByTestId('digitalExperienceMobileStabilityLoading')).toBeInTheDocument();
    expect(CrashRateChart).not.toHaveBeenCalled();
    expect(FreezesChart).not.toHaveBeenCalled();
  });

  it('shows the error of either request, with a retry of both', () => {
    const crashRateRefresh = jest.fn();
    const freezesRefresh = jest.fn();
    renderSection({
      crashRateState: { refresh: crashRateRefresh },
      freezesState: { freezes: undefined, error: new Error('boom'), refresh: freezesRefresh },
    });

    expect(screen.getByTestId('digitalExperienceMobileStabilityError')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('digitalExperienceMobileStabilityRetry'));
    expect(crashRateRefresh).toHaveBeenCalled();
    expect(freezesRefresh).toHaveBeenCalled();
  });

  it('leaves saying there was no data to the panels, so they keep their header', () => {
    renderSection({
      crashRateState: { crashRate: { ...CRASH_RATE, points: [] } },
      freezesState: { freezes: { ...FREEZES, points: [], totals: { anr: 0, hang: 0 } } },
    });

    expect(screen.queryByTestId('digitalExperienceMobileStabilityEmpty')).toBeNull();
    expect(jest.mocked(CrashRateChart).mock.calls[0][0]).toEqual(
      expect.objectContaining({ points: [] })
    );
    expect(jest.mocked(FreezesChart).mock.calls.map(([props]) => props)).toEqual(
      (['anr', 'hang'] as const).map((kind) =>
        expect.objectContaining({ kind, points: [], total: 0 })
      )
    );
  });
});
