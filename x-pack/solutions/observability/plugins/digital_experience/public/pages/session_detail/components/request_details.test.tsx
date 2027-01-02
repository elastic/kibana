/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { apmSharedMock } from '@kbn/apm-shared/public/mocks';
import { KibanaContextProvider } from '@kbn/kibana-react-plugin/public';
import type { SessionRequest } from '../../../../common/sessions';
import { RequestDetails, TraceLink } from './request_details';

const REQUEST: SessionRequest = {
  url: 'https://shop.example.com/api/items',
  initiatorType: 'fetch',
  method: 'GET',
  statusCode: 200,
  failed: false,
  startTime: '2021-01-18T12:30:00.000Z',
  durationMs: 120,
  phases: null,
  timingWithheld: false,
  cached: false,
  transferSize: null,
  decodedBodySize: null,
  renderBlocking: false,
  protocol: null,
  traceId: 'a'.repeat(32),
  spanId: 'b'.repeat(16),
  visitIndex: 0,
};

const TRACE_HREF = `/app/apm/link-to/trace/${'a'.repeat(32)}`;

const DISCOVER_HREF = '/app/discover#/?esql=trace';

const renderDetails = (
  request: Partial<SessionRequest>,
  traceHref: string | undefined,
  discoverTraceHref?: string
) =>
  render(
    <EuiProvider>
      <KibanaContextProvider services={{ apmShared: apmSharedMock.createStartContract() }}>
        <RequestDetails
          request={{ ...REQUEST, ...request }}
          offsetMs={0}
          typeLabel="Fetch"
          traceHref={traceHref}
          discoverTraceHref={discoverTraceHref}
        />
      </KibanaContextProvider>
    </EuiProvider>
  );

describe('RequestDetails trace', () => {
  it('shows the request waterfall and keeps a link to the full trace', () => {
    renderDetails(
      {
        backendSpanCount: 1,
        openableInApm: true,
        url: 'https://shop.example.com/api/items?token=private#detail',
      },
      TRACE_HREF
    );
    fireEvent.click(screen.getByTestId('digitalExperienceRequestTraceLink'));
    expect(screen.getByRole('heading', { name: 'GET /api/items' })).toBeVisible();
    expect(screen.getByTestId('digitalExperienceTraceFlyout')).toHaveTextContent('HTTP 200');
    expect(screen.getByTestId('digitalExperienceTraceFlyout')).not.toHaveTextContent('private');
    expect(screen.getByTestId('trace-waterfall-with-fetching')).toHaveTextContent('a'.repeat(32));
    expect(screen.getByRole('link', { name: 'Open in APM' })).toHaveAttribute('href', TRACE_HREF);
  });

  it('links the trace of a request whose backend spans were not counted, with no claim about them', () => {
    renderDetails({}, TRACE_HREF);

    const link = screen.getByTestId('digitalExperienceRequestTraceLink');
    expect(link).toHaveAttribute('href', TRACE_HREF);
    expect(link).toHaveTextContent('View trace');
    expect(link).not.toHaveTextContent('backend');
    expect(
      screen.queryByTestId('digitalExperienceRequestTraceLinkNoBackend')
    ).not.toBeInTheDocument();
  });

  it('says how many backend spans the trace has', () => {
    renderDetails({ backendSpanCount: 3 }, TRACE_HREF);

    expect(screen.getByTestId('digitalExperienceRequestTraceLink')).toHaveTextContent(
      'View trace (3 backend spans)'
    );
  });

  it('says it in the singular for one span', () => {
    renderDetails({ backendSpanCount: 1 }, TRACE_HREF);

    expect(screen.getByTestId('digitalExperienceRequestTraceLink')).toHaveTextContent(
      'View trace (1 backend span)'
    );
  });

  it('does not link a trace that no backend service wrote a span for, and says why', () => {
    renderDetails({ backendSpanCount: 0 }, TRACE_HREF);

    expect(screen.queryByTestId('digitalExperienceRequestTraceLink')).not.toBeInTheDocument();
    const note = screen.getByTestId('digitalExperienceRequestTraceLinkNoBackend');
    expect(note).toHaveTextContent('No backend spans in its trace.');
    expect(note).toHaveTextContent('may not be instrumented');
    expect(note).toHaveTextContent('CORS');
  });

  it('shows nothing about the trace where the user cannot open APM', () => {
    renderDetails({ backendSpanCount: 0 }, undefined);

    expect(screen.queryByTestId('digitalExperienceRequestTraceLink')).not.toBeInTheDocument();
    expect(
      screen.queryByTestId('digitalExperienceRequestTraceLinkNoBackend')
    ).not.toBeInTheDocument();
  });

  it('links the spans of a trace APM cannot open to Discover, not to APM, and says why', () => {
    renderDetails({ backendSpanCount: 2, openableInApm: false }, TRACE_HREF, DISCOVER_HREF);

    const link = screen.getByTestId('digitalExperienceRequestTraceLinkDiscover');
    expect(link).toHaveAttribute('href', DISCOVER_HREF);
    expect(link).toHaveTextContent('View spans in Discover (2 backend spans)');
    expect(link).toHaveAttribute('title', expect.stringContaining('APM cannot open this trace'));
    expect(screen.queryByTestId('digitalExperienceRequestTraceLink')).not.toBeInTheDocument();
  });

  it('opens the waterfall instead of Discover when both destinations are available', () => {
    renderDetails({ backendSpanCount: 2, openableInApm: true }, TRACE_HREF, DISCOVER_HREF);

    fireEvent.click(screen.getByTestId('digitalExperienceRequestTraceLink'));
    expect(screen.getByTestId('digitalExperienceOpenInApmLink')).toHaveAttribute(
      'href',
      TRACE_HREF
    );
    expect(
      screen.queryByTestId('digitalExperienceRequestTraceLinkDiscover')
    ).not.toBeInTheDocument();
  });

  it('shows nothing for a trace APM cannot open where the user cannot open Discover', () => {
    renderDetails({ backendSpanCount: 2, openableInApm: false }, TRACE_HREF, undefined);

    expect(screen.queryByTestId('digitalExperienceRequestTraceLink')).not.toBeInTheDocument();
    expect(
      screen.queryByTestId('digitalExperienceRequestTraceLinkDiscover')
    ).not.toBeInTheDocument();
  });
});

describe('TraceLink of an error or a frustration signal', () => {
  const renderLink = (openableInApm: boolean | undefined, discoverHref?: string) =>
    render(
      <EuiProvider>
        <KibanaContextProvider services={{ apmShared: apmSharedMock.createStartContract() }}>
          <TraceLink
            isEvent
            href={TRACE_HREF}
            discoverHref={discoverHref}
            source={{
              traceId: 'a'.repeat(32),
              startTime: '2021-01-18T12:30:00.000Z',
              durationMs: 0,
              backendSpanCount: 0,
            }}
            openableInApm={openableInApm}
            data-test-subj="digitalExperienceEventTraceLink"
          />
        </KibanaContextProvider>
      </EuiProvider>
    );

  it('keeps the plain link when the trace has no backend span and APM is not known to fail', () => {
    renderLink(undefined);

    const link = screen.getByTestId('digitalExperienceEventTraceLink');
    expect(link).toHaveTextContent('View trace');
    expect(link).not.toHaveTextContent('backend span');
    expect(
      screen.queryByTestId('digitalExperienceEventTraceLinkNoBackend')
    ).not.toBeInTheDocument();
    expect(screen.queryByText(/traceparent/)).not.toBeInTheDocument();
  });

  it('links the spans of a trace APM cannot open to Discover, without the propagation help', () => {
    renderLink(false, DISCOVER_HREF);

    const link = screen.getByTestId('digitalExperienceEventTraceLinkDiscover');
    expect(link).toHaveAttribute('href', DISCOVER_HREF);
    expect(link).toHaveTextContent('View spans in Discover');
    expect(link).not.toHaveTextContent('backend span');
    expect(screen.queryByTestId('digitalExperienceEventTraceLink')).not.toBeInTheDocument();
    expect(screen.queryByText(/traceparent/)).not.toBeInTheDocument();
  });
});
