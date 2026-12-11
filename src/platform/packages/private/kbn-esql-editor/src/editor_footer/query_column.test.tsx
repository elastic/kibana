/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { render, renderHook, screen } from '@testing-library/react';
import { useEuiTheme } from '@elastic/eui';
import { QueryColumn } from './query_column';

const QUERY = ' from index | stats woof = avg(meow) by meow';

// The query only counts as expandable when its text overflows its container.
const mockTextOverflow = (isOverflowing: boolean) => {
  Object.defineProperty(HTMLElement.prototype, 'scrollWidth', {
    configurable: true,
    value: isOverflowing ? 400 : 100,
  });
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', {
    configurable: true,
    value: 200,
  });
};

describe('Querystring column', () => {
  afterEach(() => {
    // Back to the getters jsdom inherits
    delete (HTMLElement.prototype as unknown as Record<string, unknown>).scrollWidth;
    delete (HTMLElement.prototype as unknown as Record<string, unknown>).offsetWidth;
  });

  it('should not render the expanded button for large viewports', async () => {
    render(<QueryColumn containerWidth={900} queryString={QUERY} isOnReducedSpaceLayout={false} />);
    expect(
      screen.queryByTestId('ESQLEditor-queryList-queryString-expanded')
    ).not.toBeInTheDocument();
  });

  it('should render the expanded button for small viewports', async () => {
    mockTextOverflow(true);
    render(<QueryColumn containerWidth={40} queryString={QUERY} isOnReducedSpaceLayout={true} />);
    expect(screen.getByTestId('ESQLEditor-queryList-queryString-expanded')).toBeInTheDocument();
  });

  describe('the indent of the query', () => {
    const { result } = renderHook(() => useEuiTheme());
    const { size } = result.current.euiTheme;

    const indentOf = (isOnReducedSpaceLayout: boolean) => {
      render(
        <QueryColumn
          containerWidth={900}
          queryString={QUERY}
          isOnReducedSpaceLayout={isOnReducedSpaceLayout}
        />
      );
      return window.getComputedStyle(screen.getByText(QUERY.trim())).paddingLeft;
    };

    it('lines up with rows that have an expand button when there is none, on a wide layout', () => {
      mockTextOverflow(false);

      expect(indentOf(false)).toBe(size.xl);
    });

    it('has no indent when there is no expand button, on a narrow layout', () => {
      mockTextOverflow(false);

      expect(indentOf(true)).toBe('0px');
    });

    it.each([false, true])(
      'sits after the expand button when there is one (narrow layout: %s)',
      (isOnReducedSpaceLayout) => {
        mockTextOverflow(true);

        expect(indentOf(isOnReducedSpaceLayout)).toBe(size.s);
      }
    );
  });
});
