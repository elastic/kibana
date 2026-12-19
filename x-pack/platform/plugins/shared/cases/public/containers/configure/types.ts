/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  ClosureType,
  ActionConnector,
  ConnectorMappingTarget,
  ConnectorMappingSource,
  ConnectorMappingActionType,
} from '../../../common/types/domain';

export type {
  ActionConnector,
  ConnectorMappingActionType,
  ConnectorMappingSource,
  ConnectorMappingTarget,
  ClosureType,
};

export interface CaseConnectorMapping {
  actionType: ConnectorMappingActionType;
  source: ConnectorMappingSource;
  target: string;
}
