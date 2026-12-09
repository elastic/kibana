/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook, act } from '@testing-library/react';
import { fireEvent, render, screen } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import React from 'react';
import { useConfirmOwnershipRecord } from './use_confirm_ownership_record';

const mockAddSuccess = jest.fn();
const mockOpen = jest.fn();
const mockNavigateToUrl = jest.fn();
jest.mock('./use_open_object_in_place', () => ({ useOpenObjectInPlace: () => mockOpen }));
const mockAcceptTeam = jest.fn();
const mockAcceptService = jest.fn();
jest.mock('@kbn/react-kibana-mount', () => ({ toMountPoint: (node: unknown) => node }));
jest.mock('@kbn/nightshift-shared', () => ({
  getNightshiftCapabilities: () => ({ canShow: true, canManage: true }),
}));
jest.mock('../../data/ownership/use_ownership_api', () => ({
  useOwnershipApiActions: () => ({
    acceptTeam: { mutateAsync: mockAcceptTeam },
    acceptService: { mutateAsync: mockAcceptService },
  }),
}));
jest.mock('../../hooks/use_kibana', () => ({
  useKibana: () => ({
    services: {
      application: {
        capabilities: { nightshift: { show: true, manage: true } },
        getUrlForApp: (app: string, { path }: { path: string }) => `/app/${app}${path}`,
        navigateToUrl: mockNavigateToUrl,
      },
      notifications: { toasts: { addSuccess: mockAddSuccess } },
    },
  }),
}));

describe('useConfirmOwnershipRecord', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockAcceptTeam.mockResolvedValue({});
    mockAcceptService.mockResolvedValue({});
  });

  it('accepts the team (which refreshes the ownership lists) and toasts a link to Teams', async () => {
    const { result } = renderHook(() => useConfirmOwnershipRecord());

    await act(() => result.current.confirm('team', 'checkout', 'Checkout'));

    expect(mockAcceptTeam).toHaveBeenCalledWith({ id: 'checkout' });
    const toast = mockAddSuccess.mock.calls[0][0];
    expect(toast.title).toBe('Confirmed Checkout');
    render(
      <EuiProvider>
        <I18nProvider>{toast.text}</I18nProvider>
      </EuiProvider>
    );
    expect(screen.getByText(/Add more details in/)).toBeInTheDocument();
    expect(screen.getByTestId('nightshiftConfirmedToastLink')).toHaveTextContent('Teams');
    expect(screen.getByTestId('nightshiftConfirmedToastLink')).toHaveAttribute(
      'href',
      expect.stringContaining('/teams?team=checkout')
    );
  });

  it('opens the flyout in place from the toast link, without navigating', async () => {
    const { result } = renderHook(() => useConfirmOwnershipRecord());
    await act(() => result.current.confirm('team', 'checkout', 'Checkout'));
    render(
      <EuiProvider>
        <I18nProvider>{mockAddSuccess.mock.calls[0][0].text}</I18nProvider>
      </EuiProvider>
    );

    fireEvent.click(screen.getByTestId('nightshiftConfirmedToastLink'));

    expect(mockOpen).toHaveBeenCalledWith({ kind: 'team', id: 'checkout' });
    expect(mockNavigateToUrl).not.toHaveBeenCalled();
  });

  it('leaves a ctrl-click to the browser (a new tab)', async () => {
    const { result } = renderHook(() => useConfirmOwnershipRecord());
    await act(() => result.current.confirm('service', 'payments-api'));
    render(
      <EuiProvider>
        <I18nProvider>{mockAddSuccess.mock.calls[0][0].text}</I18nProvider>
      </EuiProvider>
    );

    fireEvent.click(screen.getByTestId('nightshiftConfirmedToastLink'), { ctrlKey: true });

    expect(mockOpen).not.toHaveBeenCalled();
  });

  it('accepts a service and links to Services', async () => {
    const { result } = renderHook(() => useConfirmOwnershipRecord());

    await act(() => result.current.confirm('service', 'payments-api'));

    expect(mockAcceptService).toHaveBeenCalledWith({ id: 'payments-api' });
    const toast = mockAddSuccess.mock.calls[0][0];
    expect(toast.title).toBe('Confirmed payments-api');
    render(
      <EuiProvider>
        <I18nProvider>{toast.text}</I18nProvider>
      </EuiProvider>
    );
    expect(screen.getByTestId('nightshiftConfirmedToastLink')).toHaveTextContent('Services');
    expect(screen.getByTestId('nightshiftConfirmedToastLink')).toHaveAttribute(
      'href',
      expect.stringContaining('/services?service=payments-api')
    );
  });

  it('does not toast when the write fails (the write toasts its own error)', async () => {
    mockAcceptTeam.mockRejectedValue(new Error('no'));
    const { result } = renderHook(() => useConfirmOwnershipRecord());

    await act(() => result.current.confirm('team', 'checkout', 'Checkout'));

    expect(mockAddSuccess).not.toHaveBeenCalled();
  });
});
