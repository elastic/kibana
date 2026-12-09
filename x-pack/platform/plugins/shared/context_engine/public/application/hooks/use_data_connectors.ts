/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { BASE_ACTION_API_PATH, ContextEngineConnectorFeatureId } from '@kbn/actions-plugin/common';
import type {
  GetAllConnectorsResponse,
  GetAllConnectorTypesResponseV1 as GetAllConnectorTypesResponse,
} from '@kbn/actions-plugin/common/routes/connector/response';
import { useQuery } from '@kbn/react-query';
import { useCallback, useMemo } from 'react';
import { contextEngineQueryKeys } from './query_keys';
import { useKibana } from './use_kibana';

export interface DataConnector {
  id: string;
  name: string;
  actionTypeId: string;
  actionTypeName: string;
}

export interface UseDataConnectorsOptions {
  enabled?: boolean;
}

export interface UseDataConnectorsResult {
  connectors: DataConnector[];
  connectorNameById: Map<string, string>;
  connectorActionTypeById: Map<string, string>;
  connectorTypeNameById: Map<string, string>;
  isLoading: boolean;
  isError: boolean;
  error: Error | undefined;
}

/**
 * A connector with outbound actions off cannot run, so it is not a data source. The field is
 * read with an `in` check because the connector response type does not include it yet. The API
 * change that returns it should add it to that type, and this check can then read it directly.
 */
const isOutboundActionsOff = (connector: object): boolean =>
  'is_outbound_actions_enabled' in connector && connector.is_outbound_actions_enabled === false;

/**
 * Lists the connectors whose type declares the `contextEngine` feature id and that can run actions.
 */
export const useDataConnectors = ({
  enabled = true,
}: UseDataConnectorsOptions = {}): UseDataConnectorsResult => {
  const {
    services: { http },
  } = useKibana();

  const {
    data: types,
    isLoading: isTypesLoading,
    isError: isTypesError,
    error: typesError,
  } = useQuery<GetAllConnectorTypesResponse, Error>({
    queryKey: contextEngineQueryKeys.connectors.types(),
    queryFn: ({ signal }) =>
      http.get<GetAllConnectorTypesResponse>(`${BASE_ACTION_API_PATH}/connector_types`, {
        query: { feature_id: ContextEngineConnectorFeatureId },
        signal,
      }),
    refetchOnWindowFocus: false,
    enabled,
  });

  const typeNameById = useMemo(
    () => new Map((types ?? []).map((type) => [type.id, type.name])),
    [types]
  );

  const {
    data: connectorsResponse,
    isLoading: isConnectorsLoading,
    isError: isConnectorsError,
    error: connectorsError,
  } = useQuery<GetAllConnectorsResponse, Error>({
    queryKey: contextEngineQueryKeys.connectors.list(),
    queryFn: ({ signal }) =>
      http.get<GetAllConnectorsResponse>(`${BASE_ACTION_API_PATH}/connectors`, { signal }),
    refetchOnWindowFocus: false,
    enabled,
  });

  const dataConnectorResponses = useMemo(
    () =>
      (connectorsResponse ?? []).filter((connector) =>
        typeNameById.has(connector.connector_type_id)
      ),
    [connectorsResponse, typeNameById]
  );

  const toDataConnector = useCallback(
    (connector: (typeof dataConnectorResponses)[number]): DataConnector => ({
      id: connector.id,
      name: connector.name || connector.id,
      actionTypeId: connector.connector_type_id,
      actionTypeName: typeNameById.get(connector.connector_type_id) ?? connector.connector_type_id,
    }),
    [typeNameById]
  );

  // The options a user can pick from. A connector with outbound off is left out.
  const connectors = useMemo<DataConnector[]>(
    () =>
      dataConnectorResponses
        .filter((connector) => !isOutboundActionsOff(connector))
        .map(toDataConnector),
    [dataConnectorResponses, toDataConnector]
  );

  // Names and types stay available for every connector, so a source that is already attached to
  // a connector that later turns outbound off still shows its name and type.
  const allConnectors = useMemo<DataConnector[]>(
    () => dataConnectorResponses.map(toDataConnector),
    [dataConnectorResponses, toDataConnector]
  );

  const connectorNameById = useMemo(
    () => new Map(allConnectors.map((connector) => [connector.id, connector.name])),
    [allConnectors]
  );

  const connectorActionTypeById = useMemo(
    () => new Map(allConnectors.map((connector) => [connector.id, connector.actionTypeId])),
    [allConnectors]
  );

  const connectorTypeNameById = useMemo(
    () => new Map(allConnectors.map((connector) => [connector.id, connector.actionTypeName])),
    [allConnectors]
  );

  const isLoading = enabled && (isTypesLoading || isConnectorsLoading);
  const isError = enabled && (isTypesError || isConnectorsError);
  const error = enabled ? (typesError ?? connectorsError ?? undefined) : undefined;

  return {
    connectors,
    connectorNameById,
    connectorActionTypeById,
    connectorTypeNameById,
    isLoading,
    isError,
    error,
  };
};
