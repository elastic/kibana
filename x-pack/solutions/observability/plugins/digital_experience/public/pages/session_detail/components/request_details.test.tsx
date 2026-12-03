/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import type { SessionRequest } from '../../../../common/sessions';
import { RequestDetails } from './request_details';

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

const renderDetails = (request: Partial<SessionRequest>, traceHref: string | undefined) =>
  render(
    <EuiProvider>
      <RequestDetails
        request={{ ...REQUEST, ...request }}
        offsetMs={0}
        typeLabel="Fetch"
        traceHref={traceHref}
      />
    </EuiProvider>
  );

describe('RequestDetails trace', () => {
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
});
