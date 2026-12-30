/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen, within } from '@testing-library/react';
import { chartPluginMock } from '@kbn/charts-plugin/public/mocks';
import { KibanaContextProvider } from '@kbn/kibana-react-plugin/public';
import type { MetricSeriesPoint } from '@kbn/entity-inventory-plugin/common';
import {
  AlertCountCell,
  EmptyCellValue,
  EntityCell,
  MetricNotAvailable,
} from './entity_table_cells';
import {
  ALERT_COUNT_UNKNOWN_LABEL,
  METRIC_NOT_AVAILABLE_LABEL,
  NO_VALUE_LABEL,
  getActiveAlertsBadgeLabel,
} from './translations';

const DATE_FORMAT = 'YYYY-MM-DD';

const SERIES: MetricSeriesPoint[] = [
  { x: '2026-12-08T00:00:00.000Z', y: 0.5 },
  { x: '2026-12-08T00:01:00.000Z', y: 0.95 },
];

const renderCell = (props: Partial<React.ComponentProps<typeof EntityCell>>) =>
  render(
    <KibanaContextProvider services={{ charts: chartPluginMock.createStartContract() }}>
      <EntityCell value="value" kind="attribute" dateFormat={DATE_FORMAT} {...props} />
    </KibanaContextProvider>
  );

describe('EmptyCellValue', () => {
  it('shows a dash to sighted users and "No value" to screen readers', () => {
    render(<EmptyCellValue />);

    expect(screen.getByText('-')).toHaveAttribute('aria-hidden', 'true');
    expect(screen.getByText(NO_VALUE_LABEL)).toBeInTheDocument();
  });
});

describe('MetricNotAvailable', () => {
  it('shows N/A', () => {
    render(<MetricNotAvailable />);

    expect(screen.getByText(METRIC_NOT_AVAILABLE_LABEL)).toBeInTheDocument();
  });
});

describe('AlertCountCell', () => {
  const ALERT_COUNT_BADGE_TEST_SUBJ = 'entityInventoryAlertCountBadge';

  it.each([1, 3])('shows %p alerts in a danger badge', (count) => {
    render(<AlertCountCell value={count} />);

    const badge = screen.getByTestId(ALERT_COUNT_BADGE_TEST_SUBJ);
    expect(badge).toHaveTextContent(getActiveAlertsBadgeLabel(count));
    expect(badge.className).toContain('euiBadge-danger');
  });

  it('shows no alerts in a success badge', () => {
    render(<AlertCountCell value={0} />);

    const badge = screen.getByTestId(ALERT_COUNT_BADGE_TEST_SUBJ);
    expect(badge).toHaveTextContent(getActiveAlertsBadgeLabel(0));
    expect(badge.className).toContain('euiBadge-success');
  });

  it('renders a badge that is neither a button nor a link', () => {
    render(<AlertCountCell value={3} />);

    expect(screen.getByTestId(ALERT_COUNT_BADGE_TEST_SUBJ)).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  it.each([null, undefined])('shows the unknown placeholder without a badge for %p', (value) => {
    render(<AlertCountCell value={value} />);

    expect(screen.getByText(METRIC_NOT_AVAILABLE_LABEL)).toHaveAttribute('aria-hidden', 'true');
    expect(screen.getByText(ALERT_COUNT_UNKNOWN_LABEL)).toBeInTheDocument();
    expect(screen.queryByTestId(ALERT_COUNT_BADGE_TEST_SUBJ)).not.toBeInTheDocument();
  });
});

describe('EntityCell', () => {
  it('formats a last seen value with the date format', () => {
    const { container } = renderCell({ kind: 'last_seen', value: '2026-10-30T12:00:00.000Z' });

    expect(container).toHaveTextContent(/^2026-10-30$/);
  });

  it('shows the placeholder for a last seen cell without a value', () => {
    renderCell({ kind: 'last_seen', value: null });

    expect(screen.getByText(NO_VALUE_LABEL)).toBeInTheDocument();
  });

  it.each(['id', 'identity', 'attribute', undefined] as const)(
    'shows a %s cell as plain text',
    (kind) => {
      const { container } = renderCell({ kind, value: '2026-10-30T12:00:00.000Z' });

      expect(container).toHaveTextContent(/^2026-10-30T12:00:00.000Z$/);
    }
  );

  it('joins the values of a multi-value attribute', () => {
    renderCell({ value: ['10.0.0.1', 'fe80::1'] });

    expect(screen.getByText('10.0.0.1, fe80::1')).toBeInTheDocument();
  });

  it.each([null, undefined, []])('shows the placeholder for the empty value %p', (value) => {
    renderCell({ value });

    expect(screen.getByText(NO_VALUE_LABEL)).toBeInTheDocument();
  });

  it('formats a metric cell with its unit', () => {
    const { container } = renderCell({ kind: 'metric', value: 0.95, unit: 'percent' });

    expect(container).toHaveTextContent(/^95%$/);
  });

  it.each([null, undefined])('shows N/A for a metric cell with value %p', (value) => {
    renderCell({ kind: 'metric', value, unit: 'percent' });

    expect(screen.getByText(METRIC_NOT_AVAILABLE_LABEL)).toBeInTheDocument();
  });

  describe('metric sparkline', () => {
    const renderMetricCell = (props: Partial<React.ComponentProps<typeof EntityCell>>) =>
      renderCell({ kind: 'metric', value: 0.95, unit: 'percent', ...props });

    it('shows the value and, beside it, the chart of its series', () => {
      const { container } = renderMetricCell({ series: SERIES });

      expect(container).toHaveTextContent(/^95%$/);
      // jsdom draws no canvas, so the chart is observable only as its container.
      expect(
        within(screen.getByTestId('entityInventoryMetricSparkline')).getByRole(
          'graphics-document',
          { hidden: true }
        )
      ).toBeInTheDocument();
    });

    it('hides the sparkline from screen readers', () => {
      renderMetricCell({ series: SERIES });

      expect(screen.getByTestId('entityInventoryMetricSparkline')).toHaveAttribute(
        'aria-hidden',
        'true'
      );
    });

    it('shows only N/A, without a sparkline, for a metric without a value', () => {
      renderMetricCell({ value: null, series: SERIES, isSeriesLoading: true });

      expect(screen.getByText(METRIC_NOT_AVAILABLE_LABEL)).toBeInTheDocument();
      expect(screen.queryByTestId('entityInventoryMetricSparkline')).not.toBeInTheDocument();
    });
  });
});
