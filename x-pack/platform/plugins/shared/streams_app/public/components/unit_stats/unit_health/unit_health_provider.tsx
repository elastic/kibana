/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { useKibana } from '../../../hooks/use_kibana';
import {
  createUnitHealthClient,
  type UnitHealthClient,
} from '../../../services/unit_health_client/unit_health_client';
import { STATS_POLL_INTERVAL_MS } from '../state_management/constants';
import { createUnitHealth$, HEALTH_REQUEST_STATE, type UnitHealth } from './unit_health_stream';

const UnitHealthContext = createContext<UnitHealth>(HEALTH_REQUEST_STATE.pending);

export interface UnitHealthProviderProps {
  /** The unit to read. A different unit needs a new provider, so key it by the unit. */
  unitId: string;
  /** How often to ask again while the page is visible. */
  pollIntervalMs?: number;
  /**
   * Where the health comes from. Omit it for the real client of the unit. Stories and tests pass
   * one that answers from fixtures.
   */
  client?: UnitHealthClient;
}

/**
 * Polls the health of the unit for a view. The poll starts when the provider mounts, and stops
 * with it, which also aborts a request in flight.
 */
export const UnitHealthProvider = ({
  unitId,
  pollIntervalMs = STATS_POLL_INTERVAL_MS,
  client,
  children,
}: React.PropsWithChildren<UnitHealthProviderProps>) => {
  const { streamsRepositoryClient } = useKibana().dependencies.start.streams;
  const healthClient = useMemo(
    () => client ?? createUnitHealthClient({ streamsRepositoryClient, unitId }),
    [client, streamsRepositoryClient, unitId]
  );
  const [health, setHealth] = useState<UnitHealth>(HEALTH_REQUEST_STATE.pending);

  useEffect(() => {
    const subscription = createUnitHealth$({ client: healthClient, pollIntervalMs }).subscribe(
      setHealth
    );
    return () => subscription.unsubscribe();
  }, [healthClient, pollIntervalMs]);

  return <UnitHealthContext.Provider value={health}>{children}</UnitHealthContext.Provider>;
};

/** The health of the unit, as the nearest `UnitHealthProvider` last read it. */
export const useUnitHealth = (): UnitHealth => useContext(UnitHealthContext);
