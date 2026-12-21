/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CaseConnector, ConnectorTypeFields } from '../../../common/types/domain';
import type { CaseActionConnector } from '../types';

export const normalizeActionConnector = (
  actionConnector: CaseActionConnector,
  fields: ConnectorTypeFields['fields'] = null
): CaseConnector => {
  const caseConnectorFieldsType = {
    type: actionConnector.actionTypeId,
    fields,
  } as ConnectorTypeFields;
  return {
    id: actionConnector.id,
    name: actionConnector.name,
    ...caseConnectorFieldsType,
  };
};

export const normalizeCaseConnector = (
  connectors: CaseActionConnector[],
  caseConnector: CaseConnector
): CaseActionConnector | null => connectors.find((c) => c.id === caseConnector.id) ?? null;
