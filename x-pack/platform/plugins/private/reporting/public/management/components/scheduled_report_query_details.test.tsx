/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import type { Filter } from '@kbn/es-query';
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

  it('omits the filters row when every filter is disabled', () => {
    render(
      <ScheduledReportQueryDetails
        locatorParams={locator({
          query: { query: 'a:1', language: 'kuery' },
          filters: [{ meta: { key: 'host', disabled: true, params: { query: 'a' } } }],
        })}
      />
    );
    expect(screen.queryByText('Filters')).not.toBeInTheDocument();
    expect(screen.queryByText('host: a')).not.toBeInTheDocument();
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
    const f = (filter: unknown) => filter as Filter;

    it('uses the alias when set, keeping the negation', () => {
      expect(getFilterLabel(f({ meta: { alias: 'My filter', key: 'a' } }))).toBe('My filter');
      expect(getFilterLabel(f({ meta: { alias: 'My filter', key: 'a', negate: true } }))).toBe(
        'NOT My filter'
      );
    });
    it('reads the value from the query when meta.params is empty', () => {
      expect(
        getFilterLabel(
          f({
            meta: { key: 'DestCountry', type: 'phrase' },
            query: { match_phrase: { DestCountry: 'IT' } },
          })
        )
      ).toBe('DestCountry: IT');
    });
    it('handles negated, exists and range filters', () => {
      expect(getFilterLabel(f({ meta: { key: 'a', negate: true, params: { query: 'x' } } }))).toBe(
        'NOT a: x'
      );
      expect(getFilterLabel(f({ meta: { key: 'a', type: 'exists' } }))).toBe('a: exists');
      expect(
        getFilterLabel(f({ meta: { key: 'n', type: 'range', params: { gte: 1, lt: 5 } } }))
      ).toBe('n: 1 – 5');
    });
    it('renders combined filters with their relation, skipping disabled children', () => {
      const child = (key: string, value: string, extra = {}) => ({
        meta: { key, type: 'phrase', params: { query: value }, ...extra },
      });
      expect(
        getFilterLabel(
          f({
            meta: {
              type: 'combined',
              relation: 'OR',
              params: [child('a', '1'), child('b', '2')],
            },
          })
        )
      ).toBe('(a: 1 OR b: 2)');
      expect(
        getFilterLabel(
          f({
            meta: {
              type: 'combined',
              relation: 'AND',
              negate: true,
              params: [child('a', '1'), child('b', '2', { disabled: true })],
            },
          })
        )
      ).toBe('NOT a: 1');
    });
    it('returns undefined for disabled filters and empty combined groups', () => {
      expect(getFilterLabel(f({ meta: { key: 'a', disabled: true } }))).toBeUndefined();
      expect(
        getFilterLabel(f({ meta: { type: 'combined', relation: 'OR', params: [] } }))
      ).toBeUndefined();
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
