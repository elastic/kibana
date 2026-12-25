/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, waitFor, renderHook } from '@testing-library/react';

import type { ActionStatus } from '../../../../../../../common/types';

import { sendGetActionStatus, sendPostCancelAction, useStartServices } from '../../../../hooks';

import { useActionStatus } from './use_action_status';

jest.mock('../../../../hooks', () => ({
  sendGetActionStatus: jest.fn(),
  sendPostCancelAction: jest.fn(),
  useStartServices: jest.fn().mockReturnValue({
    notifications: {
      toasts: {
        addError: jest.fn(),
      },
    },
    overlays: {
      openConfirm: jest.fn(),
    },
  }),
}));

describe('useActionStatus', () => {
  const mockSendGetActionStatus = sendGetActionStatus as jest.Mock;
  const mockSendPostCancelAction = sendPostCancelAction as jest.Mock;
  const startServices = useStartServices();
  const mockOpenConfirm = startServices.overlays.openConfirm as jest.Mock;
  const mockErrorToast = startServices.notifications.toasts.addError as jest.Mock;
  const mockOnAbortSuccess = jest.fn();
  const mockActionStatuses = [
    {
      actionId: 'action1',
      nbAgentsActionCreated: 2,
      nbAgentsAck: 1,
      nbAgentsFailed: 0,
      nbAgentsActioned: 2,
      creationTime: '2022-09-19T12:07:27.102Z',
    } as ActionStatus,
  ];
  beforeEach(() => {
    mockSendGetActionStatus.mockReset();
    mockSendGetActionStatus.mockResolvedValue({ data: { items: mockActionStatuses } });
    mockSendPostCancelAction.mockReset();
    mockOnAbortSuccess.mockReset();
    mockOpenConfirm.mockReset();
    mockOpenConfirm.mockResolvedValue({});
    mockErrorToast.mockReset();
    mockErrorToast.mockResolvedValue({});
  });
  it('should set action statuses on init', async () => {
    let result: any | undefined;
    await act(async () => {
      ({ result } = renderHook(() => useActionStatus(mockOnAbortSuccess, false, 20, null)));
    });
    expect(result?.current.currentActions).toEqual(mockActionStatuses);
  });

  it('should refresh statuses on refresh flag', async () => {
    let refresh = false;
    const result = renderHook(() => useActionStatus(mockOnAbortSuccess, refresh, 20, null));
    refresh = true;
    result.rerender();
    await waitFor(() => expect(mockSendGetActionStatus).toHaveBeenCalled());
  });

  it('should post cancel and invoke callback on cancel upgrade', async () => {
    mockSendPostCancelAction.mockResolvedValue({});
    const { result } = renderHook(() => useActionStatus(mockOnAbortSuccess, false, 20, null));
    await act(async () => {
      await result.current.abortUpgrade(mockActionStatuses[0]);
    });
    expect(mockSendPostCancelAction).toHaveBeenCalledWith('action1');
    expect(mockOnAbortSuccess).toHaveBeenCalled();
    expect(mockOpenConfirm).toHaveBeenCalledWith('This action will cancel upgrade of 1 agent', {
      title: 'Cancel upgrade?',
    });
  });

  it('should post cancel and invoke callback on cancel upgrade - plural', async () => {
    mockSendPostCancelAction.mockResolvedValue({});
    const { result } = renderHook(() => useActionStatus(mockOnAbortSuccess, false, 20, null));
    await act(async () => {
      await result.current.abortUpgrade({ ...mockActionStatuses[0], nbAgentsAck: 0 });
    });
    expect(mockSendPostCancelAction).toHaveBeenCalledWith('action1');
    expect(mockOnAbortSuccess).toHaveBeenCalled();
    expect(mockOpenConfirm).toHaveBeenCalledWith('This action will cancel upgrade of 2 agents', {
      title: 'Cancel upgrade?',
    });
  });

  it('should report error on cancel upgrade failure', async () => {
    const error = new Error('error');
    mockSendPostCancelAction.mockRejectedValue(error);
    const { result } = renderHook(() => useActionStatus(mockOnAbortSuccess, false, 20, null));
    await act(async () => {
      await result.current.abortUpgrade(mockActionStatuses[0]);
    });
    expect(mockOnAbortSuccess).not.toHaveBeenCalled();
    expect(mockErrorToast).toHaveBeenCalledWith(error, {
      title: 'An error happened while cancelling upgrade',
    });
  });

  it('should post cancel and invoke callback on cancel unenrollment', async () => {
    mockOpenConfirm.mockResolvedValue(true);
    mockSendPostCancelAction.mockResolvedValue({});
    const { result } = renderHook(() => useActionStatus(mockOnAbortSuccess, false, 20, null));
    await act(async () => {
      await result.current.abortUnenroll(mockActionStatuses[0]);
    });
    expect(mockSendPostCancelAction).toHaveBeenCalledWith('action1');
    expect(mockOnAbortSuccess).toHaveBeenCalled();
    expect(mockOpenConfirm).toHaveBeenCalledWith(
      expect.stringContaining('cancel the scheduled unenrollment of 1 agent'),
      { title: 'Cancel unenrollment?' }
    );
  });

  it('should post cancel and invoke callback on cancel unenrollment - plural', async () => {
    mockOpenConfirm.mockResolvedValue(true);
    mockSendPostCancelAction.mockResolvedValue({});
    const { result } = renderHook(() => useActionStatus(mockOnAbortSuccess, false, 20, null));
    await act(async () => {
      await result.current.abortUnenroll({ ...mockActionStatuses[0], nbAgentsAck: 0 });
    });
    expect(mockOpenConfirm).toHaveBeenCalledWith(
      expect.stringContaining('cancel the scheduled unenrollment of 2 agents'),
      { title: 'Cancel unenrollment?' }
    );
  });

  it('should not call sendPostCancelAction if confirm is dismissed for unenrollment', async () => {
    mockOpenConfirm.mockResolvedValue(false);
    const { result } = renderHook(() => useActionStatus(mockOnAbortSuccess, false, 20, null));
    await act(async () => {
      await result.current.abortUnenroll(mockActionStatuses[0]);
    });
    expect(mockSendPostCancelAction).not.toHaveBeenCalled();
    expect(mockOnAbortSuccess).not.toHaveBeenCalled();
  });

  it('should report error on cancel unenrollment failure', async () => {
    mockOpenConfirm.mockResolvedValue(true);
    const error = new Error('unenroll error');
    mockSendPostCancelAction.mockRejectedValue(error);
    const { result } = renderHook(() => useActionStatus(mockOnAbortSuccess, false, 20, null));
    await act(async () => {
      await result.current.abortUnenroll(mockActionStatuses[0]);
    });
    expect(mockOnAbortSuccess).not.toHaveBeenCalled();
    expect(mockErrorToast).toHaveBeenCalledWith(error, {
      title: 'An error happened while cancelling unenrollment',
    });
  });

  it('should post cancel and invoke callback on cancel uninstall', async () => {
    mockOpenConfirm.mockResolvedValue(true);
    mockSendPostCancelAction.mockResolvedValue({});
    const { result } = renderHook(() => useActionStatus(mockOnAbortSuccess, false, 20, null));
    await act(async () => {
      await result.current.abortUninstall(mockActionStatuses[0]);
    });
    expect(mockSendPostCancelAction).toHaveBeenCalledWith('action1');
    expect(mockOnAbortSuccess).toHaveBeenCalled();
    expect(mockOpenConfirm).toHaveBeenCalledWith(
      expect.stringContaining('cancels the scheduled uninstall of 1 agent'),
      { title: 'Cancel uninstall?' }
    );
  });

  it('should post cancel and invoke callback on cancel uninstall - plural', async () => {
    mockOpenConfirm.mockResolvedValue(true);
    mockSendPostCancelAction.mockResolvedValue({});
    const { result } = renderHook(() => useActionStatus(mockOnAbortSuccess, false, 20, null));
    await act(async () => {
      await result.current.abortUninstall({ ...mockActionStatuses[0], nbAgentsAck: 0 });
    });
    expect(mockOpenConfirm).toHaveBeenCalledWith(
      expect.stringContaining('cancels the scheduled uninstall of 2 agents'),
      { title: 'Cancel uninstall?' }
    );
  });

  it('should not call sendPostCancelAction if confirm is dismissed for uninstall', async () => {
    mockOpenConfirm.mockResolvedValue(false);
    const { result } = renderHook(() => useActionStatus(mockOnAbortSuccess, false, 20, null));
    await act(async () => {
      await result.current.abortUninstall(mockActionStatuses[0]);
    });
    expect(mockSendPostCancelAction).not.toHaveBeenCalled();
    expect(mockOnAbortSuccess).not.toHaveBeenCalled();
  });

  it('should report error on cancel uninstall failure', async () => {
    mockOpenConfirm.mockResolvedValue(true);
    const error = new Error('uninstall error');
    mockSendPostCancelAction.mockRejectedValue(error);
    const { result } = renderHook(() => useActionStatus(mockOnAbortSuccess, false, 20, null));
    await act(async () => {
      await result.current.abortUninstall(mockActionStatuses[0]);
    });
    expect(mockOnAbortSuccess).not.toHaveBeenCalled();
    expect(mockErrorToast).toHaveBeenCalledWith(error, {
      title: 'An error happened while cancelling the uninstall',
    });
  });

  it('should report an error returned by the cancel request instead of reporting success', async () => {
    mockOpenConfirm.mockResolvedValue(true);
    const error = new Error('cancel request failed');
    mockSendPostCancelAction.mockResolvedValue({ error });
    const { result } = renderHook(() => useActionStatus(mockOnAbortSuccess, false, 20, null));
    await act(async () => {
      await result.current.abortUninstall(mockActionStatuses[0]);
    });
    expect(mockOnAbortSuccess).not.toHaveBeenCalled();
    expect(mockErrorToast).toHaveBeenCalledWith(error, {
      title: 'An error happened while cancelling the uninstall',
    });
  });

  it('should not count agents skipped by the uninstall in the cancel confirmation', async () => {
    mockOpenConfirm.mockResolvedValue(true);
    mockSendPostCancelAction.mockResolvedValue({});
    const { result } = renderHook(() => useActionStatus(mockOnAbortSuccess, false, 20, null));
    await act(async () => {
      await result.current.abortUninstall({
        ...mockActionStatuses[0],
        nbAgentsActioned: 3,
        nbAgentsAck: 0,
        nbAgentsFailed: 2,
      });
    });
    expect(mockOpenConfirm).toHaveBeenCalledWith(
      expect.stringContaining('cancels the scheduled uninstall of 1 agent.'),
      { title: 'Cancel uninstall?' }
    );
  });
});
