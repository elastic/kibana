/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook, waitFor } from '@testing-library/react';
import React from 'react';
import { ObjectFlyoutContext, type ObjectNavigation } from './object_navigation';
import { useOpenObjectInPlace } from './use_open_object_in_place';

const mockNavigateToUrl = jest.fn();
const mockOpenOwnershipObject = jest.fn();
jest.mock('./ownership_flyout_host', () => ({
  openOwnershipObject: (...args: unknown[]) => mockOpenOwnershipObject(...args),
}));
jest.mock('../../hooks/use_kibana', () => ({
  useKibana: () => ({
    services: {
      application: { navigateToUrl: mockNavigateToUrl, getUrlForApp: () => '/x' },
      focusedSignificantEventService: {},
      isServerless: false,
    },
  }),
}));

describe('useOpenObjectInPlace', () => {
  beforeEach(() => jest.clearAllMocks());

  it('opens its own flyout over the page when the host has none, never navigating', async () => {
    const { result } = renderHook(() => useOpenObjectInPlace());

    result.current({ kind: 'service', id: 'payments-api' });

    await waitFor(() =>
      expect(mockOpenOwnershipObject).toHaveBeenCalledWith(
        { kind: 'service', id: 'payments-api' },
        expect.objectContaining({ isServerless: false })
      )
    );
    expect(mockNavigateToUrl).not.toHaveBeenCalled();
  });

  it('uses the host flyouts when it has them', () => {
    const open = jest.fn();
    const { result } = renderHook(() => useOpenObjectInPlace(), {
      wrapper: ({ children }: { children: React.ReactNode }) => (
        <ObjectFlyoutContext.Provider value={{ open } as unknown as ObjectNavigation}>
          {children}
        </ObjectFlyoutContext.Provider>
      ),
    });

    result.current({ kind: 'team', id: 'checkout' });

    expect(open).toHaveBeenCalledWith({ kind: 'team', id: 'checkout' });
    expect(mockOpenOwnershipObject).not.toHaveBeenCalled();
  });
});
