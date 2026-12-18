/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { useFilterScroll } from './use_filter_scroll';

function Panel({ tab, searching = false }: { tab: 'sessions' | 'overview'; searching?: boolean }) {
  const { scrollContainerRef, contentRef } = useFilterScroll(tab, searching);
  return (
    <div ref={scrollContainerRef} data-test-subj="scrollContainer">
      <div ref={contentRef} />
    </div>
  );
}

describe('useFilterScroll', () => {
  const container = () => screen.getByTestId('scrollContainer');
  afterEach(() => sessionStorage.clear());

  it('retries a clamped position as the accordion contents load, until the user scrolls', () => {
    const original = window.ResizeObserver;
    const disconnect = jest.fn();
    const observe = jest.fn();
    const observer = jest.fn().mockImplementation(() => ({ disconnect, observe }));
    window.ResizeObserver = observer;
    try {
      const panel = render(<Panel tab="sessions" searching />);
      let max = 80;
      let top = 0;
      Object.defineProperty(container(), 'scrollTop', {
        get: () => top,
        set: (value: number) => {
          top = Math.min(max, value);
        },
      });
      sessionStorage.setItem('xpack.digitalExperience.filters.sessions.scrollTop', '417');
      panel.rerender(<Panel tab="sessions" />);
      expect(top).toBe(80);
      fireEvent.scroll(container());
      max = 300;
      observer.mock.calls[0][0]();
      expect(top).toBe(300);
      expect(disconnect).not.toHaveBeenCalled();
      fireEvent.scroll(container(), { target: { scrollTop: 150 } });
      expect(disconnect).toHaveBeenCalled();
      panel.unmount();
      expect(sessionStorage.getItem('xpack.digitalExperience.filters.sessions.scrollTop')).toBe(
        '150'
      );
    } finally {
      window.ResizeObserver = original;
    }
  });

  it('restores each tab independently without storing the position of search results', () => {
    const first = render(<Panel tab="sessions" />);
    fireEvent.scroll(container(), { target: { scrollTop: 417 } });
    first.rerender(<Panel tab="sessions" searching />);
    expect(container().scrollTop).toBe(0);
    fireEvent.scroll(container(), { target: { scrollTop: 93 } });
    first.rerender(<Panel tab="sessions" />);
    expect(container().scrollTop).toBe(417);
    first.unmount();

    const other = render(<Panel tab="overview" />);
    expect(container().scrollTop).toBe(0);
    fireEvent.scroll(container(), { target: { scrollTop: 222 } });
    other.unmount();

    render(<Panel tab="sessions" />);
    expect(container().scrollTop).toBe(417);
  });

  it('saves the last position before a page reload', () => {
    render(<Panel tab="overview" />);
    fireEvent.scroll(container(), { target: { scrollTop: 123 } });
    fireEvent(window, new Event('pagehide'));
    expect(sessionStorage.getItem('xpack.digitalExperience.filters.overview.scrollTop')).toBe(
      '123'
    );
  });
});
