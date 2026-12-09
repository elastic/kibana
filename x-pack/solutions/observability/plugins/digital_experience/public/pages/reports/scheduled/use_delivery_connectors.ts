/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useAbortableAsync } from '@kbn/react-hooks';
import {
  REPORT_DELIVERY_CONNECTORS_ENDPOINT,
  type DeliveryChannelConnectors,
  type ReportDeliveryChannel,
} from '../../../../common/types/scheduled_reports';
import { useApiClient } from '../../../hooks/use_api_client';

const NO_CONNECTORS: DeliveryChannelConnectors = {
  enabled: false,
  connectorTypeIds: [],
  connectors: [],
};

const NO_CHANNELS: Record<ReportDeliveryChannel, DeliveryChannelConnectors> = {
  email: NO_CONNECTORS,
  slack: NO_CONNECTORS,
  teams: NO_CONNECTORS,
};

/** Loads Workflows availability and the connectors of each delivery channel for the current space. */
export const useDeliveryConnectors = (
  enabled = true
): {
  available: boolean | undefined;
  channels: Record<ReportDeliveryChannel, DeliveryChannelConnectors>;
  isLoading: boolean;
  error: Error | undefined;
  refresh: () => void;
} => {
  const apiClient = useApiClient();

  const { value, loading, error, refresh } = useAbortableAsync(
    async ({ signal }) => {
      if (!enabled) {
        return { available: false, ...NO_CHANNELS };
      }
      return apiClient.fetch(REPORT_DELIVERY_CONNECTORS_ENDPOINT, { signal });
    },
    [apiClient, enabled]
  );

  return {
    available: value?.available,
    channels: value ? { email: value.email, slack: value.slack, teams: value.teams } : NO_CHANNELS,
    isLoading: enabled && loading,
    error,
    refresh,
  };
};
