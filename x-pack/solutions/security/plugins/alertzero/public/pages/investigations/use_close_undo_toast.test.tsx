/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { coreMock } from '@kbn/core/public/mocks';
import { KibanaContextProvider } from '@kbn/kibana-react-plugin/public';
import { CLOSE_UNDO_TOAST_LIFETIME_MS, useCloseUndoToast } from './use_close_undo_toast';

const mockSetStatus = jest.fn();

jest.mock('@kbn/agentic-investigations-plugin/public', () => ({
  useSetInvestigationStatus: () => ({ mutateAsync: mockSetStatus }),
}));

const TOAST = { id: 'toast-1' };

interface ShownToast {
  title: string;
  actionProps: { primary: { onClick: () => void; children: string } };
  toastLifeTimeMs: number;
}

const setup = () => {
  const core = coreMock.createStart();
  const { toasts } = core.notifications;
  toasts.addSuccess.mockReturnValue(TOAST);
  const onUndone = jest.fn();
  const wrapper: React.FC<React.PropsWithChildren<{}>> = ({ children }) => (
    <KibanaContextProvider services={core}>{children}</KibanaContextProvider>
  );
  const { result } = renderHook(() => useCloseUndoToast({ onUndone }), { wrapper });
  const shownToast = () => toasts.addSuccess.mock.calls[0][0] as unknown as ShownToast;

  return { toasts, onUndone, showClosedToast: result.current, shownToast };
};

const clickUndo = ({ actionProps: { primary } }: ShownToast) => act(() => primary.onClick());

describe('useCloseUndoToast', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockSetStatus.mockResolvedValue({});
  });

  it('names a single closed investigation in a success toast that stays 6 seconds', () => {
    const { toasts, showClosedToast, shownToast } = setup();

    act(() => showClosedToast([{ id: 'conv-1', title: 'Suspicious PowerShell' }]));

    expect(toasts.addSuccess).toHaveBeenCalledTimes(1);
    expect(shownToast().title).toBe('Investigation closed: Suspicious PowerShell');
    expect(shownToast().toastLifeTimeMs).toBe(6000);
    expect(shownToast().actionProps.primary.children).toBe('Undo');
    expect(CLOSE_UNDO_TOAST_LIFETIME_MS).toBe(6000);
  });

  it('counts several closed investigations', () => {
    const { showClosedToast, shownToast } = setup();

    act(() =>
      showClosedToast([
        { id: 'conv-1', title: 'One' },
        { id: 'conv-2', title: 'Two' },
        { id: 'conv-3', title: 'Three' },
      ])
    );

    expect(shownToast().title).toBe('3 investigations closed');
  });

  it('shows nothing when nothing was closed', () => {
    const { toasts, showClosedToast } = setup();

    act(() => showClosedToast([]));

    expect(toasts.addSuccess).not.toHaveBeenCalled();
  });

  it('reopens every closed investigation on Undo, removes the toast and refreshes', async () => {
    const { toasts, onUndone, showClosedToast, shownToast } = setup();
    act(() =>
      showClosedToast([
        { id: 'conv-1', title: 'One' },
        { id: 'conv-2', title: 'Two' },
      ])
    );

    clickUndo(shownToast());

    await waitFor(() => expect(onUndone).toHaveBeenCalledTimes(1));
    expect(toasts.remove).toHaveBeenCalledWith(TOAST);
    expect(mockSetStatus.mock.calls).toEqual([
      [{ investigationId: 'conv-1', body: { status: 'open' } }],
      [{ investigationId: 'conv-2', body: { status: 'open' } }],
    ]);
    expect(toasts.addSuccess).toHaveBeenLastCalledWith('2 investigations reopened');
    expect(toasts.addDanger).not.toHaveBeenCalled();
  });

  it('says so when an investigation could not be reopened, and still refreshes', async () => {
    mockSetStatus.mockImplementation(({ investigationId }: { investigationId: string }) =>
      investigationId === 'conv-2' ? Promise.reject(new Error('nope')) : Promise.resolve({})
    );
    const { toasts, onUndone, showClosedToast, shownToast } = setup();
    act(() =>
      showClosedToast([
        { id: 'conv-1', title: 'One' },
        { id: 'conv-2', title: 'Two' },
      ])
    );

    clickUndo(shownToast());

    await waitFor(() => expect(onUndone).toHaveBeenCalledTimes(1));
    expect(toasts.addDanger).toHaveBeenCalledWith('Could not reopen the investigation');
    expect(toasts.addSuccess).toHaveBeenCalledTimes(1);
  });
});
