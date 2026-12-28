/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { CoreStart, useService } from '@kbn/core-di-browser';
import { i18n } from '@kbn/i18n';
import { useQuery } from '@kbn/react-query';
import { useMemo } from 'react';

export interface SingleStepConnector {
  id: string;
  name: string;
  connectorTypeId: string;
  isMissingSecrets: boolean;
  isDeprecated: boolean;
}

interface RawConnectorResponse {
  id: string;
  name: string;
  connector_type_id: string;
  is_missing_secrets?: boolean;
  is_deprecated?: boolean;
  /** False when a connector that both sends and receives has outbound actions turned off. */
  is_outbound_actions_enabled?: boolean;
  config?: { authType?: string };
}

const CONNECTORS_API_PATH = '/api/actions/connectors';
// All connector types share one cache entry: we fetch the full list once and filter client-side
// in useMemo. Every caller must use the same `isEnabled` value; diverging values between
// concurrent instances can cause a disabled caller to receive cached data from an enabled one.
export const ALL_CONNECTORS_KEY = ['alertingV2', 'actionForm', 'connectors'] as const;

// A Slack incoming webhook has a fixed channel, but the form needs a connector that can list channels.
const isSlackIncomingWebhook = ({ connector_type_id: typeId, config }: RawConnectorResponse) =>
  typeId === '.slack2' && config?.authType === 'webhook';

const toSingleStepConnector = (c: RawConnectorResponse): SingleStepConnector => ({
  id: c.id,
  name: c.name,
  connectorTypeId: c.connector_type_id,
  isMissingSecrets: c.is_missing_secrets ?? false,
  isDeprecated: c.is_deprecated ?? false,
});

export const useFetchConnectorsByType = ({
  connectorTypeId,
  isEnabled = true,
}: {
  connectorTypeId: string | null;
  isEnabled?: boolean;
}) => {
  const http = useService(CoreStart('http'));
  const { toasts } = useService(CoreStart('notifications'));

  const query = useQuery<SingleStepConnector[], Error>({
    queryKey: ALL_CONNECTORS_KEY,
    queryFn: async () => {
      const all = await http.get<RawConnectorResponse[]>(CONNECTORS_API_PATH);
      // A connector with outbound actions off cannot run an action, so it is not offered.
      return all
        .filter(
          (connector) =>
            connector.is_outbound_actions_enabled !== false && !isSlackIncomingWebhook(connector)
        )
        .map(toSingleStepConnector);
    },
    enabled: isEnabled,
    refetchOnWindowFocus: false,
    keepPreviousData: true,
    retry: false,
    onError: (error: Error) => {
      toasts.addError(error, {
        title: i18n.translate(
          'xpack.alertingV2.alertingV2RuleForm.actionForm.connectors.fetchError',
          {
            defaultMessage: 'Failed to load connectors',
          }
        ),
      });
    },
  });

  const filtered = useMemo(
    () =>
      connectorTypeId
        ? (query.data ?? []).filter((c) => c.connectorTypeId === connectorTypeId)
        : (query.data ?? []),
    [query.data, connectorTypeId]
  );

  return { ...query, data: filtered };
};
