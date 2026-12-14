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
  MobileFreezeRatesResponse,
  MobileFreezesResponse,
} from '../../../../../common/types/mobile';
import { useTimeRange } from '../../../../hooks/use_time_range';
import { AnrRateChart } from './anr_rate_chart';
import { CrashRateChart } from './crash_rate_chart';
import { DeviceAnrTable } from './device_anr_table';
import { FreezeRates } from './freeze_rates';
import { FreezesChart } from './freezes_chart';
import { HangDurationsChart } from './hang_durations_chart';
import { Stability } from './stability';
import type { MobileCrashRateState } from './use_mobile_crash_rate';
import type { MobileFreezeRatesState } from './use_mobile_freeze_rates';
import type { MobileFreezesState } from './use_mobile_freezes';

jest.mock('./crash_rate_chart', () => ({
  CrashRateChart: jest.fn(() => <div data-test-subj="digitalExperienceMobileCrashRateChart" />),
}));
jest.mock('./freezes_chart', () => ({
  FreezesChart: jest.fn(() => <div data-test-subj="freezesChart" />),
}));
jest.mock('./freeze_rates', () => ({
  FreezeRates: jest.fn(() => <div data-test-subj="digitalExperienceMobileFreezeRates" />),
}));
jest.mock('./anr_rate_chart', () => ({
  AnrRateChart: jest.fn(() => <div data-test-subj="digitalExperienceMobileAnrRateChart" />),
}));
jest.mock('./device_anr_table', () => ({
  DeviceAnrTable: jest.fn(() => <div data-test-subj="digitalExperienceMobileDeviceAnrTable" />),
}));
jest.mock('./hang_durations_chart', () => ({
  HangDurationsChart: jest.fn(() => (
    <div data-test-subj="digitalExperienceMobileHangDurationsChart" />
  )),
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

const FREEZE_RATES: MobileFreezeRatesResponse = {
  anr: {
    hasUsers: true,
    isReported: true,
    isDaily: true,
    histogram: { interval: { value: 1, unit: 'd' }, start: 0, end: 3 * 86_400_000 },
    points: [{ timestamp: 0, users: 1000, anrUsers: 2, rate: 0.002 }],
    rate: 0.002,
  },
  hang: { isReported: true, users: 200, sessions: 1000, userRate: 0.1, sessionRate: 0.05 },
  devices: [{ model: 'Pixel 8', users: 1000, anrUsers: 2, rate: 0.002 }],
  hangDurations: [
    { bin: 'under_1s', hangs: 3 },
    { bin: '1s_to_2s', hangs: 1 },
    { bin: '2s_to_5s', hangs: 0 },
    { bin: '5s_and_over', hangs: 0 },
  ],
  hangThresholds: [250],
};

const NO_ANR = { ...FREEZE_RATES.anr, hasUsers: false, points: [], rate: null };
const NO_HANG = { isReported: true, users: 0, sessions: 0, userRate: null, sessionRate: null };

const renderSection = ({
  crashRateState,
  freezesState,
  freezeRatesState,
}: {
  crashRateState?: Partial<MobileCrashRateState>;
  freezesState?: Partial<MobileFreezesState>;
  freezeRatesState?: Partial<MobileFreezeRatesState>;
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
      freezeRatesState={{
        freezeRates: FREEZE_RATES,
        isLoading: false,
        error: undefined,
        refresh: jest.fn(),
        ...freezeRatesState,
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

  it('shows the crash rate loading in its panel, keeping the freezes charts', () => {
    renderSection({ crashRateState: { crashRate: undefined, isLoading: true } });

    expect(screen.getByTestId('digitalExperienceMobileCrashRateLoading')).toBeInTheDocument();
    expect(screen.queryByTestId('digitalExperienceMobileStabilityLoading')).toBeNull();
    expect(CrashRateChart).not.toHaveBeenCalled();
    expect(screen.getAllByTestId('freezesChart')).toHaveLength(2);
  });

  it('shows the freezes loading in their panel, keeping the crash rate chart', () => {
    renderSection({ freezesState: { freezes: undefined, isLoading: true } });

    expect(screen.getByTestId('digitalExperienceMobileStabilityLoading')).toBeInTheDocument();
    expect(screen.queryByTestId('digitalExperienceMobileCrashRateLoading')).toBeNull();
    expect(FreezesChart).not.toHaveBeenCalled();
    expect(screen.getByTestId('digitalExperienceMobileCrashRateChart')).toBeInTheDocument();
  });

  it('shows the crash rate error in its panel, retrying only the crash rate, keeping the freezes charts', () => {
    const crashRateRefresh = jest.fn();
    const freezesRefresh = jest.fn();
    renderSection({
      crashRateState: { crashRate: undefined, error: new Error('boom'), refresh: crashRateRefresh },
      freezesState: { refresh: freezesRefresh },
    });

    expect(screen.getByTestId('digitalExperienceMobileCrashRateError')).toBeInTheDocument();
    expect(screen.queryByTestId('digitalExperienceMobileStabilityError')).toBeNull();
    expect(CrashRateChart).not.toHaveBeenCalled();
    expect(screen.getAllByTestId('freezesChart')).toHaveLength(2);

    fireEvent.click(screen.getByTestId('digitalExperienceMobileCrashRateRetry'));
    expect(crashRateRefresh).toHaveBeenCalledTimes(1);
    expect(freezesRefresh).not.toHaveBeenCalled();
  });

  it('shows the freezes error in their panel, retrying only the freezes, keeping the crash rate chart', () => {
    const crashRateRefresh = jest.fn();
    const freezesRefresh = jest.fn();
    renderSection({
      crashRateState: { refresh: crashRateRefresh },
      freezesState: { freezes: undefined, error: new Error('boom'), refresh: freezesRefresh },
    });

    expect(screen.getByTestId('digitalExperienceMobileStabilityError')).toBeInTheDocument();
    expect(screen.queryByTestId('digitalExperienceMobileCrashRateError')).toBeNull();
    expect(FreezesChart).not.toHaveBeenCalled();
    expect(screen.getByTestId('digitalExperienceMobileCrashRateChart')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('digitalExperienceMobileStabilityRetry'));
    expect(freezesRefresh).toHaveBeenCalledTimes(1);
    expect(crashRateRefresh).not.toHaveBeenCalled();
  });

  it('shows the hang durations with the thresholds they were reported with', () => {
    renderSection({});

    expect(jest.mocked(HangDurationsChart).mock.calls[0][0]).toEqual({
      hangDurations: FREEZE_RATES.hangDurations,
      hangThresholds: FREEZE_RATES.hangThresholds,
    });
  });

  it('leaves out the hang durations without iOS users', () => {
    renderSection({ freezeRatesState: { freezeRates: { ...FREEZE_RATES, hang: NO_HANG } } });

    expect(AnrRateChart).toHaveBeenCalled();
    expect(HangDurationsChart).not.toHaveBeenCalled();
  });

  it("shows the freeze rates, Android's daily chart and its device models", () => {
    renderSection({});

    expect(jest.mocked(FreezeRates).mock.calls[0][0]).toEqual({
      anr: FREEZE_RATES.anr,
      hang: FREEZE_RATES.hang,
      showsAndroid: true,
      showsIos: true,
    });
    expect(jest.mocked(AnrRateChart).mock.calls[0][0]).toEqual({
      anr: FREEZE_RATES.anr,
      onTimeRangeSelect: setTimeRange,
    });
    expect(jest.mocked(DeviceAnrTable).mock.calls[0][0]).toEqual({
      devices: FREEZE_RATES.devices,
    });
  });

  it('leaves out the device table without device models', () => {
    renderSection({ freezeRatesState: { freezeRates: { ...FREEZE_RATES, devices: [] } } });

    expect(AnrRateChart).toHaveBeenCalled();
    expect(DeviceAnrTable).not.toHaveBeenCalled();
  });

  it("shows only iOS's hang shares without Android users", () => {
    renderSection({
      freezeRatesState: { freezeRates: { ...FREEZE_RATES, anr: NO_ANR, devices: [] } },
    });

    expect(jest.mocked(FreezeRates).mock.calls[0][0]).toEqual({
      anr: NO_ANR,
      hang: FREEZE_RATES.hang,
      showsAndroid: false,
      showsIos: true,
    });
    expect(AnrRateChart).not.toHaveBeenCalled();
    expect(DeviceAnrTable).not.toHaveBeenCalled();
  });

  it('shows the iOS hang durations from users with sessions only, as hang shares need either', () => {
    renderSection({
      freezeRatesState: {
        freezeRates: {
          ...FREEZE_RATES,
          hang: { ...FREEZE_RATES.hang, users: 0, userRate: null },
        },
      },
    });

    expect(HangDurationsChart).toHaveBeenCalled();
  });

  it("says so in place of a platform's rates while its SDK reports none of its freezes", () => {
    renderSection({
      freezeRatesState: {
        freezeRates: {
          ...FREEZE_RATES,
          anr: { ...FREEZE_RATES.anr, isReported: false, points: [], rate: null },
          devices: [],
        },
      },
    });

    expect(screen.getByTestId('digitalExperienceMobileAnrNotReported')).toHaveTextContent(
      "EDOT Android hasn't reported an ANR for this application over the time range or the 30 days before its end"
    );
    expect(screen.queryByTestId('digitalExperienceMobileHangNotReported')).toBeNull();
    expect(jest.mocked(FreezeRates).mock.calls[0][0]).toEqual(
      expect.objectContaining({ showsAndroid: false, showsIos: true })
    );
    expect(AnrRateChart).not.toHaveBeenCalled();
    expect(HangDurationsChart).toHaveBeenCalled();
  });

  it('shows only the notes while neither SDK reports its freezes', () => {
    renderSection({
      freezeRatesState: {
        freezeRates: {
          ...FREEZE_RATES,
          anr: { ...FREEZE_RATES.anr, isReported: false, points: [], rate: null },
          hang: { ...FREEZE_RATES.hang, isReported: false, userRate: null, sessionRate: null },
          devices: [],
        },
      },
    });

    expect(screen.getByTestId('digitalExperienceMobileAnrNotReported')).toBeInTheDocument();
    expect(screen.getByTestId('digitalExperienceMobileHangNotReported')).toBeInTheDocument();
    expect(FreezeRates).not.toHaveBeenCalled();
    expect(AnrRateChart).not.toHaveBeenCalled();
    expect(HangDurationsChart).not.toHaveBeenCalled();
  });

  it('leaves out the freeze rates without Android nor iOS users', () => {
    renderSection({
      freezeRatesState: {
        freezeRates: { ...FREEZE_RATES, anr: NO_ANR, hang: NO_HANG, devices: [] },
      },
    });

    expect(FreezeRates).not.toHaveBeenCalled();
    expect(AnrRateChart).not.toHaveBeenCalled();
    expect(screen.queryByTestId('digitalExperienceMobileFreezeRatesEmpty')).toBeNull();
  });

  it('shows the freeze rates loading in their panel, keeping the other charts', () => {
    renderSection({ freezeRatesState: { freezeRates: undefined, isLoading: true } });

    expect(screen.getByTestId('digitalExperienceMobileFreezeRatesLoading')).toBeInTheDocument();
    expect(FreezeRates).not.toHaveBeenCalled();
    expect(screen.getByTestId('digitalExperienceMobileCrashRateChart')).toBeInTheDocument();
    expect(screen.getAllByTestId('freezesChart')).toHaveLength(2);
  });

  it('shows the freeze rates error in their panel, retrying only the freeze rates', () => {
    const freezesRefresh = jest.fn();
    const freezeRatesRefresh = jest.fn();
    renderSection({
      freezesState: { refresh: freezesRefresh },
      freezeRatesState: {
        freezeRates: undefined,
        error: new Error('boom'),
        refresh: freezeRatesRefresh,
      },
    });

    expect(screen.getByTestId('digitalExperienceMobileFreezeRatesError')).toBeInTheDocument();
    expect(screen.queryByTestId('digitalExperienceMobileStabilityError')).toBeNull();
    expect(screen.getAllByTestId('freezesChart')).toHaveLength(2);

    fireEvent.click(screen.getByTestId('digitalExperienceMobileFreezeRatesRetry'));
    expect(freezeRatesRefresh).toHaveBeenCalledTimes(1);
    expect(freezesRefresh).not.toHaveBeenCalled();
  });

  it('leaves saying there was no data to the panels, so they keep their header', () => {
    renderSection({
      crashRateState: { crashRate: { ...CRASH_RATE, points: [] } },
      freezesState: { freezes: { ...FREEZES, points: [], totals: { anr: 0, hang: 0 } } },
    });

    expect(screen.queryByTestId('digitalExperienceMobileStabilityEmpty')).toBeNull();
    expect(screen.queryByTestId('digitalExperienceMobileCrashRateEmpty')).toBeNull();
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
