/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

jest.mock('child_process');
jest.mock('fs');
jest.mock('../utils.ts', () => ({ getKibanaDir: () => '/repo' }));

import { execFileSync, execSync } from 'child_process';
import { existsSync } from 'fs';
import { queryMoonChangedFiles, queryMoonTasks, getAffectedProjectsMoon } from './strategy_moon.ts';

const mockExecFileSync = jest.mocked(execFileSync);
const mockExistsSync = existsSync as jest.Mock;

const moonResponse = JSON.stringify({ projects: [{ id: '@kbn/foo' }] });

afterEach(() => {
  jest.clearAllMocks();
});

describe('queryMoonChangedFiles', () => {
  it('includes deleted files and both sides of renames in the committed range', () => {
    mockExistsSync.mockReturnValue(true);
    const files = ['first.ts', 'renamed.test.ts', 'removed.ts'];
    mockExecFileSync.mockReturnValueOnce(JSON.stringify({ files }));

    expect(queryMoonChangedFiles('base', 'head')).toEqual(files);
    expect(mockExecFileSync).toHaveBeenCalledWith(
      '/repo/node_modules/.bin/moon',
      [
        'query',
        'changed-files',
        '--remote',
        '--default-branch=false',
        '--base',
        'base',
        '--head',
        'head',
      ],
      expect.anything()
    );
  });

  it('rejects an incomplete response', () => {
    mockExecFileSync.mockReturnValueOnce('{}');
    expect(() => queryMoonChangedFiles('base', 'head')).toThrow('Invalid changed files');
  });
});

describe('queryMoonTasks', () => {
  it('passes the entire diff to Moon and returns the runnable tasks', () => {
    mockExistsSync.mockReturnValue(true);
    const tasks = { platform: { args: ['runner', 'platform'] } };
    mockExecFileSync.mockReturnValueOnce(JSON.stringify({ tasks: { ftr: tasks } }));
    const files = ['foo/index.ts', 'bar/index.test.ts'];
    expect(queryMoonTasks('ftr', files)).toEqual(tasks);
    expect(mockExecFileSync).toHaveBeenCalledTimes(1);
    expect(mockExecFileSync).toHaveBeenCalledWith(
      '/repo/node_modules/.bin/moon',
      ['query', 'tasks', '--project', '^ftr$', '--affected', '--downstream', 'deep'],
      expect.objectContaining({ input: JSON.stringify({ files }) })
    );
  });

  it('can check the task definitions without filtering for affected tasks', () => {
    mockExistsSync.mockReturnValue(true);
    mockExecFileSync.mockReturnValueOnce(JSON.stringify({ tasks: {} }));
    expect(queryMoonTasks('ftr')).toEqual({});
    expect(mockExecFileSync).toHaveBeenCalledWith(
      '/repo/node_modules/.bin/moon',
      ['query', 'tasks', '--project', '^ftr$'],
      expect.anything()
    );
  });
});

describe('getAffectedProjectsMoon', () => {
  it('invokes the moon binary directly from node_modules/.bin (not via PATH)', () => {
    mockExistsSync.mockReturnValue(true);
    mockExecFileSync
      .mockReturnValueOnce('resolved-sha\n') // git merge-base
      .mockReturnValueOnce(moonResponse); // moon query

    const result = getAffectedProjectsMoon('main', false);

    expect(result).toEqual(new Set(['@kbn/foo']));
    expect(mockExecFileSync).toHaveBeenCalledWith(
      '/repo/node_modules/.bin/moon',
      ['query', 'projects', '--affected'],
      expect.objectContaining({
        env: expect.objectContaining({ MOON_BASE: 'resolved-sha', MOON_HEAD: 'HEAD' }),
      })
    );
  });

  it('recomputes the merge base locally instead of trusting the raw ref, mirroring the git strategy', () => {
    mockExistsSync.mockReturnValue(true);
    mockExecFileSync.mockReturnValueOnce('resolved-sha\n').mockReturnValueOnce(moonResponse);

    getAffectedProjectsMoon('some-possibly-stale-ref', false);

    expect(mockExecFileSync).toHaveBeenNthCalledWith(
      1,
      'git',
      ['merge-base', 'some-possibly-stale-ref', 'HEAD'],
      expect.anything()
    );
    expect(mockExecFileSync).toHaveBeenNthCalledWith(
      2,
      expect.anything(),
      expect.anything(),
      expect.objectContaining({ env: expect.objectContaining({ MOON_BASE: 'resolved-sha' }) })
    );
  });

  it('falls back to `pnpm exec which moon` when node_modules/.bin/moon is missing', () => {
    mockExistsSync.mockReturnValue(false);
    jest.mocked(execSync).mockReturnValueOnce('/resolved/moon\n');
    mockExecFileSync
      .mockReturnValueOnce('resolved-sha\n') // git merge-base
      .mockReturnValueOnce(moonResponse); // moon query

    getAffectedProjectsMoon('main', false);

    expect(execSync).toHaveBeenCalledWith('pnpm --silent exec which moon', expect.anything());
    expect(mockExecFileSync).toHaveBeenNthCalledWith(
      2,
      '/resolved/moon',
      ['query', 'projects', '--affected'],
      expect.anything()
    );
  });
});
