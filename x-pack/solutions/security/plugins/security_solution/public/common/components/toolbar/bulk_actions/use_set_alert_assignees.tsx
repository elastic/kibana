/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useEffect, useRef } from 'react';
import type { AlertAssignees } from '../../../../../common/api/detection_engine';
import { useAppToasts } from '../../../hooks/use_app_toasts';
import * as i18n from './translations';
import type { AlertAssigneesTarget } from '../../../containers/alert_assignees/api';
import { setAlertAssignees } from '../../../containers/alert_assignees/api';

export type SetAlertAssigneesFunc = (
  assignees: AlertAssignees,
  target: AlertAssigneesTarget,
  onSuccess: () => void,
  setTableLoading: (param: boolean) => void
) => Promise<void>;
export type ReturnSetAlertAssignees = SetAlertAssigneesFunc | null;

/**
 * Update alert assignees by ids or by query
 *
 * @param assignees to add and/or remove from a batch of alerts
 * @param target alert ids, or a query matching the alerts to update
 * @param onSuccess a callback function that will be called on successful api response
 * @param setTableLoading a function that sets the alert table in a loading state for bulk actions
 *
 * @throws An error if response is not OK
 */
export const useSetAlertAssignees = (): ReturnSetAlertAssignees => {
  const { addSuccess, addError, addWarning } = useAppToasts();

  const abortCtrl = useRef<AbortController>(new AbortController());

  const onUpdateSuccess = useCallback(
    (updated: number = 0, conflicts: number = 0) => {
      if (conflicts > 0) {
        addWarning({
          title: i18n.UPDATE_ALERT_ASSIGNEES_CONFLICTS_TOAST(conflicts),
          text: i18n.UPDATE_ALERT_ASSIGNEES_CONFLICTS_DETAILED(updated, conflicts),
        });
        return;
      }
      addSuccess(i18n.UPDATE_ALERT_ASSIGNEES_SUCCESS_TOAST(updated));
    },
    [addSuccess, addWarning]
  );

  const onUpdateFailure = useCallback(
    (error: unknown) => {
      addError(error, { title: i18n.UPDATE_ALERT_ASSIGNEES_FAILURE });
    },
    [addError]
  );

  const onSetAlertAssignees: SetAlertAssigneesFunc = useCallback(
    async (assignees, target, onSuccess, setTableLoading) => {
      try {
        setTableLoading(true);
        const response = await setAlertAssignees({
          assignees,
          target,
          signal: abortCtrl.current.signal,
        });
        onSuccess();
        setTableLoading(false);
        onUpdateSuccess(response.updated, response.version_conflicts);
      } catch (error) {
        setTableLoading(false);
        onUpdateFailure(error);
      }
    },
    [onUpdateFailure, onUpdateSuccess]
  );

  useEffect(() => {
    const currentAbortCtrl = abortCtrl.current;
    return (): void => {
      currentAbortCtrl.abort();
    };
  }, [abortCtrl]);

  return onSetAlertAssignees;
};
