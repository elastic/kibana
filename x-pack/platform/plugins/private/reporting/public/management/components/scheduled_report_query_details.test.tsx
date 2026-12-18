/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import type { SerializableRecord } from '@kbn/utility-types';
import { useKibana } from '@kbn/reporting-public';
import {
  ScheduledReportQueryDetails,
  getFilterLabel,
  getTimeRangeLabel,
} from './scheduled_report_query_details';

jest.mock('@kbn/reporting-public', () => ({ useKibana: jest.fn() }));

const getDataView = jest.fn();

const locator = (params: SerializableRecord) => [
  { id: 'DISCOVER_APP_LOCATOR', version: '9.0.0', params },
];

describe('ScheduledReportQueryDetails', () => {
  beforeEach(() => {
    getDataView.mockReset().mockResolvedValue({ getName: () => 'Flights' });
    jest.mocked(useKibana).mockReturnValue({
      services: { data: { dataViews: { get: getDataView } } },
    } as unknown as ReturnType<typeof useKibana>);
  });

  it('renders nothing without locator params', () => {
    const { container } = render(<ScheduledReportQueryDetails />);
    expect(container).toBeEmptyDOMElement();
  });

  it('renders KQL query, filters, time range, resolved data view name and columns', async () => {
    render(
      <ScheduledReportQueryDetails
        locatorParams={locator({
          query: { query: 'status:500', language: 'kuery' },
          filters: [{ meta: { key: 'host', type: 'phrase', params: { query: 'a' } } }],
          timeRange: { from: 'now-15m', to: 'now' },
          dataViewId: 'abc-123',
          columns: ['@timestamp', 'message'],
        })}
      />
    );
    expect(screen.getByText('KQL')).toBeInTheDocument();
    expect(screen.getByTestId('scheduledReportQuery')).toHaveTextContent('status:500');
    expect(screen.getByText('host: a')).toBeInTheDocument();
    expect(screen.getByText('Last 15 minutes')).toBeInTheDocument();
    expect(screen.getByText('@timestamp, message')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText('Flights')).toBeInTheDocument());
    expect(getDataView).toHaveBeenCalledWith('abc-123');
  });

  it('shows ES|QL queries', () => {
    render(
      <ScheduledReportQueryDetails
        locatorParams={locator({ query: { esql: 'FROM logs-* | LIMIT 10' } })}
      />
    );
    expect(screen.getByText('ES|QL')).toBeInTheDocument();
    expect(screen.getByTestId('scheduledReportQuery')).toHaveTextContent('FROM logs-*');
  });

  it('shows an Open in Discover button that calls openInApp', () => {
    const openInApp = jest.fn();
    render(
      <ScheduledReportQueryDetails
        locatorParams={locator({ query: { esql: 'FROM logs-*' } })}
        openInApp={openInApp}
      />
    );
    screen.getByTestId('scheduledReportOpenInDiscover').click();
    expect(openInApp).toHaveBeenCalledTimes(1);
  });

  describe('getFilterLabel', () => {
    it('uses the alias when set', () => {
      expect(getFilterLabel({ meta: { alias: 'My filter', key: 'a' } })).toBe('My filter');
    });
    it('reads the value from the query when meta.params is empty', () => {
      expect(
        getFilterLabel({
          meta: { key: 'DestCountry', type: 'phrase' },
          query: { match_phrase: { DestCountry: 'IT' } },
        })
      ).toBe('DestCountry: IT');
    });
    it('handles negated, exists and range filters', () => {
      expect(getFilterLabel({ meta: { key: 'a', negate: true, params: { query: 'x' } } })).toBe(
        'NOT a: x'
      );
      expect(getFilterLabel({ meta: { key: 'a', type: 'exists' } })).toBe('a: exists');
      expect(
        getFilterLabel({ meta: { key: 'n', type: 'range', params: { gte: 1, lt: 5 } } })
      ).toBe('n: 1 – 5');
    });
  });

  describe('getTimeRangeLabel', () => {
    it('humanizes simple relative ranges', () => {
      expect(getTimeRangeLabel({ from: 'now-1h', to: 'now' })).toBe('Last 1 hour');
      expect(getTimeRangeLabel({ from: 'now-7d', to: 'now' })).toBe('Last 7 days');
    });
    it('falls back to the raw range', () => {
      expect(getTimeRangeLabel({ from: 'now-2920h', to: 'now-2919h' })).toBe(
        'now-2920h → now-2919h'
      );
    });
  });
});
