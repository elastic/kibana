/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo, useState } from 'react';
import type { ListWorkersResponse } from '@kbn/alertzero-common';
import { SYSTEM_SECURITY_WORKER_CATALOG, isWorkerEnableBlocked } from '@kbn/alertzero-common';
import { useWorkers } from '../../hooks/use_workers_api';

/** Only explicit user choices; everything else is derived from the current list. */
type WorkerUserChoice = Record<string, boolean>;

export type CatalogWorker = (typeof SYSTEM_SECURITY_WORKER_CATALOG)[number];
export type ServerWorker = ListWorkersResponse['workers'][number];

/**
 * Owns the worker-selection state: which catalog workers the server exposes, which are on (not
 * blocked and not switched off by the user), and the guard that keeps at least one on.
 */
export const useWorkerSelection = () => {
  // Intersect the server-returned worker list with the catalog so skill-gated workers
  // absent from the response are not shown as toggles (or counted toward the minimum).
  const { data: workersData } = useWorkers();
  const canModifyWorkers = workersData?.canModifyWorkers !== false;
  const serverWorkers = useMemo(
    () => new Map((workersData?.workers ?? []).map((w) => [w.id, w])),
    [workersData]
  );
  const workers = useMemo(
    () => SYSTEM_SECURITY_WORKER_CATALOG.filter(({ id }) => serverWorkers.has(id)),
    [serverWorkers]
  );
  const availableWorkerIds = useMemo(() => workers.map(({ id }) => id), [workers]);
  // The model check runs as the requesting user, so it can report no model for a user who can't
  // change Workers. Only `no_model` counts: a dependency block must not lock the other Workers.
  const isModelMissing =
    canModifyWorkers &&
    availableWorkerIds.some((id) => serverWorkers.get(id)?.blockingReasons.includes('no_model'));

  const [userChoice, setUserChoice] = useState<WorkerUserChoice>({});

  const isWorkerBlocked = (workerId: string): boolean =>
    isWorkerEnableBlocked(serverWorkers.get(workerId)?.blockingReasons ?? []);

  const workerEnabled: Record<string, boolean> = Object.fromEntries(
    availableWorkerIds.map((id) => [id, !isWorkerBlocked(id) && (userChoice[id] ?? true)])
  );

  const enabledCount = availableWorkerIds.filter((id) => workerEnabled[id]).length;

  const toggleWorker = (workerId: string, checked: boolean) => {
    if (isWorkerBlocked(workerId) || (!checked && enabledCount <= 1)) return;
    setUserChoice((prev) => ({ ...prev, [workerId]: checked }));
  };

  return {
    workers,
    serverWorkers,
    availableWorkerIds,
    workerEnabled,
    enabledCount,
    canModifyWorkers,
    isModelMissing,
    toggleWorker,
  };
};
