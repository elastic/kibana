/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { StepHandlerContext } from '@kbn/workflows-extensions/server';
import type { SecurityPluginStart } from '@kbn/security-plugin-types-server';
import { clearRelationshipsInputSchema } from '../../../common/workflow/steps/clear_relationships';
import { buildCheckPrivilegesResponse } from './check_privileges.mock';
import { getClearRelationshipsStepDefinition } from './clear_relationships';

const fakeRequest = { fake: true };
const scopedEsClient = { scoped: true };

const createMockContext = (
  input: Record<string, unknown>,
  abortSignal: AbortSignal = new AbortController().signal
) =>
  ({
    input,
    config: {},
    rawInput: input,
    contextManager: {
      getContext: jest.fn().mockReturnValue({ workflow: { spaceId: 'my-space' } }),
      getScopedEsClient: jest.fn().mockReturnValue(scopedEsClient),
      getFakeRequest: jest.fn().mockReturnValue(fakeRequest),
    },
    logger: { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() },
    abortSignal,
    stepId: 'reset',
    stepType: 'entityStore.clearRelationships',
  }) as unknown as StepHandlerContext<unknown, unknown>;

describe('clearRelationshipsStepDefinition', () => {
  const clearRelationshipIds = jest.fn();
  const createRelationshipsClient = jest.fn();
  const checkPrivileges = jest.fn();

  const stepDefinition = getClearRelationshipsStepDefinition({
    createRelationshipsClient,
    getSecurityStart: async () =>
      ({
        authz: {
          checkPrivilegesDynamicallyWithRequest: () => checkPrivileges,
          actions: { api: { get: (privilege: string) => `api:${privilege}` } },
        },
      }) as unknown as SecurityPluginStart,
  });

  beforeEach(() => {
    jest.clearAllMocks();
    createRelationshipsClient.mockReturnValue({ clearRelationshipIds });
    clearRelationshipIds.mockResolvedValue({ total: 5, updated: 4 });
    checkPrivileges.mockResolvedValue(buildCheckPrivilegesResponse(true, 'my-space'));
  });

  it('clears each relationship of the source as the identity the workflow runs as', async () => {
    const context = createMockContext({
      entity_source: 'workday',
      relationships: ['accesses_frequently', 'accesses_infrequently'],
    });

    const result = await stepDefinition.handler(context);

    expect(createRelationshipsClient).toHaveBeenCalledWith(scopedEsClient, 'my-space');
    expect(clearRelationshipIds.mock.calls).toEqual([
      [
        {
          entitySource: 'workday',
          relationshipKey: 'accesses_frequently',
          signal: context.abortSignal,
        },
      ],
      [
        {
          entitySource: 'workday',
          relationshipKey: 'accesses_infrequently',
          signal: context.abortSignal,
        },
      ],
    ]);
    expect(result.output).toEqual({ matched: 10, cleared: 8 });
  });

  it('clears a relationship that is listed twice once', async () => {
    await stepDefinition.handler(
      createMockContext({ entity_source: 'workday', relationships: ['supervises', 'supervises'] })
    );

    expect(clearRelationshipIds).toHaveBeenCalledTimes(1);
  });

  it('fails without clearing when the user cannot update the Entity Store', async () => {
    checkPrivileges.mockResolvedValue(buildCheckPrivilegesResponse(false, 'my-space'));

    await expect(
      stepDefinition.handler(
        createMockContext({ entity_source: 'workday', relationships: ['supervises'] })
      )
    ).rejects.toMatchObject({ type: 'PermissionError', retryable: false });
    expect(clearRelationshipIds).not.toHaveBeenCalled();
  });

  it('fails when the relationships could not be cleared', async () => {
    clearRelationshipIds.mockRejectedValue(new Error('task exploded'));

    await expect(
      stepDefinition.handler(
        createMockContext({ entity_source: 'workday', relationships: ['supervises'] })
      )
    ).rejects.toThrow('task exploded');
  });

  describe('input schema', () => {
    it('accepts a source and its relationship types', () => {
      const result = clearRelationshipsInputSchema.safeParse({
        entity_source: 'workday',
        relationships: ['supervises'],
      });
      expect(result.success).toBe(true);
    });

    it('rejects an unknown relationship type', () => {
      const result = clearRelationshipsInputSchema.safeParse({
        entity_source: 'workday',
        relationships: ['befriends'],
      });
      expect(result.success).toBe(false);
    });

    it('rejects a run that names no relationship type', () => {
      const result = clearRelationshipsInputSchema.safeParse({
        entity_source: 'workday',
        relationships: [],
      });
      expect(result.success).toBe(false);
    });

    it('rejects an empty source, which would match no entity', () => {
      const result = clearRelationshipsInputSchema.safeParse({
        entity_source: '',
        relationships: ['supervises'],
      });
      expect(result.success).toBe(false);
    });
  });
});
