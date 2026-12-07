/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SecretUndecryptableError } from '@kbn/secrets';
import { createSecretsResolver, READ_CONCURRENCY } from './secrets_resolver';
import type { SecretsStorage, StoredSecret } from '../client/storage';

const stored = (name: string, value: string): StoredSecret => ({
  entry: {
    name,
    value,
    createdAt: '2026-01-01T00:00:00.000Z',
    createdBy: 'user',
    updatedAt: '2026-01-01T00:00:00.000Z',
    updatedBy: 'user',
  },
  version: '1',
});

const createStorage = (get: SecretsStorage['get']) => ({ get: jest.fn(get) });

describe('createSecretsResolver', () => {
  it('returns the value of every secret that is found', async () => {
    const storage = createStorage(async ({ name }) => stored(name, `value-of-${name}`));

    const resolved = await createSecretsResolver({ storage }).resolve({ names: ['a', 'b'] });

    expect(resolved).toEqual({
      values: new Map([
        ['a', 'value-of-a'],
        ['b', 'value-of-b'],
      ]),
      missing: [],
      unreadable: [],
      invalid: [],
    });
  });

  it('reports a secret that does not exist as missing', async () => {
    const storage = createStorage(async ({ name }) =>
      name === 'a' ? stored('a', 'value-of-a') : undefined
    );

    const resolved = await createSecretsResolver({ storage }).resolve({ names: ['a', 'gone'] });

    expect(resolved.values).toEqual(new Map([['a', 'value-of-a']]));
    expect(resolved.missing).toEqual(['gone']);
  });

  it('reports a secret that no longer decrypts as unreadable, without its value', async () => {
    const storage = createStorage(async ({ name }) => {
      throw new SecretUndecryptableError(name);
    });

    const resolved = await createSecretsResolver({ storage }).resolve({ names: ['broken'] });

    expect(resolved.values.size).toBe(0);
    expect(resolved.unreadable).toEqual([
      { name: 'broken', message: expect.stringContaining('"broken"') },
    ]);
  });

  it('reports a name that cannot be a secret name as invalid, without reading storage', async () => {
    const storage = createStorage(async () => undefined);

    const resolved = await createSecretsResolver({ storage }).resolve({
      names: ['not a valid name!', '../x'],
    });

    expect(resolved.invalid).toEqual(['not a valid name!', '../x']);
    expect(resolved.missing).toEqual([]);
    expect(storage.get).not.toHaveBeenCalled();
  });

  it('reads a name once', async () => {
    const storage = createStorage(async ({ name }) => stored(name, 'a-value'));

    await createSecretsResolver({ storage }).resolve({ names: ['a', 'a'] });

    expect(storage.get).toHaveBeenCalledTimes(1);
  });

  it('reads at most READ_CONCURRENCY names at once', async () => {
    let reading = 0;
    let mostAtOnce = 0;
    const storage = createStorage(async ({ name }) => {
      reading++;
      mostAtOnce = Math.max(mostAtOnce, reading);
      await new Promise((resolve) => setImmediate(resolve));
      reading--;
      return stored(name, 'a-value');
    });
    const names = Array.from({ length: 50 }, (_, index) => `name_${index}`);

    const resolved = await createSecretsResolver({ storage }).resolve({ names });

    expect(resolved.values.size).toBe(names.length);
    expect(mostAtOnce).toBe(READ_CONCURRENCY);
  });

  it('lets any other failure through', async () => {
    const storage = createStorage(async () => {
      throw new Error('storage is down');
    });

    await expect(createSecretsResolver({ storage }).resolve({ names: ['a'] })).rejects.toThrow(
      'storage is down'
    );
  });
});
