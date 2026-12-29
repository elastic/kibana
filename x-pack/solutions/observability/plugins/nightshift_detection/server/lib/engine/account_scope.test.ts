/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Container } from 'inversify';
import {
  elasticsearchServiceMock,
  httpServerMock,
  loggingSystemMock,
} from '@kbn/core/server/mocks';
import type { CoreDiServiceStart } from '@kbn/core-di';
import { AccountScope } from './account_scope';
import { ScopeSpaceId } from './tokens';

const createAccountScope = () => {
  const alerting = { getRulesClientWithRequestInSpace: jest.fn().mockResolvedValue({}) };
  const injection = { fork: () => new Container() } as unknown as CoreDiServiceStart;
  const accountScope = new AccountScope(
    injection,
    elasticsearchServiceMock.createStart(),
    { initializeClient: jest.fn() } as never,
    {} as never,
    { getKnowledgeIndicatorReader: jest.fn(), getTopologySnapshotReader: jest.fn() } as never,
    alerting as never,
    loggingSystemMock.createLogger()
  );
  return { accountScope, alerting };
};

describe('AccountScope', () => {
  // The managed rule reader takes its space from this binding, so it is the only thing keeping the
  // reader from reading another space's rows.
  it('binds the scope to the space the work was asked for', async () => {
    const { accountScope } = createAccountScope();

    const space = await accountScope.run({
      accountRequest: httpServerMock.createKibanaRequest(),
      spaceId: 'other',
      runId: 'run-1',
      fn: async (scope) => scope.get(ScopeSpaceId),
    });

    expect(space).toBe('other');
  });
});
