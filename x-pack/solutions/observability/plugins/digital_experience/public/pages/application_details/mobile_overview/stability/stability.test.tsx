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
  MobileFreezeRatesResponse,
  MobileFreezesResponse,
} from '../../../../../common/types/mobile';
import { useTimeRange } from '../../../../hooks/use_time_range';
import { useMobileFreezesDiscoverHrefs } from '../use_mobile_discover_href';
import { AnrRateChart } from './anr_rate_chart';
import { DeviceAnrTable } from './device_anr_table';
import { FreezeRates } from './freeze_rates';
import { FreezesChart } from './freezes_chart';
import { HangDurationsChart } from './hang_durations_chart';
import { Stability } from './stability';
import type { MobileFreezeRatesState } from './use_mobile_freeze_rates';
import type { MobileFreezesState } from './use_mobile_freezes';

jest.mock('./freezes_chart', () => ({
  FreezesChart: jest.fn(() => <div data-test-subj="freezesChart" />),
}));
jest.mock('./freeze_rates', () => ({
  FreezeRates: jest.fn(() => <div data-test-subj="freezeRates" />),
}));
jest.mock('./anr_rate_chart', () => ({
  AnrRateChart: jest.fn(() => <div data-test-subj="anrRateChart" />),
}));
jest.mock('./device_anr_table', () => ({
  DeviceAnrTable: jest.fn(() => <div data-test-subj="deviceAnrTable" />),
}));
jest.mock('./hang_durations_chart', () => ({
  HangDurationsChart: jest.fn(() => <div data-test-subj="hangDurationsChart" />),
}));
jest.mock('../../../../hooks/use_time_range');
jest.mock('../use_mobile_discover_href');

const setTimeRange = jest.fn();

const DISCOVER_HREFS = { anr: '/app/discover#anr', hang: '/app/discover#hang' };

const FREEZES: MobileFreezesResponse = {
  histogram: { interval: { value: 60, unit: 's' }, start: 0, end: 3_600_000 },
  points: [{ timestamp: 0, anr: 2, hang: 1 }],
  totals: { anr: 2, hang: 1 },
};

const FREEZE_RATES: MobileFreezeRatesResponse = {
  anr: {
    isDaily: true,
    histogram: { interval: { value: 1, unit: 'd' }, start: 0, end: 172_800_000 },
    points: [{ timestamp: 0, rate: 0.01, users: 100, anrUsers: 1 }],
    rate: 0.01,
  },
  hang: { users: 50, sessions: 80, userRate: 0.1, sessionRate: 0.05 },
  devices: [{ model: 'Galaxy A14', users: 40, anrUsers: 5, rate: 0.125 }],
  hangDurations: [{ bin: 'under_1s', hangs: 3 }],
  hangThresholds: [250],
};

const ANDROID_ONLY: MobileFreezeRatesResponse = {
  ...FREEZE_RATES,
  hang: { users: 0, sessions: 0, userRate: null, sessionRate: null },
  hangDurations: [],
  hangThresholds: [],
};

const IOS_ONLY: MobileFreezeRatesResponse = {
  ...FREEZE_RATES,
  anr: { ...FREEZE_RATES.anr, points: [], rate: null },
  devices: [],
};

const renderSection = (
  state: Partial<MobileFreezesState> = {},
  ratesState: Partial<MobileFreezeRatesState> = {}
) =>
  render(
    <Stability
      serviceName="ride-mobile"
      freezesState={{
        freezes: undefined,
        isLoading: false,
        error: undefined,
        refresh: jest.fn(),
        ...state,
      }}
      freezeRatesState={{
        freezeRates: FREEZE_RATES,
        isLoading: false,
        error: undefined,
        refresh: jest.fn(),
        ...ratesState,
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
  jest.mocked(useMobileFreezesDiscoverHrefs).mockReturnValue(DISCOVER_HREFS);
});

describe('Stability', () => {
  it('heads a chart of the ANRs and one of the hangs, side by side, each with its Discover link', () => {
    renderSection({ freezes: FREEZES });

    expect(screen.getByRole('heading', { name: 'Stability' })).toBeInTheDocument();
    expect(screen.getAllByTestId('freezesChart')).toHaveLength(2);
    expect(useMobileFreezesDiscoverHrefs).toHaveBeenCalledWith('ride-mobile');
    expect(jest.mocked(FreezesChart).mock.calls.map(([props]) => props)).toEqual(
      (['anr', 'hang'] as const).map((kind) => ({
        kind,
        points: FREEZES.points,
        total: FREEZES.totals[kind],
        histogram: FREEZES.histogram,
        discoverHref: DISCOVER_HREFS[kind],
        onTimeRangeSelect: setTimeRange,
      }))
    );
  });

  it('shows the rates, the Android ANR rate per day and device, and the hang durations', () => {
    renderSection({ freezes: FREEZES });

    expect(jest.mocked(FreezeRates).mock.calls[0][0]).toEqual({
      anr: FREEZE_RATES.anr,
      hang: FREEZE_RATES.hang,
    });
    expect(jest.mocked(AnrRateChart).mock.calls[0][0]).toEqual({ anr: FREEZE_RATES.anr });
    expect(jest.mocked(DeviceAnrTable).mock.calls[0][0]).toEqual({
      devices: FREEZE_RATES.devices,
    });
    expect(jest.mocked(HangDurationsChart).mock.calls[0][0]).toEqual({
      hangDurations: FREEZE_RATES.hangDurations,
      hangThresholds: FREEZE_RATES.hangThresholds,
    });
  });

  it('leaves out the hang durations of an Android-only application', () => {
    renderSection({ freezes: FREEZES }, { freezeRates: ANDROID_ONLY });

    expect(screen.getByTestId('anrRateChart')).toBeInTheDocument();
    expect(screen.queryByTestId('hangDurationsChart')).toBeNull();
  });

  it('leaves out the ANR rate and the device table of an iOS-only application', () => {
    renderSection({ freezes: FREEZES }, { freezeRates: IOS_ONLY });

    expect(screen.queryByTestId('anrRateChart')).toBeNull();
    expect(screen.queryByTestId('deviceAnrTable')).toBeNull();
    expect(screen.getByTestId('hangDurationsChart')).toBeInTheDocument();
  });

  it('shows its loading state until both the freezes and their rates load', () => {
    renderSection({ freezes: FREEZES }, { freezeRates: undefined, isLoading: true });

    expect(screen.getByTestId('digitalExperienceMobileStabilityLoading')).toBeInTheDocument();
    expect(FreezesChart).not.toHaveBeenCalled();
  });

  it('shows its error with a retry of both', () => {
    const refresh = jest.fn();
    const refreshRates = jest.fn();
    renderSection(
      { freezes: FREEZES, refresh },
      { freezeRates: undefined, error: new Error('boom'), refresh: refreshRates }
    );

    expect(screen.getByTestId('digitalExperienceMobileStabilityError')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('digitalExperienceMobileStabilityRetry'));
    expect(refresh).toHaveBeenCalled();
    expect(refreshRates).toHaveBeenCalled();
  });

  it('leaves saying there were no freezes to the panels, so they keep their header', () => {
    const noFreezes = { ...FREEZES, points: [], totals: { anr: 0, hang: 0 } };
    renderSection({ freezes: noFreezes });

    expect(screen.queryByTestId('digitalExperienceMobileStabilityEmpty')).toBeNull();
    expect(jest.mocked(FreezesChart).mock.calls.map(([props]) => props)).toEqual(
      (['anr', 'hang'] as const).map((kind) =>
        expect.objectContaining({ kind, points: [], total: 0 })
      )
    );
    expect(FreezeRates).toHaveBeenCalled();
  });
});
