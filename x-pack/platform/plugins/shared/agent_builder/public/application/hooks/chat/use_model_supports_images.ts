/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useLoadConnectors } from '@kbn/inference-connectors';
import { supportsImageInput } from '../../components/conversations/conversation_input/input_actions/connector_selector/model_badges';
import { useAgentModel } from '../agents/use_agent_model';
import { useAgentId } from '../use_conversation';
import { useKibana } from '../use_kibana';
import { useConnectorSelection } from './use_connector_selection';

/**
 * Whether the model the next message goes to can read images: the agent's own model when the agent
 * sets one, otherwise the model picked in the input. True while the model is unknown.
 */
export const useModelSupportsImages = (): boolean => {
  const {
    services: { http },
  } = useKibana();
  const agentId = useAgentId();
  const { selectedConnector } = useConnectorSelection();
  const { isLocked, connectorId: agentConnectorId } = useAgentModel(agentId);
  const { data: connectors } = useLoadConnectors({
    http,
    featureId: 'agent_builder',
  });

  const connectorId = isLocked ? agentConnectorId : selectedConnector;
  const connector = connectors?.find(({ id }) => id === connectorId);
  return supportsImageInput(connector?.metadata);
};
