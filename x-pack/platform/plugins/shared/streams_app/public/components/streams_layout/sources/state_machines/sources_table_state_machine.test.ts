/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { STREAMS_DEFAULT_UNIT_ID, UNIT_CHANGED_CODE } from '@kbn/streams-plugin/common';
import { coreMock } from '@kbn/core/public/mocks';
import { createActor, waitFor, type Actor } from 'xstate';
import { createDefaultUnit, createUnitRepository } from '../../../../services/unit_repository';
import type { SourceApiKeyGenerationDeps } from '../source_api_keys';
import { sourcesTableStateMachine } from './sources_table_state_machine';

const R1 = '1'.repeat(64);
const R2 = '2'.repeat(64);
const CHANGED_MESSAGE = 'The saved Map has changed. Reload the page and try again.';
const PUT = 'PUT /internal/streams/unit/{id}';

describe('sourcesTableStateMachine against a changed Map', () => {
  const unit = createDefaultUnit();
  let actor: Actor<typeof sourcesTableStateMachine>;
  let unitFetch: jest.Mock;

  const sentRevisions = () =>
    unitFetch.mock.calls
      .filter(([endpoint]: [string]) => endpoint === PUT)
      .map(([, { params }]) => params.body.expected_revision);

  beforeEach(async () => {
    unitFetch = jest.fn(async (endpoint: string) => {
      if (endpoint === 'GET /internal/streams/unit/{id}') {
        return { ...unit, revision: R1 };
      }
      throw Object.assign(new Error(CHANGED_MESSAGE), {
        name: 'HttpFetchError',
        request: {},
        body: {
          statusCode: 409,
          error: 'Conflict',
          message: CHANGED_MESSAGE,
          attributes: { data: { code: UNIT_CHANGED_CODE, current_revision: R2 } },
        },
      });
    });
    const repository = createUnitRepository({
      streamsRepositoryClient: { fetch: unitFetch } as never,
      unitId: STREAMS_DEFAULT_UNIT_ID,
    });
    actor = createActor(sourcesTableStateMachine, {
      input: {
        apiKeyGenerationDeps: {
          streamsRepositoryClient: { fetch: jest.fn() },
          unitId: STREAMS_DEFAULT_UNIT_ID,
        } as unknown as SourceApiKeyGenerationDeps,
        toasts: coreMock.createStart().notifications.toasts,
        loadUnitDefinition: repository.load,
        persistUnitDefinition: repository.persist,
      },
    });
    actor.start();
    await waitFor(actor, (snapshot) => snapshot.matches('ready'));
  });

  afterEach(() => {
    actor.stop();
  });

  it('loads the unit without its revision', () => {
    expect(actor.getSnapshot().context.unitDefinition).toEqual(unit);
    expect(actor.getSnapshot().context.unitDefinition).not.toHaveProperty('revision');
  });

  it('shows the server message and keeps the loaded unit when a delete is refused', async () => {
    const { sourcesRef } = actor.getSnapshot().context;

    sourcesRef.send({ type: 'source.delete', sourceId: 'nop-input' });
    await waitFor(actor, (snapshot) => snapshot.matches('failed'));

    const { context } = actor.getSnapshot();
    expect(context.error?.message).toBe(CHANGED_MESSAGE);
    expect(context.unitDefinition).toEqual(unit);
    expect(sourcesRef.getSnapshot().context.unitDefinition).toEqual(unit);
    expect(sentRevisions()).toEqual([R1]);
  });
});
