/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ActionTypeExecutorResult } from '@kbn/actions-plugin/common';
import type { ActionsClient } from '@kbn/actions-plugin/server';
import type { ConnectorWithExtraFindData } from '@kbn/actions-plugin/server/application/connector/types';
import { FakeConnectors, getMockedConnectorResult } from './fake_connectors';

export class ScopedActionsClientMock implements Partial<ActionsClient> {
  getAll = jest
    .fn()
    .mockResolvedValue(Object.values(FakeConnectors) as ConnectorWithExtraFindData[]);
  // Like the Actions client, it prefers a connector of the expected type when names repeat.
  resolveConnectorName = jest
    .fn()
    .mockImplementation(async (name: string, actionTypeId?: string) => {
      const withoutLeadingDot = (type: string) => type.replace(/^\./, '');
      const named = Object.values(FakeConnectors).filter((connector) => connector.name === name);
      const ofType = actionTypeId
        ? named.filter(
            (connector) =>
              withoutLeadingDot(connector.actionTypeId) === withoutLeadingDot(actionTypeId)
          )
        : [];
      const [connector] = ofType.length > 0 ? ofType : named;
      return connector && { id: connector.id, actionTypeId: connector.actionTypeId };
    });
  execute = jest.fn().mockImplementation((options) => this.returnMockedConnectorResult(options));
  bulkEnqueueExecution = jest.fn().mockResolvedValue(undefined);

  public async returnMockedConnectorResult({
    actionId,
    params,
  }: {
    actionId: string;
    params: Record<string, unknown>;
  }): Promise<ActionTypeExecutorResult<unknown>> {
    return getMockedConnectorResult(actionId, params);
  }
}
