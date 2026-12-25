/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createHash } from 'crypto';
import { createContentHashVerifier } from './content_hash_verifier';

const sha256 = (content: string | Buffer) => createHash('sha256').update(content).digest('hex');

describe('createContentHashVerifier', () => {
  const verifier = createContentHashVerifier();
  const yaml = 'id: .a\n';
  const entry = {
    id: '.a',
    version: '1.0.0',
    path: 'a.yaml',
    contentHash: `sha256:${sha256(yaml)}`,
  };

  it('accepts a definition that matches its hash, in any case', async () => {
    await expect(verifier.verifyDefinition(entry, yaml)).resolves.toBeUndefined();
    await expect(
      verifier.verifyDefinition({ ...entry, contentHash: entry.contentHash.toUpperCase() }, yaml)
    ).resolves.toBeUndefined();
  });

  it('rejects a definition that does not match its hash', async () => {
    await expect(verifier.verifyDefinition(entry, `${yaml}# changed`)).rejects.toThrow(
      '".a" version 1.0.0 does not match its contentHash'
    );
  });

  it('rejects a definition hash that is not sha256', async () => {
    await expect(
      verifier.verifyDefinition({ ...entry, contentHash: 'md5:abc' }, yaml)
    ).rejects.toThrow('is not a sha256 hash');
  });

  it('checks assets against their sha256', async () => {
    const icon = Buffer.from('<svg/>');

    await expect(
      verifier.verifyAsset({ path: 'icon.svg', sha256: sha256(icon) }, icon)
    ).resolves.toBeUndefined();
    await expect(
      verifier.verifyAsset({ path: 'icon.svg', sha256: sha256('other') }, icon)
    ).rejects.toThrow('Asset "icon.svg" does not match its contentHash');
  });
});
