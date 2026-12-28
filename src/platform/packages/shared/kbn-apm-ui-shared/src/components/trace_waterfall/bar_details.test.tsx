/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import { BarDetails } from './bar_details';

jest.mock('../../utils', () => ({
  asDuration: (value: number) => `${value} ms`,
  asInteger: (value: number) => value.toLocaleString('en-US'),
}));
jest.mock('./trace_waterfall_context', () => ({
  useTraceWaterfallContext: jest.fn(),
}));

import { useTraceWaterfallContext } from './trace_waterfall_context';
import type { TraceWaterfallItem } from './use_trace_waterfall';

describe('BarDetails', () => {
  afterAll(() => {
    jest.clearAllMocks();
  });

  beforeAll(() => {
    (useTraceWaterfallContext as jest.Mock).mockReturnValue({
      getRelatedErrorsHref: undefined,
    });
  });

  const mockItem = {
    name: 'Test Span',
    duration: 1234,
    errors: [],
    spanLinksCount: { incoming: 0, outgoing: 0 },
  } as unknown as TraceWaterfallItem;

  it('renders icon', () => {
    const { getByTestId } = render(
      <BarDetails item={{ ...mockItem, icon: 'database' }} left={10} />
    );
    expect(getByTestId('apmBarDetailsIcon')).toBeInTheDocument();
  });

  it('renders the span name and formatted duration', () => {
    const { getByText } = render(<BarDetails item={mockItem} left={10} />);
    expect(getByText('Test Span')).toBeInTheDocument();
    expect(getByText('1234 ms')).toBeInTheDocument();
  });

  it('applies correct min-width style based on left prop', () => {
    const { container } = render(<BarDetails item={mockItem} left={30} />);
    const flexGroup = container.querySelector('.euiFlexGroup');
    expect(flexGroup).toHaveStyle(`min-width: 70%`);
  });

  it('does not set negative min-width', () => {
    const { container } = render(<BarDetails item={mockItem} left={150} />);
    const flexGroup = container.querySelector('.euiFlexGroup');
    expect(flexGroup).toHaveStyle(`min-width: 0%`);
  });

  it('keeps the details on a single line so a multi-word result cannot grow the row', () => {
    const { container, getByText } = render(
      <BarDetails item={{ ...mockItem, result: 'HTTP 2xx' }} left={10} />
    );
    expect(getByText('HTTP 2xx')).toBeInTheDocument();
    expect(container.querySelector('.euiFlexGroup')).toHaveStyle('white-space: nowrap');
  });

  it('applies 8px margin-right to the last EuiFlexItem', () => {
    const { container } = render(<BarDetails item={mockItem} left={10} />);
    const flexItems = container.querySelectorAll('.euiFlexGroup > .euiFlexItem');
    const lastFlexItem = flexItems[flexItems.length - 1];
    expect(window.getComputedStyle(lastFlexItem).marginRight).toBe('8px');
  });

  describe('in case of errors', () => {
    it('renders errors icon in case of errors', () => {
      const mockItemWithError = {
        ...mockItem,
        errors: [{ errorDocId: 'error-doc-id-1' }],
      } as unknown as TraceWaterfallItem;
      const { getByTestId } = render(<BarDetails item={mockItemWithError} left={10} />);
      expect(getByTestId('apmBarDetailsErrorIcon')).toBeInTheDocument();
    });

    describe('and error click event', () => {
      beforeAll(() => {
        (useTraceWaterfallContext as jest.Mock).mockReturnValue({
          onErrorClick: () => {},
        });
      });
      it('renders errors button icont', () => {
        const mockItemWithError = {
          ...mockItem,
          errors: [{ errorDocId: 'error-doc-id-1' }],
        } as unknown as TraceWaterfallItem;
        const { getByTestId } = render(<BarDetails item={mockItemWithError} left={10} />);
        expect(getByTestId('apmBarDetailsErrorBadge')).toBeInTheDocument();
      });
    });

    // errorSource drives the waterfall routing: 'unprocessedOtel' opens the span flyout while
    // 'apm' and 'mixed' go to the Errors page. The click-handler tests inject errorSource
    // themselves, so this is the only coverage of how the badge classifies a row.
    describe('and the error badge classifies the row', () => {
      const onErrorClick = jest.fn();

      beforeEach(() => {
        onErrorClick.mockClear();
        (useTraceWaterfallContext as jest.Mock).mockReturnValue({ onErrorClick });
      });

      const clickErrorBadge = async (errors: TraceWaterfallItem['errors']) => {
        const user = userEvent.setup();
        const item = {
          ...mockItem,
          id: 'span-1',
          traceId: 'trace-1',
          errors,
        } as unknown as TraceWaterfallItem;

        const { getByTestId } = render(<BarDetails item={item} left={10} />);
        await user.click(getByTestId('apmBarDetailsErrorBadge'));

        return onErrorClick.mock.calls[0][0];
      };

      it('reports "apm" when every error is a classic APM error', async () => {
        const payload = await clickErrorBadge([
          { errorDocId: 'error-doc-id-1', source: 'apm' },
          { errorDocId: 'error-doc-id-2', source: 'apm' },
        ]);

        expect(payload.errorSource).toBe('apm');
      });

      it('reports "unprocessedOtel" when every error is an unprocessed OTel exception', async () => {
        const payload = await clickErrorBadge([
          { errorDocId: 'error-doc-id-1', source: 'unprocessedOtel' },
          { errorDocId: 'error-doc-id-2', source: 'unprocessedOtel' },
        ]);

        expect(payload.errorSource).toBe('unprocessedOtel');
      });

      it('reports "mixed" when the row carries both kinds', async () => {
        const payload = await clickErrorBadge([
          { errorDocId: 'error-doc-id-1', source: 'apm' },
          { errorDocId: 'error-doc-id-2', source: 'unprocessedOtel' },
        ]);

        expect(payload.errorSource).toBe('mixed');
      });

      it('passes the single error document through when the row has exactly one error', async () => {
        const payload = await clickErrorBadge([
          {
            errorDocId: 'error-doc-id-1',
            errorDocIndex: 'logs-generic.otel-default',
            source: 'unprocessedOtel',
          },
        ]);

        expect(payload).toEqual({
          traceId: 'trace-1',
          docId: 'span-1',
          errorCount: 1,
          errorDocId: 'error-doc-id-1',
          docIndex: 'logs-generic.otel-default',
          errorSource: 'unprocessedOtel',
        });
      });

      it('omits the error document reference when the row has more than one error', async () => {
        const payload = await clickErrorBadge([
          { errorDocId: 'error-doc-id-1', errorDocIndex: 'logs-apm.error-default', source: 'apm' },
          { errorDocId: 'error-doc-id-2', errorDocIndex: 'logs-apm.error-default', source: 'apm' },
        ]);

        expect(payload.errorDocId).toBeUndefined();
        expect(payload.docIndex).toBeUndefined();
        expect(payload.errorCount).toBe(2);
      });
    });

    describe('and related errors href', () => {
      beforeAll(() => {
        (useTraceWaterfallContext as jest.Mock).mockReturnValue({
          getRelatedErrorsHref: () => {},
        });
      });

      describe('and only has 1 error', () => {
        const mockItemWithError = {
          ...mockItem,
          errors: [{ errorDocId: 'error-doc-id-1' }],
        } as unknown as TraceWaterfallItem;

        it('renders errors badge in with the correct string', () => {
          const { getByTestId, getByText } = render(
            <BarDetails item={mockItemWithError} left={10} />
          );
          expect(getByTestId('apmBarDetailsErrorBadge')).toBeInTheDocument();
          expect(getByText('View error')).toBeInTheDocument();
        });
      });

      describe('and has more than 1 error', () => {
        const errorCount = 2;
        const mockItemWithError = {
          ...mockItem,
          errors: [{ errorDocId: 'error-doc-id-1' }, { errorDocId: 'error-doc-id-2' }],
        } as unknown as TraceWaterfallItem;

        it('renders errors badge in with the correct string', () => {
          const { getByTestId, getByText } = render(
            <BarDetails item={mockItemWithError} left={10} />
          );
          expect(getByTestId('apmBarDetailsErrorBadge')).toBeInTheDocument();
          expect(getByText(`View ${errorCount} errors`)).toBeInTheDocument();
        });
      });
    });
  });

  describe('in case of failure or error', () => {
    const mockItemWithFailure = {
      ...mockItem,
      status: {
        fieldName: 'fieldName',
        value: 'Error',
      },
    } as unknown as TraceWaterfallItem;

    it('renders failure badge', () => {
      const { getByTestId } = render(<BarDetails item={mockItemWithFailure} left={10} />);
      const badgeElement = getByTestId('apmBarDetailsFailureBadge');
      expect(badgeElement).toBeInTheDocument();
      expect(badgeElement).toHaveTextContent(mockItemWithFailure.status?.value ?? '');
    });

    it('shows failure badge tooltip on hover', async () => {
      const user = userEvent.setup();
      const { getByTestId } = render(<BarDetails item={mockItemWithFailure} left={10} />);

      await user.hover(getByTestId('apmBarDetailsFailureBadge'));

      await waitFor(() => {
        const tooltipElement = getByTestId('apmBarDetailsFailureTooltip');
        expect(tooltipElement).toBeInTheDocument();
        expect(tooltipElement).toHaveTextContent(
          `${mockItemWithFailure.status?.fieldName} = ${mockItemWithFailure.status?.value}`
        );
      });
    });
  });

  describe('in case of orphan spans', () => {
    const mockOrphanItem = {
      ...mockItem,
      isOrphan: true,
    } as unknown as TraceWaterfallItem;

    it('renders an orphan span icon', () => {
      const { getByTestId } = render(<BarDetails item={mockOrphanItem} left={10} />);

      const orphanIcon = getByTestId('apmBarDetailsOrphanIcon');

      expect(orphanIcon).toBeInTheDocument();
      expect(orphanIcon).toHaveTextContent('Orphan');
    });

    it('shows a tooltip on hover', async () => {
      const user = userEvent.setup();
      const { getByTestId, getByText } = render(<BarDetails item={mockOrphanItem} left={10} />);

      await user.hover(getByTestId('apmBarDetailsOrphanIcon'));

      await waitFor(() => {
        expect(getByTestId('apmBarDetailsOrphanTooltip')).toBeInTheDocument();

        const tooltipContent = getByText(
          'This span is orphaned due to missing trace context and has been reparented to the root to restore the execution flow'
        );
        expect(tooltipContent).toBeInTheDocument();
      });
    });
  });

  describe('in case of span links', () => {
    it('does not render SpanLinksBadge when both incoming and outgoing counts are zero', () => {
      const mockItemWithNoSpanLinks = {
        ...mockItem,
        id: 'test-span-id',
        spanLinksCount: { incoming: 0, outgoing: 0 },
      } as unknown as TraceWaterfallItem;

      const { queryByTestId } = render(<BarDetails item={mockItemWithNoSpanLinks} left={10} />);
      expect(queryByTestId('spanLinksBadge_test-span-id')).not.toBeInTheDocument();
    });

    it('renders SpanLinksBadge with correct count for single span link', () => {
      const mockItemWithSpanLinks = {
        ...mockItem,
        id: 'test-span-id',
        spanLinksCount: { incoming: 1, outgoing: 0 },
      } as unknown as TraceWaterfallItem;

      const { getByTestId, getByText } = render(
        <BarDetails item={mockItemWithSpanLinks} left={10} />
      );
      const badge = getByTestId('spanLinksBadge_test-span-id');
      expect(badge).toBeInTheDocument();
      expect(getByText('1 Span link')).toBeInTheDocument();
    });

    it('renders SpanLinksBadge with correct count for multiple span links', () => {
      const mockItemWithSpanLinks = {
        ...mockItem,
        id: 'test-span-id',
        spanLinksCount: { incoming: 2, outgoing: 3 },
      } as unknown as TraceWaterfallItem;

      const { getByTestId, getByText } = render(
        <BarDetails item={mockItemWithSpanLinks} left={10} />
      );
      const badge = getByTestId('spanLinksBadge_test-span-id');
      expect(badge).toBeInTheDocument();
      expect(getByText('5 Span links')).toBeInTheDocument();
    });

    it('shows tooltip with correct counts on hover', async () => {
      const user = userEvent.setup();
      const mockItemWithSpanLinks = {
        ...mockItem,
        id: 'test-span-id',
        spanLinksCount: { incoming: 3, outgoing: 5 },
      } as unknown as TraceWaterfallItem;

      const { getByTestId, getByText } = render(
        <BarDetails item={mockItemWithSpanLinks} left={10} />
      );
      const badge = getByTestId('spanLinksBadge_test-span-id');

      await user.hover(badge);

      await waitFor(() => {
        expect(getByText('8 Span links found')).toBeInTheDocument();
        expect(getByText('3 incoming')).toBeInTheDocument();
        expect(getByText('5 outgoing')).toBeInTheDocument();
      });
    });

    describe('when onClick is provided in context', () => {
      it('calls onClick with item id and flyoutDetailTab when badge is clicked', async () => {
        const user = userEvent.setup();
        const onClickMock = jest.fn();

        (useTraceWaterfallContext as jest.Mock).mockReturnValue({
          onClick: onClickMock,
        });

        const mockItemWithSpanLinks = {
          ...mockItem,
          id: 'test-span-id',
          spanLinksCount: { incoming: 2, outgoing: 3 },
        } as unknown as TraceWaterfallItem;

        const { getByTestId } = render(<BarDetails item={mockItemWithSpanLinks} left={10} />);
        const badge = getByTestId('spanLinksBadge_test-span-id');

        await user.click(badge);

        expect(onClickMock).toHaveBeenCalledTimes(1);
        expect(onClickMock).toHaveBeenCalledWith('test-span-id', { flyoutDetailTab: 'span_links' });
      });

      it('does not pass onClick to SpanLinksBadge when context onClick is undefined', () => {
        (useTraceWaterfallContext as jest.Mock).mockReturnValue({
          onClick: undefined,
        });

        const mockItemWithSpanLinks = {
          ...mockItem,
          id: 'test-span-id',
          spanLinksCount: { incoming: 2, outgoing: 3 },
        } as unknown as TraceWaterfallItem;

        const { getByTestId } = render(<BarDetails item={mockItemWithSpanLinks} left={10} />);
        const badge = getByTestId('spanLinksBadge_test-span-id');

        expect(badge).not.toHaveAttribute('aria-label');
      });
    });
  });

  describe('in case of sync badge', () => {
    it('renders "blocking" badge for nodejs agent with sync=true', () => {
      const mockItemWithSync = {
        ...mockItem,
        sync: true,
        agentName: 'nodejs',
      } as unknown as TraceWaterfallItem;

      const { getByText } = render(<BarDetails item={mockItemWithSync} left={10} />);
      expect(getByText('blocking')).toBeInTheDocument();
    });

    it('renders "blocking" badge for rum-js agent with sync=true', () => {
      const mockItemWithSync = {
        ...mockItem,
        sync: true,
        agentName: 'rum-js',
      } as unknown as TraceWaterfallItem;

      const { getByText } = render(<BarDetails item={mockItemWithSync} left={10} />);
      expect(getByText('blocking')).toBeInTheDocument();
    });

    it('renders "blocking" badge for js-base agent with sync=true', () => {
      const mockItemWithSync = {
        ...mockItem,
        sync: true,
        agentName: 'js-base',
      } as unknown as TraceWaterfallItem;

      const { getByText } = render(<BarDetails item={mockItemWithSync} left={10} />);
      expect(getByText('blocking')).toBeInTheDocument();
    });

    it('renders "async" badge for go agent with sync=false', () => {
      const mockItemWithSync = {
        ...mockItem,
        sync: false,
        agentName: 'go',
      } as unknown as TraceWaterfallItem;

      const { getByText } = render(<BarDetails item={mockItemWithSync} left={10} />);
      expect(getByText('async')).toBeInTheDocument();
    });

    it('renders "async" badge for python agent with sync=false', () => {
      const mockItemWithSync = {
        ...mockItem,
        sync: false,
        agentName: 'python',
      } as unknown as TraceWaterfallItem;

      const { getByText } = render(<BarDetails item={mockItemWithSync} left={10} />);
      expect(getByText('async')).toBeInTheDocument();
    });

    it('renders "async" badge for php agent with sync=false', () => {
      const mockItemWithSync = {
        ...mockItem,
        sync: false,
        agentName: 'php',
      } as unknown as TraceWaterfallItem;

      const { getByText } = render(<BarDetails item={mockItemWithSync} left={10} />);
      expect(getByText('async')).toBeInTheDocument();
    });

    it('does not render badge when sync is undefined', () => {
      const mockItemWithoutSync = {
        ...mockItem,
        sync: undefined,
        agentName: 'nodejs',
      } as unknown as TraceWaterfallItem;

      const { queryByText } = render(<BarDetails item={mockItemWithoutSync} left={10} />);
      expect(queryByText('blocking')).not.toBeInTheDocument();
      expect(queryByText('async')).not.toBeInTheDocument();
    });

    it('does not render badge when agentName is missing', () => {
      const mockItemWithoutAgent = {
        ...mockItem,
        sync: true,
        agentName: undefined,
      } as unknown as TraceWaterfallItem;

      const { queryByText } = render(<BarDetails item={mockItemWithoutAgent} left={10} />);
      expect(queryByText('blocking')).not.toBeInTheDocument();
      expect(queryByText('async')).not.toBeInTheDocument();
    });

    it('does not render badge for nodejs with sync=false (mismatched condition)', () => {
      const mockItemWithMismatch = {
        ...mockItem,
        sync: false,
        agentName: 'nodejs',
      } as unknown as TraceWaterfallItem;

      const { queryByText } = render(<BarDetails item={mockItemWithMismatch} left={10} />);
      expect(queryByText('blocking')).not.toBeInTheDocument();
      expect(queryByText('async')).not.toBeInTheDocument();
    });

    it('does not render badge for python with sync=true (mismatched condition)', () => {
      const mockItemWithMismatch = {
        ...mockItem,
        sync: true,
        agentName: 'python',
      } as unknown as TraceWaterfallItem;

      const { queryByText } = render(<BarDetails item={mockItemWithMismatch} left={10} />);
      expect(queryByText('blocking')).not.toBeInTheDocument();
      expect(queryByText('async')).not.toBeInTheDocument();
    });

    it('does not render badge when both sync and agentName are undefined (OTEL without metadata)', () => {
      const mockOtelItem = {
        ...mockItem,
        sync: undefined,
        agentName: undefined,
      } as unknown as TraceWaterfallItem;

      const { queryByText } = render(<BarDetails item={mockOtelItem} left={10} />);
      expect(queryByText('blocking')).not.toBeInTheDocument();
      expect(queryByText('async')).not.toBeInTheDocument();
    });

    it('shows tooltip on hover for sync badge', async () => {
      const user = userEvent.setup();
      const mockItemWithSync = {
        ...mockItem,
        sync: true,
        agentName: 'nodejs',
      } as unknown as TraceWaterfallItem;

      const { getByText } = render(<BarDetails item={mockItemWithSync} left={10} />);
      const badge = getByText('blocking');

      await user.hover(badge);

      await waitFor(() => {
        expect(
          getByText('Indicates whether the span was executed synchronously or asynchronously.')
        ).toBeInTheDocument();
      });
    });
  });

  describe('in case of missing destination', () => {
    const mockItemWithMissingDestination = {
      ...mockItem,
      missingDestination: true,
    } as unknown as TraceWaterfallItem;

    it('renders missing destination icon when missingDestination is true', () => {
      const { getByTestId } = render(
        <BarDetails item={mockItemWithMissingDestination} left={10} />
      );
      expect(getByTestId('apmBarDetailsMissingDestinationIcon')).toBeInTheDocument();
    });

    it('does not render missing destination icon when missingDestination is false', () => {
      const item = {
        ...mockItem,
        missingDestination: false,
      } as unknown as TraceWaterfallItem;
      const { queryByTestId } = render(<BarDetails item={item} left={10} />);
      expect(queryByTestId('apmBarDetailsMissingDestinationIcon')).not.toBeInTheDocument();
    });

    it('does not render missing destination icon when missingDestination is undefined', () => {
      const { queryByTestId } = render(<BarDetails item={mockItem} left={10} />);
      expect(queryByTestId('apmBarDetailsMissingDestinationIcon')).not.toBeInTheDocument();
    });

    it('shows a tooltip on hover', async () => {
      const user = userEvent.setup();
      const { getByTestId, getByText } = render(
        <BarDetails item={mockItemWithMissingDestination} left={10} />
      );

      await user.hover(getByTestId('apmBarDetailsMissingDestinationIcon'));

      await waitFor(() => {
        expect(getByTestId('apmBarDetailsMissingDestinationTooltip')).toBeInTheDocument();
        expect(
          getByText(
            'This exit span is missing the span.destination.service.resource field which might prevent linking it to downstream transactions on features that depend on this information. i.e.: Service map. Make sure the instrumentation of this exit span follows OTel Semantic Conventions'
          )
        ).toBeInTheDocument();
      });
    });
  });

  describe('in case of cold start', () => {
    it('renders cold start badge when coldstart is true', () => {
      const mockItemWithColdStart = {
        ...mockItem,
        coldstart: true,
      } as unknown as TraceWaterfallItem;

      const { getByText } = render(<BarDetails item={mockItemWithColdStart} left={10} />);
      expect(getByText('cold start')).toBeInTheDocument();
    });

    it('does not render cold start badge when coldstart is false', () => {
      const mockItemWithColdStart = {
        ...mockItem,
        coldstart: false,
      } as unknown as TraceWaterfallItem;

      const { queryByText } = render(<BarDetails item={mockItemWithColdStart} left={10} />);
      expect(queryByText('cold start')).not.toBeInTheDocument();
    });

    it('does not render cold start badge when coldstart is undefined', () => {
      const mockItemWithColdStart = {
        ...mockItem,
        coldstart: undefined,
      } as unknown as TraceWaterfallItem;

      const { queryByText } = render(<BarDetails item={mockItemWithColdStart} left={10} />);
      expect(queryByText('cold start')).not.toBeInTheDocument();
    });
  });

  describe('in case of token usage', () => {
    it('renders input and output token badges when present', () => {
      const mockItemWithTokens = {
        ...mockItem,
        inputTokens: 19,
        outputTokens: 58,
      } as unknown as TraceWaterfallItem;

      const { getByTestId, getByText } = render(<BarDetails item={mockItemWithTokens} left={10} />);
      expect(getByTestId('apmBarDetailsInputTokensBadge')).toBeInTheDocument();
      expect(getByTestId('apmBarDetailsOutputTokensBadge')).toBeInTheDocument();
      expect(getByText('input.tokens: 19')).toBeInTheDocument();
      expect(getByText('output.tokens: 58')).toBeInTheDocument();
    });

    it('does not render token badges when token fields are missing', () => {
      const { queryByTestId } = render(<BarDetails item={mockItem} left={10} />);
      expect(queryByTestId('apmBarDetailsInputTokensBadge')).not.toBeInTheDocument();
      expect(queryByTestId('apmBarDetailsOutputTokensBadge')).not.toBeInTheDocument();
    });
  });

  describe('in case of service name badge', () => {
    it('renders service name badge when serviceName is present', () => {
      const mockItemWithServiceName = {
        ...mockItem,
        serviceName: 'my-service',
      } as unknown as TraceWaterfallItem;

      const { getByTestId, getByText } = render(
        <BarDetails item={mockItemWithServiceName} left={10} />
      );
      expect(getByTestId('apmBarDetailsServiceNameBadge')).toBeInTheDocument();
      expect(getByText('my-service')).toBeInTheDocument();
    });

    it('does not render service name badge when serviceName is empty', () => {
      const mockItemWithoutServiceName = {
        ...mockItem,
        serviceName: '',
      } as unknown as TraceWaterfallItem;

      const { queryByTestId } = render(<BarDetails item={mockItemWithoutServiceName} left={10} />);
      expect(queryByTestId('apmBarDetailsServiceNameBadge')).not.toBeInTheDocument();
    });

    it('does not render service name badge when serviceName is undefined', () => {
      const mockItemWithoutServiceName = {
        ...mockItem,
        serviceName: undefined,
      } as unknown as TraceWaterfallItem;

      const { queryByTestId } = render(<BarDetails item={mockItemWithoutServiceName} left={10} />);
      expect(queryByTestId('apmBarDetailsServiceNameBadge')).not.toBeInTheDocument();
    });

    describe('when getServiceBadgeHref is provided in context', () => {
      const mockItemWithServiceName = {
        ...mockItem,
        serviceName: 'my-service',
      } as unknown as TraceWaterfallItem;

      beforeEach(() => {
        (useTraceWaterfallContext as jest.Mock).mockReturnValue({
          getServiceBadgeHref: (serviceName: string) => `/services/${serviceName}/overview`,
        });
      });

      it('renders the badge as a link with the correct href', () => {
        const { getByTestId } = render(<BarDetails item={mockItemWithServiceName} left={10} />);
        const badge = getByTestId('apmBarDetailsServiceNameBadge');
        expect(badge).toHaveAttribute('href', '/services/my-service/overview');
      });

      it('renders the correct aria-label', () => {
        const { getByTestId } = render(<BarDetails item={mockItemWithServiceName} left={10} />);
        const badge = getByTestId('apmBarDetailsServiceNameBadge');
        expect(badge).toHaveAttribute('aria-label', 'Go to my-service service overview');
      });

      it('sets data-prevent-row-click to prevent the row click handler from firing', () => {
        const { getByTestId } = render(<BarDetails item={mockItemWithServiceName} left={10} />);
        expect(getByTestId('apmBarDetailsServiceNameBadge')).toHaveAttribute(
          'data-prevent-row-click'
        );
      });
    });

    describe('when getServiceBadgeHref is not provided in context', () => {
      beforeEach(() => {
        (useTraceWaterfallContext as jest.Mock).mockReturnValue({
          getServiceBadgeHref: undefined,
        });
      });

      it('renders the badge without href', () => {
        const mockItemWithServiceName = {
          ...mockItem,
          serviceName: 'my-service',
        } as unknown as TraceWaterfallItem;

        const { getByTestId } = render(<BarDetails item={mockItemWithServiceName} left={10} />);
        expect(getByTestId('apmBarDetailsServiceNameBadge')).not.toHaveAttribute('href');
      });

      it('does not render aria-label', () => {
        const mockItemWithServiceName = {
          ...mockItem,
          serviceName: 'my-service',
        } as unknown as TraceWaterfallItem;

        const { getByTestId } = render(<BarDetails item={mockItemWithServiceName} left={10} />);
        expect(getByTestId('apmBarDetailsServiceNameBadge')).not.toHaveAttribute('aria-label');
      });
    });
  });
});
