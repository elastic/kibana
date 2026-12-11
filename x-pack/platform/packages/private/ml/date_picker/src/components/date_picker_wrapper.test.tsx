/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import '@testing-library/jest-dom';
import { act, render } from '@testing-library/react';
import type { PropsWithChildren } from 'react';
import React from 'react';

import { EuiButton, EuiButtonIcon, EuiToolTip } from '@elastic/eui';
import { DateRangePicker } from '@kbn/date-range-picker';

import type { UI_SETTINGS } from '@kbn/data-plugin/common';

import { useDatePickerContext } from '../hooks/use_date_picker_context';
import { mlTimefilterRefresh$ } from '../services/timefilter_refresh_service';

import { DatePickerWrapper } from './date_picker_wrapper';
import { useRefreshIntervalUpdates } from '../..';

jest.mock('@elastic/eui', () => {
  const EuiButtonMock = jest.fn(() => {
    return null;
  });
  const EuiSuperUpdateButtonMock = jest.fn(() => {
    return null;
  });
  const EuiButtonIconMock = jest.fn(() => {
    return null;
  });
  const EuiToolTipMock = jest.fn(({ children }: PropsWithChildren<unknown>) => {
    return <>{children}</>;
  });
  const EuiFlexGroupMock = jest.fn(({ children }: PropsWithChildren<unknown>) => {
    return <>{children}</>;
  });
  const EuiFlexItemMock = jest.fn(({ children }: PropsWithChildren<unknown>) => {
    return <>{children}</>;
  });
  return {
    EuiButton: EuiButtonMock,
    EuiSuperUpdateButton: EuiSuperUpdateButtonMock,
    EuiButtonIcon: EuiButtonIconMock,
    EuiToolTip: EuiToolTipMock,
    EuiFlexGroup: EuiFlexGroupMock,
    EuiFlexItem: EuiFlexItemMock,
  };
});

jest.mock('@kbn/date-range-picker', () => ({
  DateRangePicker: jest.fn(() => null),
}));

jest.mock('@kbn/date-range-picker-presets', () => ({
  useDateRangePickerPresets: jest.fn(() => ({ presets: [] })),
}));

jest.mock('@kbn/ml-url-state', () => {
  return {
    useUrlState: jest.fn(() => {
      return [{ refreshInterval: { value: 0, pause: true } }, jest.fn()];
    }),
  };
});

jest.mock('../hooks/use_timefilter', () => ({
  useRefreshIntervalUpdates: jest.fn(() => {
    return {
      pause: false,
    };
  }),

  useTimefilter: () => {
    // eslint-disable-next-line @kbn/compat/typescript-no-var-requires
    const { of } = require('rxjs');
    return {
      getRefreshIntervalUpdate$: of(),
    };
  },
  useTimeRangeUpdates: jest.fn(() => {
    return { from: '', to: '' };
  }),
}));

jest.mock('../hooks/use_date_picker_context', () => ({
  useDatePickerContext: jest.fn(),
}));

const mockContextFactory = (addWarning: jest.Mock<void, []>) => {
  // eslint-disable-next-line @kbn/compat/typescript-no-var-requires
  const { of } = require('rxjs');
  const mockedUiSettingsKeys = {} as typeof UI_SETTINGS;
  const mockedI18n = jest.fn();

  // Build the context once so its services keep stable references across renders, like in the app.
  const context = {
    notifications: {
      toasts: { addWarning },
    },
    http: { basePath: { prepend: jest.fn((path: string) => path) } },
    uiSettings: {
      get: jest.fn().mockReturnValue([
        {
          from: 'now/d',
          to: 'now/d',
          display: 'Today',
        },
        {
          from: 'now/w',
          to: 'now/w',
          display: 'This week',
        },
      ]),
    },
    data: {
      query: {
        timefilter: {
          timefilter: {
            getRefreshInterval: jest.fn(),
            setRefreshInterval: jest.fn(),
            getTime: jest.fn(() => {
              return { from: '', to: '' };
            }),
            isAutoRefreshSelectorEnabled: jest.fn(() => true),
            isTimeRangeSelectorEnabled: jest.fn(() => true),
            getRefreshIntervalUpdate$: jest.fn(),
            getTimeUpdate$: jest.fn(),
            getEnabledUpdated$: jest.fn(),
          },
          history: { get: jest.fn(() => []), get$: jest.fn(() => of([])) },
        },
      },
      dateRangePickerPresets: {},
    },
    theme: {
      theme$: of(),
    },
    uiSettingsKeys: mockedUiSettingsKeys,
    i18n: mockedI18n,
  };

  return () => context;
};

const MockedDateRangePicker = DateRangePicker as jest.MockedFunction<typeof DateRangePicker>;
const MockedEuiButton = EuiButton as jest.MockedFunction<typeof EuiButton>;
const MockedEuiButtonIcon = EuiButtonIcon as jest.MockedFunction<typeof EuiButtonIcon>;
const MockedEuiToolTip = EuiToolTip as jest.MockedFunction<typeof EuiToolTip>;

describe('<DatePickerWrapper />', () => {
  beforeEach(() => {
    jest.useFakeTimers({ legacyFakeTimers: true });
    MockedDateRangePicker.mockClear();
    MockedEuiButton.mockClear();
    MockedEuiButtonIcon.mockClear();
    MockedEuiToolTip.mockClear();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  test('Minimal initialization.', async () => {
    const refreshListener = jest.fn();
    const refreshSubscription = mlTimefilterRefresh$.subscribe(refreshListener);

    const displayWarningSpy = jest.fn(() => {});

    (useDatePickerContext as jest.Mock).mockImplementation(mockContextFactory(displayWarningSpy));

    render(<DatePickerWrapper />);

    expect(refreshListener).toHaveBeenCalledTimes(0);

    refreshSubscription.unsubscribe();
  });

  test('should set interval to default of 5s when pause is disabled and refresh interval is 0', () => {
    // arrange
    (useRefreshIntervalUpdates as jest.Mock).mockReturnValue({ pause: false, value: 0 });

    const displayWarningSpy = jest.fn(() => {});

    (useDatePickerContext as jest.Mock).mockImplementation(mockContextFactory(displayWarningSpy));

    // act
    render(<DatePickerWrapper />);

    // assert
    // Show warning that the interval set is too short
    expect(displayWarningSpy).toHaveBeenCalled();
    const { autoRefresh } = MockedDateRangePicker.mock.calls[0][0];
    expect(autoRefresh?.isPaused).toBe(false);
    expect(autoRefresh?.intervalMs).toBe(5000);
  });

  test('should show a warning when configured interval is too short', () => {
    // arrange
    (useRefreshIntervalUpdates as jest.Mock).mockReturnValue({ pause: false, value: 10 });

    const displayWarningSpy = jest.fn(() => {});

    (useDatePickerContext as jest.Mock).mockImplementation(mockContextFactory(displayWarningSpy));

    // act
    render(<DatePickerWrapper />);

    // assert
    expect(displayWarningSpy).toHaveBeenCalled();
    const { autoRefresh } = MockedDateRangePicker.mock.calls[0][0];
    expect(autoRefresh?.isPaused).toBe(false);
    expect(autoRefresh?.intervalMs).toBe(10);
  });

  test('should pass the running refresh interval to the picker auto-refresh settings', () => {
    (useRefreshIntervalUpdates as jest.Mock).mockReturnValue({ pause: false, value: 10000 });
    (useDatePickerContext as jest.Mock).mockImplementation(mockContextFactory(jest.fn()));

    render(<DatePickerWrapper />);

    const calledWith = MockedDateRangePicker.mock.calls[0][0];
    expect(calledWith.autoRefresh).toEqual({
      isEnabled: true,
      isPaused: false,
      intervalMs: 10000,
      intervalDisplayUnit: 's',
    });
  });

  test('should trigger a refresh when the picker auto-refresh fires', () => {
    const refreshListener = jest.fn();
    const refreshSubscription = mlTimefilterRefresh$.subscribe(refreshListener);
    (useRefreshIntervalUpdates as jest.Mock).mockReturnValue({ pause: false, value: 10000 });
    (useDatePickerContext as jest.Mock).mockImplementation(mockContextFactory(jest.fn()));

    render(<DatePickerWrapper />);
    MockedDateRangePicker.mock.calls[0][0].onRefresh?.();

    expect(refreshListener).toHaveBeenCalledTimes(1);
    refreshSubscription.unsubscribe();
  });

  test('should let the auto-refresh toggle be turned off in auto-refresh-only mode', () => {
    (useRefreshIntervalUpdates as jest.Mock).mockReturnValue({ pause: false, value: 10000 });
    (useDatePickerContext as jest.Mock).mockImplementation(mockContextFactory(jest.fn()));

    render(<DatePickerWrapper isAutoRefreshOnly showRefresh />);

    const { autoRefresh, onAutoRefreshChange } = MockedDateRangePicker.mock.calls[0][0];
    expect(autoRefresh?.isEnabled).toBe(true);

    act(() => {
      onAutoRefreshChange?.({
        isEnabled: false,
        isPaused: true,
        intervalMs: 10000,
        intervalDisplayUnit: 's',
      });
    });

    const latestCall =
      MockedDateRangePicker.mock.calls[MockedDateRangePicker.mock.calls.length - 1];
    expect(latestCall[0].autoRefresh?.isEnabled).toBe(false);
  });

  test('should show the auto-refresh toggle as off when the refresh interval is paused', () => {
    (useRefreshIntervalUpdates as jest.Mock).mockReturnValue({ pause: true, value: 10000 });
    (useDatePickerContext as jest.Mock).mockImplementation(mockContextFactory(jest.fn()));

    render(<DatePickerWrapper isAutoRefreshOnly showRefresh />);

    expect(MockedDateRangePicker.mock.calls[0][0].autoRefresh?.isEnabled).toBe(false);
  });

  test('should show the full picker when a time range is shown', () => {
    (useRefreshIntervalUpdates as jest.Mock).mockReturnValue({ pause: true, value: 10000 });
    (useDatePickerContext as jest.Mock).mockImplementation(mockContextFactory(jest.fn()));

    render(<DatePickerWrapper width="full" />);

    const calledWith = MockedDateRangePicker.mock.calls[0][0];
    expect(calledWith.width).toBe('full');
    expect(calledWith.collapsed).toBe(false);
    expect(calledWith.showTimeWindowButtons).toEqual({ showZoomIn: true });
  });

  test('should collapse the picker and use an icon-only refresh button in auto-refresh-only mode', () => {
    (useRefreshIntervalUpdates as jest.Mock).mockReturnValue({ pause: true, value: 10000 });
    (useDatePickerContext as jest.Mock).mockImplementation(mockContextFactory(jest.fn()));

    render(<DatePickerWrapper isAutoRefreshOnly showRefresh width="full" />);

    const calledWith = MockedDateRangePicker.mock.calls[0][0];
    expect(calledWith.width).toBe('restricted');
    // Emotion turns the `css` prop into a generated class name.
    expect(calledWith.className).toEqual(expect.stringContaining('css-'));
    expect(calledWith.collapsed).toBe(true);
    expect(calledWith.showTimeWindowButtons).toBe(false);
    expect(calledWith.presets).toBeUndefined();
    expect(calledWith.onPresetSave).toBeUndefined();
    expect(calledWith.onPresetDelete).toBeUndefined();
    expect(MockedEuiButton).not.toHaveBeenCalled();
    const buttonProps = MockedEuiButtonIcon.mock.calls[0][0];
    expect(buttonProps.iconType).toBe('refresh');
    expect(buttonProps['aria-label']).toBe('Refresh');
    expect(buttonProps['data-test-subj']).toBe('mlDatePickerRefreshPageButton loaded');
  });

  test('should not announce the refresh label twice when the tooltip only repeats it', () => {
    (useRefreshIntervalUpdates as jest.Mock).mockReturnValue({ pause: true, value: 10000 });
    (useDatePickerContext as jest.Mock).mockImplementation(mockContextFactory(jest.fn()));

    render(<DatePickerWrapper isAutoRefreshOnly showRefresh />);

    const tooltipProps = MockedEuiToolTip.mock.calls[0][0];
    expect(tooltipProps.content).toBe('Refresh');
    expect(tooltipProps.disableScreenReaderOutput).toBe(true);
  });

  test('should keep announcing a custom tooltip message on the refresh button', () => {
    (useRefreshIntervalUpdates as jest.Mock).mockReturnValue({ pause: true, value: 10000 });
    (useDatePickerContext as jest.Mock).mockImplementation(mockContextFactory(jest.fn()));

    render(<DatePickerWrapper isAutoRefreshOnly showRefresh tooltipMessage="Unsupported query" />);

    const tooltipProps = MockedEuiToolTip.mock.calls[0][0];
    expect(tooltipProps.content).toBe('Unsupported query');
    expect(tooltipProps.disableScreenReaderOutput).toBe(false);
  });
});
