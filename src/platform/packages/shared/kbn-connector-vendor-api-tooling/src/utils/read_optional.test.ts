/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { readOptional } from './read_optional';

describe('readOptional', () => {
  let directory: string;

  beforeAll(async () => {
    directory = await fs.mkdtemp(path.join(os.tmpdir(), 'read_optional'));
  });

  afterAll(async () => {
    await fs.rm(directory, { recursive: true, force: true });
  });

  it('reads a file, and gives nothing for a missing one', async () => {
    const file = path.join(directory, 'file.txt');
    await fs.writeFile(file, 'text');

    await expect(readOptional(file)).resolves.toBe('text');
    await expect(readOptional(path.join(directory, 'missing.txt'))).resolves.toBeUndefined();
  });

  it('fails for what it cannot read', async () => {
    await expect(readOptional(directory)).rejects.toThrow('EISDIR');
  });
});
