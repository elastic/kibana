/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo } from 'react';
import { useLoadConnectors } from '@kbn/inference-connectors';
import { useKibana } from '../../../hooks/use_kibana';

export interface ConnectorState {
  resolvedConnectorId: string | undefined;
  loading: boolean;
}

/**
 * Returns the model a Nightshift step uses by default: the first available model configured for
 * its inference feature on the Feature settings page.
 */
export const useStepModel = (featureId: string): ConnectorState => {
  const {
    services: { http, notifications },
  } = useKibana();
  const { data, isLoading } = useLoadConnectors({
    http,
    toasts: notifications.toasts,
    featureId,
  });
  const resolvedConnectorId = data?.[0]?.id;

  return useMemo(
    () => ({ resolvedConnectorId, loading: isLoading }),
    [resolvedConnectorId, isLoading]
  );
};
