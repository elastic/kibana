/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';
import { useAppToasts } from '../../../hooks/use_app_toasts';
import { setAlertAssignees } from '../../../containers/alert_assignees/api';
import { useSetAlertAssignees } from './use_set_alert_assignees';

jest.mock('../../../hooks/use_app_toasts');
jest.mock('../../../containers/alert_assignees/api');

const assignees = { add: ['user-id-1'], remove: [] };
const target = { query: { match_all: {} } };

describe('useSetAlertAssignees', () => {
  const addSuccess = jest.fn();
  const addError = jest.fn();
  const addWarning = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    (useAppToasts as jest.Mock).mockReturnValue({ addSuccess, addError, addWarning });
  });

  it('should return a function', () => {
    const { result } = renderHook(() => useSetAlertAssignees());

    expect(typeof result.current).toEqual('function');
  });

  it('shows a success toast when every alert is updated', async () => {
    (setAlertAssignees as jest.Mock).mockResolvedValue({ updated: 3, version_conflicts: 0 });
    const { result } = renderHook(() => useSetAlertAssignees());

    await result.current?.(assignees, target, jest.fn(), jest.fn());

    expect(addSuccess).toHaveBeenCalledTimes(1);
    expect(addWarning).not.toHaveBeenCalled();
  });

  it('warns about alerts skipped because of version conflicts', async () => {
    (setAlertAssignees as jest.Mock).mockResolvedValue({ updated: 3, version_conflicts: 2 });
    const { result } = renderHook(() => useSetAlertAssignees());

    await result.current?.(assignees, target, jest.fn(), jest.fn());

    expect(addWarning).toHaveBeenCalledTimes(1);
    expect(addSuccess).not.toHaveBeenCalled();
  });
});
