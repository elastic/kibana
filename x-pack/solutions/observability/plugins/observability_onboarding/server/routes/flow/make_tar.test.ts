/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { makeTar, type Entry } from './make_tar';
import * as tar from 'tar';
import expect from 'expect';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

describe('makeTar', () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'make-tar-test-'));
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('creates a valid tar archive that can be extracted', () => {
    const archive = makeTar([
      {
        type: 'Directory',
        path: 'inputs.d/',
        mode: 0o755,
      },
      {
        type: 'File',
        path: 'inputs.d/system.yml',
        mode: 0o644,
        data: 's'.repeat(512),
      },
      {
        type: 'File',
        path: 'inputs.d/redis.yml',
        mode: 0o644,
        data: 'r'.repeat(1024),
      },
    ]);

    const extracted: Entry[] = [];
    tar.listSync({
      input: archive,
      onEntry: (readEntry) => {
        extracted.push({
          type: readEntry.type,
          path: readEntry.path,
          mode: readEntry.mode,
          data: readEntry.text(),
        });
      },
    });
    tar.extractSync({ input: archive, cwd: tempDir });
    expect(fs.readFileSync(path.join(tempDir, 'inputs.d/system.yml'), 'utf8')).toBe(
      's'.repeat(512)
    );

    expect(extracted).toEqual([
      expect.objectContaining({
        type: 'Directory',
        path: 'inputs.d/',
        mode: 0o755,
      }),
      expect.objectContaining({
        type: 'File',
        path: 'inputs.d/system.yml',
        mode: 0o644,
        data: 's'.repeat(512),
      }),
      expect.objectContaining({
        type: 'File',
        path: 'inputs.d/redis.yml',
        mode: 0o644,
        data: 'r'.repeat(1024),
      }),
    ]);
  });
});
