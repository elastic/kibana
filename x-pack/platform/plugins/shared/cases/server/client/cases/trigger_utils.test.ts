/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { MAX_OBSERVABLES_PER_EVENT } from '../../../common/constants';
import type { Observable } from '../../../common/types/domain';
import { createCasesClientMockArgs } from '../mocks';
import { emitObservablesAddedEvent } from './trigger_utils';
import type { CaseSavedObjectTransformed } from '../../common/types/case';

const makeCase = (id = 'case-1', owner = 'securitySolution') =>
  ({ id, attributes: { owner } }) as unknown as CaseSavedObjectTransformed;

const makeObservable = (overrides: Partial<Observable> = {}): Observable => ({
  id: 'obs-1',
  typeKey: 'observable-type-ipv4',
  value: '1.2.3.4',
  description: 'test description',
  createdAt: '2024-01-01T00:00:00.000Z',
  updatedAt: null,
  ...overrides,
});

describe('emitObservablesAddedEvent', () => {
  it('emits observablesAdded with ids and type keys in insertion order, index-aligned', () => {
    const clientArgs = createCasesClientMockArgs();
    const theCase = makeCase();
    const observables = [
      makeObservable({ id: 'obs-1', typeKey: 'observable-type-url' }),
      makeObservable({ id: 'obs-2', typeKey: 'observable-type-ipv4' }),
      makeObservable({ id: 'obs-3', typeKey: 'observable-type-url' }),
    ];

    emitObservablesAddedEvent(clientArgs, theCase, observables);

    expect(clientArgs.casesEventBus.emitObservablesAdded).toHaveBeenCalledWith(clientArgs.request, {
      caseId: 'case-1',
      owner: 'securitySolution',
      observableIds: ['obs-1', 'obs-2', 'obs-3'],
      // index-aligned: observableTypeKeys[i] is the type of observableIds[i]; repeats are preserved
      observableTypeKeys: ['observable-type-url', 'observable-type-ipv4', 'observable-type-url'],
    });

    const [[, payload]] = (clientArgs.casesEventBus.emitObservablesAdded as jest.Mock).mock.calls;
    expect(payload.observableIds.length).toBe(payload.observableTypeKeys.length);
  });

  it('emits a single observable correctly', () => {
    const clientArgs = createCasesClientMockArgs();
    const theCase = makeCase();
    const observables = [makeObservable()];

    emitObservablesAddedEvent(clientArgs, theCase, observables);

    expect(clientArgs.casesEventBus.emitObservablesAdded).toHaveBeenCalledWith(clientArgs.request, {
      caseId: 'case-1',
      owner: 'securitySolution',
      observableIds: ['obs-1'],
      observableTypeKeys: ['observable-type-ipv4'],
    });
  });

  it('emits one event per 1,000 ids, in order, so a larger add reaches workflows in full', () => {
    const clientArgs = createCasesClientMockArgs();
    const observables = Array.from({ length: 2 * MAX_OBSERVABLES_PER_EVENT + 10 }, (_, i) =>
      makeObservable({ id: `id-${i}`, typeKey: `type-${i % 3}` })
    );

    emitObservablesAddedEvent(clientArgs, makeCase(), observables);

    const calls = (clientArgs.casesEventBus.emitObservablesAdded as jest.Mock).mock.calls;
    expect(calls.map(([, payload]) => payload.observableIds.length)).toEqual([
      MAX_OBSERVABLES_PER_EVENT,
      MAX_OBSERVABLES_PER_EVENT,
      10,
    ]);
    expect(calls.flatMap(([, payload]) => payload.observableIds)).toEqual(
      observables.map(({ id }) => id)
    );
    expect(calls.flatMap(([, payload]) => payload.observableTypeKeys)).toEqual(
      observables.map(({ typeKey }) => typeKey)
    );
    for (const [request, payload] of calls) {
      expect(request).toBe(clientArgs.request);
      expect(payload).toMatchObject({ caseId: 'case-1', owner: 'securitySolution' });
    }
  });

  it('emits nothing when nothing was added', () => {
    const clientArgs = createCasesClientMockArgs();

    emitObservablesAddedEvent(clientArgs, makeCase(), []);

    expect(clientArgs.casesEventBus.emitObservablesAdded).not.toHaveBeenCalled();
  });

  it('does not include value or description in the payload', () => {
    const clientArgs = createCasesClientMockArgs();
    const theCase = makeCase();
    emitObservablesAddedEvent(clientArgs, theCase, [makeObservable()]);

    const [[, payload]] = (clientArgs.casesEventBus.emitObservablesAdded as jest.Mock).mock.calls;

    expect(payload).not.toHaveProperty('value');
    expect(payload).not.toHaveProperty('description');
    expect(payload).not.toHaveProperty('observables');
  });

  it('uses the case owner from the SO attributes', () => {
    const clientArgs = createCasesClientMockArgs();
    const theCase = makeCase('case-2', 'observability');
    emitObservablesAddedEvent(clientArgs, theCase, [makeObservable()]);

    expect(clientArgs.casesEventBus.emitObservablesAdded).toHaveBeenCalledWith(
      clientArgs.request,
      expect.objectContaining({ owner: 'observability', caseId: 'case-2' })
    );
  });
});
