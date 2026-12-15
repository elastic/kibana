/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { stripManagedMeta } from './strip_managed_meta';

describe('stripManagedMeta', () => {
  it('SHOULD return undefined WHEN meta is undefined', () => {
    expect(stripManagedMeta(undefined)).toBeUndefined();
  });

  it('SHOULD return undefined WHEN meta is empty', () => {
    expect(stripManagedMeta({})).toBeUndefined();
  });

  it('SHOULD return undefined WHEN meta only has managed markers', () => {
    expect(stripManagedMeta({ managed: true, managed_by: 'fleet' })).toBeUndefined();
  });

  it('SHOULD remove managed markers and keep other keys', () => {
    expect(
      stripManagedMeta({ managed: true, managed_by: 'fleet', package: { name: '1password' } })
    ).toEqual({ package: { name: '1password' } });
  });

  it('SHOULD not mutate the input', () => {
    const meta = { managed: true, managed_by: 'fleet', custom: 'value' };

    stripManagedMeta(meta);

    expect(meta).toEqual({ managed: true, managed_by: 'fleet', custom: 'value' });
  });
});
