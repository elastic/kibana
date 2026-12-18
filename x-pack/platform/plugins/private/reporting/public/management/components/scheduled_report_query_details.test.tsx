/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import { ScheduledReportQueryDetails } from './scheduled_report_query_details';

describe('ScheduledReportQueryDetails', () => {
  it('renders nothing without locator params', () => {
    const { container } = render(<ScheduledReportQueryDetails />);
    expect(container).toBeEmptyDOMElement();
  });

  it('renders query, filters, time range, data view and columns', () => {
    render(
      <ScheduledReportQueryDetails
        locatorParams={[
          {
            id: 'DISCOVER_APP_LOCATOR',
            version: '9.0.0',
            params: {
              query: { query: 'status:500', language: 'kuery' },
              filters: [{ meta: { key: 'host', params: { query: 'a' } } }],
              timeRange: { from: 'now-15m', to: 'now' },
              dataViewId: 'logs-*',
              columns: ['@timestamp', 'message'],
            },
          },
        ]}
      />
    );
    expect(screen.getByTestId('scheduledReportQuery')).toHaveTextContent('KUERY: status:500');
    expect(screen.getByText('host: a')).toBeInTheDocument();
    expect(screen.getByText('now-15m → now')).toBeInTheDocument();
    expect(screen.getByText('logs-*')).toBeInTheDocument();
    expect(screen.getByText('@timestamp, message')).toBeInTheDocument();
  });

  it('shows ES|QL queries', () => {
    render(
      <ScheduledReportQueryDetails
        locatorParams={[
          {
            id: 'DISCOVER_APP_LOCATOR',
            version: '9.0.0',
            params: { query: { esql: 'FROM logs-* | LIMIT 10' } },
          },
        ]}
      />
    );
    expect(screen.getByTestId('scheduledReportQuery')).toHaveTextContent('ES|QL: FROM logs-*');
  });
});
