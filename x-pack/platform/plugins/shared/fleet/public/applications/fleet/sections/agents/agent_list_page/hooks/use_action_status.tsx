/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useEffect, useState } from 'react';
import { i18n } from '@kbn/i18n';

import { sendGetActionStatus, sendPostCancelAction, useStartServices } from '../../../../hooks';

import type { ActionStatus } from '../../../../types';

export function useActionStatus(
  onAbortSuccess: () => void,
  refreshAgentActivity: boolean,
  nActions: number,
  dateFilter: moment.Moment | null
) {
  const [isFirstLoading, setIsFirstLoading] = useState(true);
  const [currentActions, setCurrentActions] = useState<ActionStatus[]>([]);
  const [actionCount, setActionCount] = useState(0);
  const [areActionsFullyLoaded, setAreActionsFullyLoaded] = useState(false);
  const { notifications, overlays } = useStartServices();

  const loadActions = useCallback(async () => {
    try {
      const res = await sendGetActionStatus({
        perPage: nActions,
        date: dateFilter?.format(),
      });
      setIsFirstLoading(false);
      if (res.error) {
        throw res.error;
      }
      if (!res.data) {
        throw new Error('No data');
      }
      setAreActionsFullyLoaded(actionCount < nActions);
      setActionCount(res.data.items.length);
      setCurrentActions(res.data.items);
    } catch (err) {
      notifications.toasts.addError(err, {
        title: i18n.translate('xpack.fleet.actionStatus.fetchRequestError', {
          defaultMessage: 'An error happened while fetching action status',
        }),
      });
    }
  }, [nActions, dateFilter, actionCount, notifications.toasts]);

  if (isFirstLoading) {
    loadActions();
  }

  useEffect(() => {
    if (refreshAgentActivity) {
      loadActions();
    }
  }, [loadActions, refreshAgentActivity]);

  // second useEffect is needed for fetching actions when nAction changes
  useEffect(() => {
    loadActions();
  }, [loadActions, nActions]);

  const abortUpgrade = useCallback(
    async (action: ActionStatus) => {
      try {
        const confirmRes = await overlays.openConfirm(
          i18n.translate('xpack.fleet.currentUpgrade.confirmDescription', {
            defaultMessage:
              'This action will cancel upgrade of {nbAgents, plural, one {# agent} other {# agents}}',
            values: {
              nbAgents: action.nbAgentsActioned - action.nbAgentsAck,
            },
          }),
          {
            title: i18n.translate('xpack.fleet.currentUpgrade.confirmTitle', {
              defaultMessage: 'Cancel upgrade?',
            }),
          }
        );

        if (!confirmRes) {
          return;
        }
        await sendPostCancelAction(action.actionId);
        await Promise.all([loadActions(), onAbortSuccess()]);
      } catch (err) {
        notifications.toasts.addError(err, {
          title: i18n.translate('xpack.fleet.currentUpgrade.abortRequestError', {
            defaultMessage: 'An error happened while cancelling upgrade',
          }),
        });
      }
    },
    [loadActions, notifications.toasts, overlays, onAbortSuccess]
  );

  const abortUnenroll = useCallback(
    async (action: ActionStatus) => {
      try {
        const confirmRes = await overlays.openConfirm(
          i18n.translate('xpack.fleet.currentUnenroll.confirmDescription', {
            defaultMessage:
              'This action will cancel the scheduled unenrollment of {nbAgents, plural, one {# agent} other {# agents}} and disable the automatic unenrollment setting on the agent policy.',
            values: {
              nbAgents: action.nbAgentsActioned - action.nbAgentsAck,
            },
          }),
          {
            title: i18n.translate('xpack.fleet.currentUnenroll.confirmTitle', {
              defaultMessage: 'Cancel unenrollment?',
            }),
          }
        );

        if (!confirmRes) {
          return;
        }
        await sendPostCancelAction(action.actionId);
        await Promise.all([loadActions(), onAbortSuccess()]);
      } catch (err) {
        notifications.toasts.addError(err, {
          title: i18n.translate('xpack.fleet.currentUnenroll.abortRequestError', {
            defaultMessage: 'An error happened while cancelling unenrollment',
          }),
        });
      }
    },
    [loadActions, notifications.toasts, overlays, onAbortSuccess]
  );

  const abortUninstall = useCallback(
    async (action: ActionStatus) => {
      try {
        const confirmRes = await overlays.openConfirm(
          i18n.translate('xpack.fleet.currentUninstall.confirmDescription', {
            defaultMessage:
              'This action will cancel the scheduled uninstall of {nbAgents, plural, one {# agent} other {# agents}}. The agents stay unenrolled and installed, and will not ship data until they are recovered or uninstalled.',
            values: {
              nbAgents: Math.max(
                action.nbAgentsActioned - action.nbAgentsAck - action.nbAgentsFailed,
                0
              ),
            },
          }),
          {
            title: i18n.translate('xpack.fleet.currentUninstall.confirmTitle', {
              defaultMessage: 'Cancel uninstall?',
            }),
          }
        );

        if (!confirmRes) {
          return;
        }
        const { error } = await sendPostCancelAction(action.actionId);
        if (error) {
          throw error;
        }
        await Promise.all([loadActions(), onAbortSuccess()]);
      } catch (err) {
        notifications.toasts.addError(err, {
          title: i18n.translate('xpack.fleet.currentUninstall.abortRequestError', {
            defaultMessage: 'An error happened while cancelling the uninstall',
          }),
        });
      }
    },
    [loadActions, notifications.toasts, overlays, onAbortSuccess]
  );

  return {
    currentActions,
    abortUpgrade,
    abortUnenroll,
    abortUninstall,
    isFirstLoading,
    areActionsFullyLoaded,
  };
}
