/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock, loggingSystemMock } from '@kbn/core/server/mocks';
import type { VersionedAttachmentWithOrigin } from '@kbn/agent-builder-common/attachments';
import type { SecuritySolutionPluginCoreSetupDependencies } from '../../plugin_contract';
import { SecurityAgentBuilderAttachments } from '../../../common/constants';
import { createCreateRuleMigrationAttachmentType } from './create_rule_migration';

const mockFetch = jest.fn();
const mockUpdate = jest.fn();
const mockCore = {
  getStartServices: jest.fn().mockResolvedValue([
    { http: { selfClient: { asScoped: () => ({ fetch: mockFetch }) } } },
    {
      agentBuilder: {
        attachments: { getScopedClient: jest.fn().mockResolvedValue({ update: mockUpdate }) },
      },
    },
  ]),
} as unknown as SecuritySolutionPluginCoreSetupDependencies;

const definition = createCreateRuleMigrationAttachmentType({
  core: mockCore,
  logger: loggingSystemMock.createLogger(),
});

const linkedCard = {
  id: 'card-1',
  type: SecurityAgentBuilderAttachments.createRuleMigration,
  origin: 'migration-1',
} as unknown as VersionedAttachmentWithOrigin;

const hookContext = {
  request: httpServerMock.createKibanaRequest(),
  conversationId: 'conversation-1',
  agentId: 'agent-1',
  canManageAgents: false,
};

const statsResponse = (body: unknown) => ({
  fetchOptions: { path: '/internal/siem_migrations/rules/migration-1/stats' },
  request: new Request('http://localhost/x'),
  response: new Response(null, { status: 200 }),
  body,
});

describe('create rule migration attachment', () => {
  beforeEach(() => jest.clearAllMocks());

  it('should accept an empty card', async () => {
    expect(await definition.validate({})).toEqual({ valid: true, data: {} });
  });

  it('should accept a card linked to the migration created from it', async () => {
    const data = {
      migration_id: 'migration-1',
      migration_name: 'Splunk prod rules',
      vendor: 'splunk',
    };
    expect(await definition.validate(data)).toEqual({ valid: true, data });
  });

  it('should reject card data that is neither empty nor a created migration', async () => {
    expect((await definition.validate({ foo: 'bar' })).valid).toBe(false);
  });

  it('should keep the agent from adding or editing cards with the generic attachment tools', () => {
    expect(definition.isReadonly).toBe(true);
  });

  it('should hand the created migration over to the agent when the card is linked', async () => {
    mockFetch.mockResolvedValueOnce(
      statsResponse({ id: 'migration-1', name: 'Splunk prod rules', vendor: 'splunk' })
    );

    await definition.onOriginUpdated!(linkedCard, hookContext);

    expect(mockUpdate).toHaveBeenCalledWith({
      conversationId: 'conversation-1',
      attachmentId: 'card-1',
      data: { migration_id: 'migration-1', migration_name: 'Splunk prod rules', vendor: 'splunk' },
      description: 'Rule migration "Splunk prod rules" created from this card',
    });
  });

  it('should warn the user when the created migration cannot be read', async () => {
    const error = new Error('Not Found') as Error & { response?: Response; body?: unknown };
    error.name = 'HttpSelfFetchError';
    error.response = new Response(null, { status: 404 });
    mockFetch.mockRejectedValueOnce(error);

    await expect(definition.onOriginUpdated!(linkedCard, hookContext)).rejects.toThrow(
      'Mention its name in the chat'
    );
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it('should tell the agent which migration the card created', async () => {
    const formatted = await definition.format(
      {
        id: 'card-1',
        type: SecurityAgentBuilderAttachments.createRuleMigration,
        data: {
          migration_id: 'migration-1',
          migration_name: 'Splunk prod rules',
          vendor: 'splunk',
        },
      },
      {} as never
    );
    expect(formatted.getRepresentation!()).toEqual({
      type: 'text',
      value: expect.stringContaining(
        '"Splunk prod rules" (SIEM: splunk, migration_id: migration-1)'
      ),
    });
  });
});
