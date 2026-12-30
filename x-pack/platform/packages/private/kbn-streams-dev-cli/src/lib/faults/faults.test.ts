/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { StreamsUnit } from '@kbn/streams-schema';
import type { FaultDeps } from './faults';
import {
  destinationKeyName,
  isFaultKind,
  restore,
  revokeDestinationKeys,
  selectKeyedDestinations,
  stopCollector,
} from './faults';

const unit = {
  sources: [],
  processors: [],
  destinations: [
    { id: 'es-production', type: 'elasticsearch' },
    { id: 'es-staging', type: 'elasticsearch' },
    { id: 'archive', type: 's3' },
  ],
  pipelines: [],
} as unknown as StreamsUnit.Configuration;

const createDeps = (overrides: Partial<FaultDeps> = {}) => {
  const calls: string[] = [];
  const logged: string[] = [];
  const deps: FaultDeps = {
    getPublishedUnit: async () => unit,
    invalidateApiKeysByName: async (name) => {
      calls.push(`invalidate ${name}`);
      return { invalidated: 1, alreadyInvalid: 0 };
    },
    findCollector: async () => ({ name: 'streams-default', namespace: 'ns', replicas: 1 }),
    findController: async () => ({ name: 'streams-controller', namespace: 'ctl', replicas: 1 }),
    scale: async ({ name }, replicas) => {
      calls.push(`scale ${name} ${replicas}`);
    },
    validateUnit: async () => {
      calls.push('validate');
      return { valid: true, diagnostics: [] };
    },
    resetUnit: async () => {
      calls.push('reset');
    },
    publishUnit: async () => {
      calls.push('publish');
    },
    log: {
      info: (message) => logged.push(message),
      warning: (message) => logged.push(`warning: ${message}`),
    },
    ...overrides,
  };
  return { deps, calls, logged };
};

describe('isFaultKind', () => {
  it.each([
    ['revoke-destination-keys', true],
    ['stop-collector', true],
    ['restore', true],
    ['revoke', false],
    ['', false],
  ])('%p is %p', (value, expected) => {
    expect(isFaultKind(value)).toBe(expected);
  });
});

describe('selectKeyedDestinations', () => {
  it('takes every local Elasticsearch destination by default', () => {
    expect(selectKeyedDestinations(unit, [])).toStrictEqual(['es-production', 'es-staging']);
  });

  it('takes only the requested ones', () => {
    expect(selectKeyedDestinations(unit, ['es-staging'])).toStrictEqual(['es-staging']);
  });

  it.each([['archive'], ['nope']])('refuses %p, which has no minted key', (id) => {
    expect(() => selectKeyedDestinations(unit, [id])).toThrow('es-production, es-staging');
  });
});

describe('revokeDestinationKeys', () => {
  it('invalidates the key of each destination by its name', async () => {
    const { deps, calls } = createDeps();

    await revokeDestinationKeys(deps, []);

    expect(calls).toStrictEqual([
      `invalidate ${destinationKeyName('es-production')}`,
      `invalidate ${destinationKeyName('es-staging')}`,
    ]);
  });

  it('warns when no key carries the name, so nothing was revoked', async () => {
    const { deps, logged } = createDeps({
      invalidateApiKeysByName: async () => ({ invalidated: 0, alreadyInvalid: 0 }),
    });

    await revokeDestinationKeys(deps, ['es-staging']);

    expect(logged).toStrictEqual([
      'warning: No key is named streams-destination-es-staging, so es-staging still writes.',
    ]);
  });

  it('fails when no unit is published', async () => {
    const { deps } = createDeps({ getPublishedUnit: async () => undefined });

    await expect(revokeDestinationKeys(deps, [])).rejects.toThrow('No unit is published');
  });
});

describe('stopCollector', () => {
  const stopped = (name: string) => async () => ({ name, namespace: 'ns', replicas: 0 });

  it('stops the controller before the collector, so the controller cannot bring it back', async () => {
    const { deps, calls } = createDeps();

    await stopCollector(deps);

    expect(calls).toStrictEqual(['scale streams-controller 0', 'scale streams-default 0']);
  });

  it('does nothing to a controller and a collector that are already stopped', async () => {
    const { deps, calls } = createDeps({
      findCollector: stopped('streams-default'),
      findController: stopped('streams-controller'),
    });

    await stopCollector(deps);

    expect(calls).toStrictEqual([]);
  });

  it.each([
    ['collector', { findCollector: async () => undefined }, 'no collector'],
    ['controller', { findController: async () => undefined }, 'controller has no Deployment'],
  ])('fails when there is no %s', async (_name, overrides, message) => {
    const { deps, calls } = createDeps(overrides);

    await expect(stopCollector(deps)).rejects.toThrow(message);
    expect(calls).toStrictEqual([]);
  });
});

describe('restore', () => {
  const stopped = (name: string) => async () => ({ name, namespace: 'ns', replicas: 0 });

  it('starts the controller, then the collector, then clears and republishes the unit', async () => {
    const { deps, calls } = createDeps({
      findCollector: stopped('streams-default'),
      findController: stopped('streams-controller'),
    });

    await restore(deps);

    expect(calls).toStrictEqual([
      'validate',
      'scale streams-controller 1',
      'scale streams-default 1',
      'reset',
      'publish',
    ]);
  });

  it('leaves a running controller and collector alone', async () => {
    const { deps, calls } = createDeps();

    await restore(deps);

    expect(calls).toStrictEqual(['validate', 'reset', 'publish']);
  });

  it('changes nothing when Kibana cannot validate the unit', async () => {
    const { deps, calls } = createDeps({
      findController: stopped('streams-controller'),
      validateUnit: async () => {
        throw new Error('Kibana answered 502');
      },
    });

    await expect(restore(deps)).rejects.toThrow('so nothing was changed. Kibana answered 502');
    expect(calls).toStrictEqual([]);
  });

  it('points at the distributor URL when validation fails, as with the proxy left in place', async () => {
    const { deps } = createDeps({
      validateUnit: async () => {
        throw new Error('Kibana answered 502');
      },
    });

    await expect(restore(deps)).rejects.toThrow('recording proxy');
  });

  it('changes nothing when the unit is not valid, and says why', async () => {
    const { deps, calls } = createDeps({
      validateUnit: async () => ({
        valid: false,
        diagnostics: [{ severity: 'error', code: 'bad', message: 'The pipeline has no source.' }],
      }),
    });

    await expect(restore(deps)).rejects.toThrow('The pipeline has no source.');
    expect(calls).toStrictEqual([]);
  });

  it('says how to recover when the publish fails after the unit was cleared', async () => {
    const { deps, calls } = createDeps({
      publishUnit: async () => {
        throw new Error('Publishing failed. PUT answered 502');
      },
    });

    await expect(restore(deps)).rejects.toThrow(
      'Kibana has cleared the unit and the publish failed'
    );
    expect(calls).toStrictEqual(['validate', 'reset']);
  });

  it('publishes the unit that was published before the reset', async () => {
    const published: StreamsUnit.Configuration[] = [];
    const { deps } = createDeps({
      publishUnit: async (toPublish) => {
        published.push(toPublish);
      },
    });

    await restore(deps);

    expect(published).toStrictEqual([unit]);
  });
});
