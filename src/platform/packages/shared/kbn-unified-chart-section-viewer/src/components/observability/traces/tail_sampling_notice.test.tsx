/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { TailSamplingNotice } from './tail_sampling_notice';

const open = () => fireEvent.click(screen.getByTestId('traceLatencyMapTailSamplingNotice'));

describe('TailSamplingNotice', () => {
  it('shows a badge, and the explanation only once it is clicked', () => {
    render(<TailSamplingNotice docsHref="https://docs.test/sampling" tracesPageHref="/apm" />);
    expect(screen.getByTestId('traceLatencyMapTailSamplingNotice')).toHaveTextContent(
      'Tail-based sampling'
    );
    expect(screen.queryByTestId('traceLatencyMapTailSamplingPopover')).not.toBeInTheDocument();

    open();
    expect(screen.getByTestId('traceLatencyMapTailSamplingPopover')).toHaveTextContent(
      /counts and failure rates may not reflect all requests/
    );
  });

  it('links the docs and the APM traces page', () => {
    render(
      <TailSamplingNotice docsHref="https://docs.test/sampling" tracesPageHref="/app/apm/traces" />
    );
    open();
    expect(screen.getByTestId('traceLatencyMapTailSamplingDocsLink')).toHaveAttribute(
      'href',
      'https://docs.test/sampling'
    );
    expect(screen.getByTestId('traceLatencyMapTailSamplingTracesLink')).toHaveAttribute(
      'href',
      '/app/apm/traces'
    );
  });

  it('leaves out a link it has no address for', () => {
    render(<TailSamplingNotice docsHref="https://docs.test/sampling" />);
    open();
    expect(screen.getByTestId('traceLatencyMapTailSamplingDocsLink')).toBeInTheDocument();
    expect(screen.queryByTestId('traceLatencyMapTailSamplingTracesLink')).not.toBeInTheDocument();
  });
});
