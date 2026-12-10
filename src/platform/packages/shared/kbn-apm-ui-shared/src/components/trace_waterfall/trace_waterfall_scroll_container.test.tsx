/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { EuiThemeProvider } from '@elastic/eui';
import type { TraceItem } from '@kbn/apm-types';
import { APP_MAIN_SCROLL_CONTAINER_ID } from '@kbn/core-chrome-layout-constants';
import { act, fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { TraceWaterfall } from '.';
import { ACCORDION_HEIGHT, BORDER_THICKNESS } from './trace_item_row';

// jsdom has no layout, so rows keep the measurement cache's default height and the
// waterfall gets a fixed width. The List itself is real so that scrolling drives rendering.
jest.mock('react-virtualized', () => ({
  ...jest.requireActual('react-virtualized'),
  CellMeasurer: ({ children }: { children: React.ReactNode }) => children,
}));

jest.mock('@elastic/eui', () => ({
  ...jest.requireActual('@elastic/eui'),
  EuiAutoSizer: ({
    children,
  }: {
    children: (size: { width: number; height: number }) => React.ReactNode;
  }) => children({ width: 800, height: 600 }),
}));

const ROW_HEIGHT = ACCORDION_HEIGHT + BORDER_THICKNESS;
const VIEWPORT_HEIGHT = 5 * ROW_HEIGHT;
const SPAN_COUNT = 100;
const ROW_COUNT = SPAN_COUNT + 1;

const rootItem: TraceItem = {
  id: 'transaction-1',
  parentId: undefined,
  traceId: 'trace-1',
  name: 'Root transaction',
  serviceName: 'test-service',
  duration: 1000,
  timestampUs: 0,
  errors: [],
  spanLinksCount: { incoming: 0, outgoing: 0 },
  docType: 'transaction',
};

const traceItems: TraceItem[] = [
  rootItem,
  ...Array.from({ length: SPAN_COUNT }, (_, index): TraceItem => ({
    ...rootItem,
    id: `span-${index + 1}`,
    parentId: rootItem.id,
    name: `Span ${index + 1}`,
    duration: 10,
    timestampUs: index,
    docType: 'span',
  })),
];

const toRect = (top: number, height: number): DOMRect =>
  ({
    top,
    bottom: top + height,
    left: 0,
    right: 800,
    x: 0,
    y: top,
    width: 800,
    height,
    toJSON: () => ({}),
  }) as DOMRect;

describe('TraceWaterfall in the main app scroll container', () => {
  let scrollContainer: HTMLDivElement;
  let scrollTop: number;

  beforeEach(() => {
    scrollTop = 0;
    scrollContainer = document.createElement('div');
    scrollContainer.id = APP_MAIN_SCROLL_CONTAINER_ID;
    Object.defineProperty(scrollContainer, 'scrollTop', { get: () => scrollTop });
    document.body.appendChild(scrollContainer);

    // The container shows VIEWPORT_HEIGHT pixels, and its content moves up as it scrolls.
    jest
      .spyOn(Element.prototype, 'getBoundingClientRect')
      .mockImplementation(function (this: Element) {
        return this === scrollContainer ? toRect(0, VIEWPORT_HEIGHT) : toRect(-scrollTop, 0);
      });
  });

  afterEach(() => {
    jest.restoreAllMocks();
    scrollContainer.remove();
  });

  it('renders spans that scroll into view in the main app scroll container', () => {
    render(
      <EuiThemeProvider>
        <TraceWaterfall traceItems={traceItems} scrollStrategy="window" showAccordion={false} />
      </EuiThemeProvider>,
      { container: scrollContainer.appendChild(document.createElement('div')) }
    );

    expect(screen.getByText('Span 1')).toBeInTheDocument();
    expect(screen.queryByText(`Span ${SPAN_COUNT}`)).not.toBeInTheDocument();

    act(() => {
      scrollTop = ROW_COUNT * ROW_HEIGHT - VIEWPORT_HEIGHT;
      fireEvent.scroll(scrollContainer);
    });

    expect(screen.getByText(`Span ${SPAN_COUNT}`)).toBeInTheDocument();
    expect(screen.queryByText('Span 1')).not.toBeInTheDocument();
  });
});
