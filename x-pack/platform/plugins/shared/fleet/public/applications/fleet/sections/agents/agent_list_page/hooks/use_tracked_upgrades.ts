/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useMemo } from 'react';
import useSessionStorage from 'react-use/lib/useSessionStorage';
import { useQuery } from '@kbn/react-query';

import type { ActionStatus } from '../../../../types';
import { sendGetActionStatus } from '../../../../hooks';
import type { TrackedUpgrade, UpgradeProgress } from '../utils/upgrade_progress';
import { getUpgradeProgress } from '../utils/upgrade_progress';

const STORAGE_KEY = 'fleet.agentListTrackedUpgrades';
const POLL_INTERVAL_MS = 10000;
/** Upgrades are looked up among the actions of the last 3 days. */
const ACTION_WINDOW_MS = 3 * 24 * 60 * 60 * 1000;
const ACTIONS_PER_PAGE = 100;

export interface TrackedUpgradeState {
  groupKey: string;
  upgrade: TrackedUpgrade;
  progress: UpgradeProgress;
  action?: ActionStatus;
}

/**
 * Follows the upgrades started from the "By version" view. They are kept for the browser session,
 * so the progress is still there after a reload, and refreshed while any of them is going.
 */
export function useTrackedUpgrades() {
  const [tracked, setTracked] = useSessionStorage<Record<string, TrackedUpgrade>>(STORAGE_KEY, {});

  const track = useCallback(
    (groupKey: string, upgrade: TrackedUpgrade) =>
      setTracked((current) => ({ ...current, [groupKey]: upgrade })),
    [setTracked]
  );

  const dismiss = useCallback(
    (groupKey: string) =>
      setTracked((current) => {
        const { [groupKey]: _removed, ...rest } = current;
        return rest;
      }),
    [setTracked]
  );

  const trackedEntries = useMemo(() => Object.entries(tracked), [tracked]);
  const actionIds = useMemo(
    () => trackedEntries.map(([, upgrade]) => upgrade.actionId),
    [trackedEntries]
  );

  const isStillGoing = (items: ActionStatus[] | undefined) =>
    trackedEntries.some(
      ([, upgrade]) =>
        getUpgradeProgress(
          upgrade,
          items?.find((item) => item.actionId === upgrade.actionId)
        ).isActive
    );

  const { data: actions } = useQuery(
    ['agent-version-upgrade-actions', actionIds.join(',')],
    async () => {
      const response = await sendGetActionStatus({
        perPage: ACTIONS_PER_PAGE,
        latest: ACTION_WINDOW_MS,
      });
      if (response.error) {
        throw response.error;
      }
      return response.data?.items ?? [];
    },
    {
      enabled: actionIds.length > 0,
      refetchInterval: (items) => (isStillGoing(items) ? POLL_INTERVAL_MS : false),
    }
  );

  const upgrades: TrackedUpgradeState[] = useMemo(
    () =>
      trackedEntries.map(([groupKey, upgrade]) => {
        const action = actions?.find((item) => item.actionId === upgrade.actionId);
        return { groupKey, upgrade, action, progress: getUpgradeProgress(upgrade, action) };
      }),
    [trackedEntries, actions]
  );

  return { upgrades, track, dismiss };
}
