/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, renderHook, screen } from '@testing-library/react';
import {
  PageFilterNote,
  SelectedPageFiltersProvider,
  useIsHttpUnfiltered,
  usePageFilterNote,
  withNote,
  type PageFilterName,
} from './page_filter_support';

const wrapperOf =
  (selected: readonly PageFilterName[]) =>
  ({ children }: { children: React.ReactNode }) => (
    <SelectedPageFiltersProvider value={selected}>{children}</SelectedPageFiltersProvider>
  );

describe('page filter support', () => {
  it('says URL contains is not applied by the panels whose events carry no URL', () => {
    const { result } = renderHook(() => usePageFilterNote('topClicks'), {
      wrapper: wrapperOf(['pageContains']),
    });

    expect(result.current).toMatch(/URL contains isn't applied/);
  });

  it('applies the page route in those panels, and with no page filter says nothing', () => {
    expect(
      renderHook(() => usePageFilterNote('topClicks'), { wrapper: wrapperOf(['pageUrl']) }).result
        .current
    ).toBeUndefined();
    expect(renderHook(() => usePageFilterNote('versions')).result.current).toBeUndefined();
  });

  it('notes the versions for either page filter, as no page filter narrows their requests', () => {
    const noteOf = (...selected: PageFilterName[]) =>
      renderHook(() => usePageFilterNote('versions'), { wrapper: wrapperOf(selected) }).result
        .current;

    expect(noteOf('pageUrl')).toMatch(/page filter doesn't apply to failed HTTP requests/);
    expect(noteOf('pageContains')).toMatch(/URL contains isn't applied/);
    // URL contains says more, so it says it when both are selected.
    expect(noteOf('pageUrl', 'pageContains')).toMatch(/URL contains isn't applied/);
  });

  it('tells the HTTP requests are not narrowed under any page filter', () => {
    expect(renderHook(() => useIsHttpUnfiltered()).result.current).toBe(false);
    expect(
      renderHook(() => useIsHttpUnfiltered(), { wrapper: wrapperOf(['pageUrl']) }).result.current
    ).toBe(true);
  });

  it('renders the note as a line, or nothing', () => {
    const { unmount } = render(<PageFilterNote panel="coreWebVitals" data-test-subj="note" />, {
      wrapper: wrapperOf(['pageContains']),
    });
    expect(screen.getByTestId('note')).toHaveTextContent(/but no URL/);
    unmount();

    render(<PageFilterNote panel="coreWebVitals" data-test-subj="note" />);
    expect(screen.queryByTestId('note')).toBeNull();
  });

  it('adds the note after a subtitle, and drops what is not there', () => {
    expect(withNote('Subtitle.', 'Note.')).toBe('Subtitle. Note.');
    expect(withNote(undefined, 'Note.')).toBe('Note.');
    expect(withNote('Subtitle.', undefined)).toBe('Subtitle.');
    expect(withNote(undefined, undefined)).toBeUndefined();
  });
});
