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
import type { JsErrorGroup } from '../../../../common/types/errors';
import { useKibanaServices } from '../../../hooks/use_kibana_services';
import { createUiSettingsMock } from '../../../test_utils/ui_settings_mock';
import { ErrorHistogram } from './error_histogram';
import { JsErrorsPanel } from './js_errors_panel';

jest.mock('../../../hooks/use_kibana_services');

const mockOpenCreateAlert = jest.fn();
jest.mock('../../alerts/create_alert_context', () => ({
  useCreateAlert: () => ({ canManageRules: true, openCreateAlert: mockOpenCreateAlert }),
}));

// The chart draws on a canvas, which jsdom has none of: its data is what the panel decides.
jest.mock('./error_histogram', () => ({
  ErrorHistogram: jest.fn(({ histogram }: { histogram: number[] }) => (
    <div data-test-subj="digitalExperienceErrorHistogram">{histogram.join(',')}</div>
  )),
}));
jest.mock('./error_timeline', () => ({
  ErrorTimeline: ({ highlightedError }: { highlightedError?: JsErrorGroup }) => (
    <div>{highlightedError?.fingerprint}</div>
  ),
}));

const HISTOGRAM_RANGE = { start: '2021-01-18T12:00:00.000Z', end: '2021-01-18T13:00:00.000Z' };

const ERRORS: JsErrorGroup[] = [
  {
    fingerprint: 'fingerprint-type-error',
    type: 'TypeError',
    stacktrace: 'TypeError: x is undefined\n    at app.js:1:1',
    message: 'x is undefined',
    count: 2,
    lastSeen: '2021-01-18T12:30:00.000Z',
    histogram: [0, 1, 1, 0],
  },
  {
    fingerprint: 'fingerprint-range-error',
    type: 'RangeError',
    stacktrace: null,
    message: 'too deep',
    count: 1,
    lastSeen: null,
    histogram: [0, 0, 0, 1],
  },
];

const Wrapper = ({ children }: { children: React.ReactNode }) => {
  return (
    <I18nProvider>
      <EuiProvider>{children}</EuiProvider>
    </I18nProvider>
  );
};

const renderPanel = (
  errors = ERRORS,
  isLoading = false,
  compact: {
    maxRows?: number;
    viewAllHref?: string;
    histogramRange?: typeof HISTOGRAM_RANGE;
    sessionJsErrors?: number;
  } = {}
) => {
  return render(<JsErrorsPanel errors={errors} isLoading={isLoading} {...compact} />, {
    wrapper: Wrapper,
  });
};

const openError = (message: string) => {
  return fireEvent.click(screen.getByRole('button', { name: message }));
};

beforeEach(() => {
  mockOpenCreateAlert.mockClear();
  jest.mocked(useKibanaServices).mockReturnValue({
    uiSettings: createUiSettingsMock(),
  } as unknown as ReturnType<typeof useKibanaServices>);
});

describe('JsErrorsPanel', () => {
  it("starts the alert of a group from the view's filters and KQL query", () => {
    const filters = { browser: [{ value: 'Chrome', exclude: false }] };
    const kuery = 'user_agent.name : "Chrome"';
    render(
      <JsErrorsPanel
        errors={ERRORS}
        isLoading={false}
        serviceName="shop"
        environment="production"
        filters={filters}
        kuery={kuery}
      />,
      { wrapper: Wrapper }
    );

    fireEvent.click(screen.getAllByTestId('digitalExperienceErrorCreateAlert')[0]);

    expect(mockOpenCreateAlert).toHaveBeenCalledWith(
      expect.objectContaining({
        serviceName: 'shop',
        environment: 'production',
        filters,
        kuery,
        templateId: 'error_group_spike',
      })
    );
  });

  it('shows a row per error group with its type, message and occurrences', () => {
    renderPanel();

    expect(screen.getByRole('heading', { level: 2, name: 'Error groups' })).toBeInTheDocument();
    expect(screen.getAllByTestId('digitalExperienceError')).toHaveLength(2);
    expect(screen.getByRole('button', { name: 'x is undefined' })).toBeInTheDocument();
    expect(screen.getByText('TypeError')).toBeInTheDocument();
    expect(screen.getByText('app.js:1:1')).toBeInTheDocument();
    expect(screen.getByText('2')).toBeInTheDocument();
  });

  it("shows each group's occurrences over time when it knows the time range", () => {
    renderPanel(ERRORS, false, { histogramRange: HISTOGRAM_RANGE });

    expect(screen.getByText('Over time')).toBeInTheDocument();
    expect(
      screen.getAllByTestId('digitalExperienceErrorHistogram').map(({ textContent }) => textContent)
    ).toEqual(['0,1,1,0', '0,0,0,1']);
  });

  it('highlights the summary without redrawing the row charts', () => {
    const metrics = { total: 3, groups: 2, sessions: 2, pageViews: 10 };
    render(
      <JsErrorsPanel
        errors={ERRORS}
        histogramRange={HISTOGRAM_RANGE}
        summary={{ current: metrics, previous: metrics, histogram: [0, 1, 1, 1] }}
        isLoading={false}
      />,
      { wrapper: Wrapper }
    );
    const row = screen.getAllByTestId('digitalExperienceError')[0];
    jest.mocked(ErrorHistogram).mockClear();
    fireEvent.mouseEnter(row);
    expect(screen.getByText(ERRORS[0].fingerprint)).toBeVisible();
    fireEvent.mouseLeave(row);
    expect(screen.queryByText(ERRORS[0].fingerprint)).not.toBeInTheDocument();
    expect(ErrorHistogram).not.toHaveBeenCalled();
  });

  it('has no histogram without the time range, or in the compact list', () => {
    const { unmount } = renderPanel();
    expect(screen.queryByTestId('digitalExperienceErrorHistogram')).not.toBeInTheDocument();
    unmount();

    renderPanel(ERRORS, false, { maxRows: 1, histogramRange: HISTOGRAM_RANGE });
    expect(screen.queryByTestId('digitalExperienceErrorHistogram')).not.toBeInTheDocument();
  });

  it('opens the stack trace of an error group in a flyout', () => {
    renderPanel();

    openError('x is undefined');

    expect(screen.getByTestId('digitalExperienceErrorFlyout')).toBeInTheDocument();
    expect(screen.getByTestId('digitalExperienceErrorStacktrace')).toHaveTextContent(
      'at app.js:1:1'
    );
  });

  it('opens the group that was clicked when two groups share a type', () => {
    renderPanel([
      ERRORS[0],
      {
        ...ERRORS[0],
        fingerprint: 'fingerprint-other-frames',
        stacktrace: 'TypeError: y is null\n    at other.js:2:2',
        count: 1,
      },
    ]);

    fireEvent.click(screen.getAllByTestId('digitalExperienceError')[1]);

    expect(screen.getByTestId('digitalExperienceErrorStacktrace')).toHaveTextContent(
      'at other.js:2:2'
    );
  });

  it('shows the current counts of the open group and closes when a new response lacks it', () => {
    const panel = (errors: JsErrorGroup[], isLoading = false) => {
      return <JsErrorsPanel errors={errors} isLoading={isLoading} />;
    };
    const flyout = () => {
      return screen.queryByTestId('digitalExperienceErrorFlyout');
    };
    const { rerender } = render(panel(ERRORS), { wrapper: Wrapper });
    openError('x is undefined');

    rerender(panel([{ ...ERRORS[0], count: 7 }]));
    expect(flyout()).toHaveTextContent('7');

    rerender(panel([], true));
    rerender(panel(ERRORS));
    expect(flyout()).toBeInTheDocument();
    rerender(panel([ERRORS[1]]));
    expect(flyout()).not.toBeInTheDocument();

    rerender(panel(ERRORS));
    expect(flyout()).not.toBeInTheDocument();
  });

  it('pages through the groups and says when less frequent ones were left out', () => {
    const groups = Array.from({ length: 12 }, (_, index) => {
      return {
        ...ERRORS[0],
        fingerprint: `fingerprint-${index}`,
        type: `Error${index}`,
        count: 12 - index,
      };
    });
    render(<JsErrorsPanel errors={groups} hasMoreErrors isLoading={false} />, { wrapper: Wrapper });

    expect(screen.getAllByTestId('digitalExperienceError')).toHaveLength(10);
    expect(screen.getByText(/The 100 most frequent groups/)).toBeInTheDocument();
  });

  it('says so when an error group has no stack trace', () => {
    renderPanel();

    openError('too deep');

    expect(
      screen.getByText('These errors have no stack trace, so they are grouped by type and message')
    ).toBeInTheDocument();
    expect(screen.queryByTestId('digitalExperienceErrorStacktrace')).not.toBeInTheDocument();
  });

  it('names a group without a type', () => {
    renderPanel([{ ...ERRORS[0], type: null }]);

    expect(screen.getByText('Unknown error type')).toBeInTheDocument();
  });

  it('uses the first browser frame when the latest message is empty', () => {
    renderPanel([
      {
        ...ERRORS[0],
        message: '',
        stacktrace: 'submit@https://shop.test/assets/app.js?v=2:3:14\nnext@foo.js:3:4',
      },
    ]);
    expect(screen.getByTestId('digitalExperienceError')).toHaveTextContent('submit · app.js:3:14');
    expect(screen.getByText('TypeError')).toBeVisible();
  });

  it('lists only the first groups and links to all of them when compact', () => {
    renderPanel(ERRORS, false, { maxRows: 1, viewAllHref: '/errors' });

    expect(screen.getByRole('heading', { level: 2, name: 'Top JS errors' })).toBeInTheDocument();
    expect(screen.getAllByTestId('digitalExperienceError')).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'TypeError' })).toBeInTheDocument();
    expect(screen.getByText(/Grouped by type and stack trace/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'View all errors' })).toHaveAttribute(
      'href',
      '/errors'
    );
  });

  it('keeps the default compact empty state without a session total', () => {
    renderPanel([], false, { maxRows: 5 });

    expect(screen.getByTestId('digitalExperienceErrorsPanelEmpty')).toHaveTextContent(
      'No JS errors in this time range.'
    );
  });

  it('distinguishes recorded exceptions from the groups and link based on events', () => {
    renderPanel(ERRORS, false, { maxRows: 1, viewAllHref: '/errors', sessionJsErrors: 42 });

    expect(screen.getByText(/42 exceptions in session summaries/)).toHaveTextContent(
      /available events/
    );
    expect(screen.getByTestId('digitalExperienceErrorsViewAll')).toHaveTextContent(
      'View error groups'
    );
    expect(screen.getAllByTestId('digitalExperienceError')).toHaveLength(1);
    expect(screen.getByText('2')).toBeInTheDocument();
  });

  it('shows the exception total when there are no error events to group', () => {
    renderPanel([], false, { maxRows: 5, sessionJsErrors: 1 });

    expect(screen.getByText(/1 exception in session summaries/)).toBeInTheDocument();
    expect(screen.getByTestId('digitalExperienceErrorsPanelEmpty')).toHaveTextContent(
      'No JS error groups in the available events.'
    );
  });

  it('shows a spinner while loading', () => {
    renderPanel(ERRORS, true);

    expect(screen.getByTestId('digitalExperienceErrorsPanelLoading')).toBeInTheDocument();
  });

  it('shows the empty state without errors', () => {
    renderPanel([]);

    expect(screen.getByTestId('digitalExperienceErrorsPanelEmpty')).toBeInTheDocument();
    // No errors is good news, not missing instrumentation.
    expect(screen.queryByTestId('digitalExperienceErrorsPanelDocsLink')).not.toBeInTheDocument();
  });
});
