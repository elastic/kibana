/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act } from '@testing-library/react';
import { openOwnershipObject, type OwnershipFlyoutHostDeps } from './ownership_flyout_host';

const mockOpen = jest.fn();
let mockOnClosed: (() => void) | undefined;

jest.mock('./ownership_flyouts', () => ({
  ObjectFlyoutProvider: ({
    children,
    onClosed,
  }: {
    children: React.ReactNode;
    onClosed: () => void;
  }) => {
    mockOnClosed = onClosed;
    return <div data-test-subj="mockProvider">{children}</div>;
  },
}));
jest.mock('./object_navigation', () => ({ useOpenObject: () => mockOpen }));

const deps = {
  coreStart: { rendering: { addContext: (node: React.ReactNode) => node } },
  pluginsStart: {},
  focusedSignificantEventService: {},
  isServerless: false,
} as unknown as OwnershipFlyoutHostDeps;

describe('openOwnershipObject', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    mockOpen.mockClear();
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('mounts one host outside the page, opens the object, and removes it on close', () => {
    act(() => openOwnershipObject({ kind: 'team', id: 'cloud' }, deps));
    expect(mockOpen).toHaveBeenCalledWith({ kind: 'team', id: 'cloud' });
    expect(document.querySelectorAll('[data-test-subj="mockProvider"]')).toHaveLength(1);

    // A second request reuses the open host and stacks on it.
    act(() => openOwnershipObject({ kind: 'service', id: 'shipping' }, deps));
    expect(mockOpen).toHaveBeenLastCalledWith({ kind: 'service', id: 'shipping' });
    expect(document.querySelectorAll('[data-test-subj="mockProvider"]')).toHaveLength(1);

    act(() => {
      mockOnClosed?.();
      jest.runAllTimers();
    });
    expect(document.querySelectorAll('[data-test-subj="mockProvider"]')).toHaveLength(0);

    // After closing, the next request mounts a fresh host.
    act(() => openOwnershipObject({ kind: 'team', id: 'sre' }, deps));
    expect(document.querySelectorAll('[data-test-subj="mockProvider"]')).toHaveLength(1);
    act(() => {
      mockOnClosed?.();
      jest.runAllTimers();
    });
  });
});
