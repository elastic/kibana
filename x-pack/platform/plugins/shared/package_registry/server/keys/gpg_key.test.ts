/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createHash } from 'crypto';
import { readFile } from 'fs/promises';
import { join } from 'path';
import { REPO_ROOT } from '@kbn/repo-info';

// The Kibana build downloads this key for Fleet and checks it against a SHA-512 pinned there.
const FLEET_KEY_TASK = join(REPO_ROOT, 'src/dev/build/tasks/fleet/download_elastic_gpg_key.ts');
const KEY_PATH = join(__dirname, 'gpg_key_elasticsearch');

// Guards the trust root: a changed key file fails here unless Fleet's pinned hash changes too.
describe('the committed Elastic GPG key', () => {
  it('is the key Fleet trusts, by the SHA-512 its build task pins', async () => {
    const task = await readFile(FLEET_KEY_TASK, 'utf8');
    const [, pinned] = task.match(/GPG_KEY_SHA512\s*=\s*'([0-9a-f]{128})'/) ?? [];
    expect(pinned).toMatch(/^[0-9a-f]{128}$/);

    const key = await readFile(KEY_PATH);
    expect(createHash('sha512').update(key).digest('hex')).toBe(pinned);
  });

  it('holds a public key only', async () => {
    const openpgp = await import('openpgp');
    const key = await openpgp.readKey({ armoredKey: await readFile(KEY_PATH, 'utf8') });

    expect(key.isPrivate()).toBe(false);
  });
});
