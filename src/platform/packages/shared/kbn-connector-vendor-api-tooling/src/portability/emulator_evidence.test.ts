/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import * as recordActionsModule from '../record_connectors/record/record_actions';
import { listConnectors } from '../shared/common/find_connector';
import { confirmedCode, gatherEmulatorEvidence, needsEmulatorEvidence } from './emulator_evidence';

describe('needsEmulatorEvidence', () => {
  it('asks about a response type guessed from a handler failing on the placeholder response', () => {
    expect(
      needsEmulatorEvidence({
        state: 'not_portable',
        code: 'response_type',
        reason: 'it throws after its request, on the response: x is not a function',
      })
    ).toBe(true);
  });

  it('leaves alone what the port decided itself, and other codes', () => {
    expect(
      needsEmulatorEvidence({
        state: 'not_portable',
        code: 'response_type',
        reason: 'it sends a Buffer body',
      })
    ).toBe(false);
    expect(
      needsEmulatorEvidence({
        state: 'not_portable',
        code: 'pagination',
        reason: 'it throws after its request, on the response: nextLink',
      })
    ).toBe(false);
  });

  it('asks about what an empty placeholder response can hide', () => {
    expect(needsEmulatorEvidence({ state: 'portable', code: null, reason: null })).toBe(true);
    expect(
      needsEmulatorEvidence({
        state: 'not_portable',
        code: 'handler_default',
        reason: 'it has its own fallback for an input: input.limit falls back to 100',
      })
    ).toBe(true);
    expect(
      needsEmulatorEvidence({
        state: 'not_portable',
        code: 'response_type',
        reason: 'it only uses input.objectId after its request, on the response',
      })
    ).toBe(true);
  });
});

describe('confirmedCode', () => {
  it('turns a response type into chained requests when the action calls several operations', () => {
    expect(confirmedCode('response_type', { operations: 2, threw: false })).toBe(
      'chained_requests'
    );
  });

  it.each([
    [{ operations: 1, threw: false }],
    [{ operations: 1, threw: true }],
    [{ operations: 0, threw: true }],
    [undefined],
  ])('keeps a response type when the evidence is %j', (evidence) => {
    expect(confirmedCode('response_type', evidence)).toBe('response_type');
  });

  it('turns a portable action into chained requests when it calls several operations', () => {
    expect(confirmedCode(null, { operations: 2, threw: false })).toBe('chained_requests');
    expect(confirmedCode(null, { operations: 1, threw: false })).toBeNull();
    expect(confirmedCode('handler_default', { operations: 2, threw: false })).toBe(
      'chained_requests'
    );
  });

  it('never changes another code', () => {
    expect(confirmedCode('pagination', { operations: 3, threw: false })).toBe('pagination');
  });
});

describe('gatherEmulatorEvidence', () => {
  it('only runs the actions it is asked about, without the test', async () => {
    const entry = (await listConnectors()).find(
      ({ connector }) => connector.metadata.id === '.mattermost'
    );
    if (!entry) {
      throw new Error('.mattermost is not a connector');
    }
    const recording = jest.spyOn(recordActionsModule, 'recordActions');
    const evidence = await gatherEmulatorEvidence({ ...entry, actions: ['listTeams'] });
    const [[{ connector }]] = recording.mock.calls;
    recording.mockRestore();

    expect(Object.keys(connector.actions)).toEqual(['listTeams']);
    expect(connector.test.enabled).toBe(false);
    expect(evidence).toEqual({ listTeams: expect.objectContaining({ operations: 2 }) });
  }, 120_000);
});
