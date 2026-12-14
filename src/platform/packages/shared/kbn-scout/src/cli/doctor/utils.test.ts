/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import Os from 'os';
import execa from 'execa';
import {
  braces,
  formatAge,
  formatAgeOf,
  getAncestorPids,
  getScoutServerPids,
  tildify,
} from './utils';

jest.mock('execa');

const execaMock = execa as unknown as jest.Mock;

const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000);

const mockPs = (output: Partial<Record<'command' | 'ppid', string>>) => {
  execaMock.mockImplementation(async (file: string, args: string[]) => {
    if (file !== 'ps') {
      throw new Error(`unexpected command ${file}`);
    }
    const format = args[args.length - 1];
    const stdout = format === 'pid=,command=' ? output.command : output.ppid;
    if (stdout === undefined) {
      throw new Error(`unexpected ps format ${format}`);
    }
    return { stdout };
  });
};

beforeEach(() => execaMock.mockReset());

describe('formatAge', () => {
  it('reports anything under an hour without a number', () => {
    expect(formatAge(hoursAgo(0))).toBe('less than an hour ago');
  });

  it('reports hours up to a day', () => {
    expect(formatAge(hoursAgo(5))).toBe('5h ago');
    expect(formatAge(hoursAgo(23))).toBe('23h ago');
  });

  it('reports days beyond that, singular for one', () => {
    expect(formatAge(hoursAgo(24))).toBe('1 day ago');
    expect(formatAge(hoursAgo(72))).toBe('3 days ago');
  });
});

describe('formatAgeOf', () => {
  it('formats a real timestamp', () => {
    expect(formatAgeOf(hoursAgo(5).toISOString())).toBe('5h ago');
  });

  it('returns undefined for the epoch a reproducible build stamps', () => {
    expect(formatAgeOf('1970-01-01T00:00:00Z')).toBeUndefined();
  });

  it('returns undefined when there is no timestamp to read', () => {
    expect(formatAgeOf(undefined)).toBeUndefined();
    expect(formatAgeOf('not a date')).toBeUndefined();
  });
});

describe('braces', () => {
  it('leaves a single item alone', () => {
    expect(braces(['1243'])).toBe('1243');
  });

  it('brace-expands several', () => {
    expect(braces(['1243', '1255'])).toBe('{1243,1255}');
  });
});

describe('tildify', () => {
  it('shortens the home directory', () => {
    expect(tildify(`${Os.homedir()}/.elastic/cloud.json`)).toBe('~/.elastic/cloud.json');
  });

  it('leaves a path outside it alone', () => {
    expect(tildify('/tmp/cloud.json')).toBe('/tmp/cloud.json');
  });
});

describe('getScoutServerPids', () => {
  const PS_OUTPUT = [
    ' 1234 /Users/dev/.nvm/versions/node/v20.0.0/bin/node scripts/scout start-server --arch serverless --domain search',
    ' 2345 /usr/local/bin/node scripts/scout start-server --arch=stateful --domain classic',
    ' 3456 /bin/zsh -c node scripts/scout start-server --arch stateful',
    ' 4567 /usr/local/bin/node scripts/scout run-tests --arch stateful --domain classic',
  ].join('\n');

  beforeEach(() => mockPs({ command: PS_OUTPUT }));

  it('finds every start-server process when no architecture is given', async () => {
    await expect(getScoutServerPids()).resolves.toEqual(['1234', '2345']);
  });

  it('filters by architecture, reading the flag in both spellings', async () => {
    await expect(getScoutServerPids('serverless')).resolves.toEqual(['1234']);
    await expect(getScoutServerPids('stateful')).resolves.toEqual(['2345']);
  });

  it('ignores processes that are not node running start-server', async () => {
    await expect(getScoutServerPids()).resolves.not.toContain('3456');
    await expect(getScoutServerPids()).resolves.not.toContain('4567');
  });

  it('returns nothing when ps is unavailable', async () => {
    execaMock.mockRejectedValue(new Error('ps: command not found'));
    await expect(getScoutServerPids()).resolves.toEqual([]);
  });
});

describe('getAncestorPids', () => {
  beforeEach(() => mockPs({ ppid: [' 100 1', ' 200 100', ' 300 200'].join('\n') }));

  it('walks up the tree, nearest first, stopping before launchd', async () => {
    await expect(getAncestorPids('300')).resolves.toEqual(['200', '100']);
  });

  it('returns nothing for a pid it cannot place', async () => {
    await expect(getAncestorPids('999')).resolves.toEqual([]);
  });
});
