/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { ES_SERVERLESS_DEFAULT_IMAGE } from '@kbn/es';
import { dockerChecks } from './docker';
import { getScoutServerPids, tryExec } from '../utils';

jest.mock('../utils', () => ({
  ...jest.requireActual('../utils'),
  tryExec: jest.fn(),
  getScoutServerPids: jest.fn(),
}));

const tryExecMock = tryExec as jest.MockedFunction<typeof tryExec>;
const getScoutServerPidsMock = getScoutServerPids as jest.MockedFunction<typeof getScoutServerPids>;

const findCheck = (title: string) => {
  const check = dockerChecks.find((candidate) => candidate.title === title);
  if (!check) {
    throw new Error(`no check titled ${title}`);
  }
  return check;
};

const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();

const inspectOutput = (metadata?: { LastTagTime: string }) =>
  JSON.stringify({
    // the published image is a reproducible build, so it always carries the epoch
    Created: '1970-01-01T00:00:00Z',
    Size: 1_600_000_000,
    Id: 'sha256:99cb0cb6fe3f1a2b3c4d',
    ...(metadata ? { Metadata: metadata } : {}),
  });

beforeEach(() => {
  tryExecMock.mockReset();
  getScoutServerPidsMock.mockReset().mockResolvedValue([]);
});

describe('Elasticsearch serverless image', () => {
  const check = findCheck('Elasticsearch serverless image');

  it('ages the image by when it was pulled, not by its reproducible build date', async () => {
    tryExecMock.mockResolvedValue(inspectOutput({ LastTagTime: hoursAgo(5) }));

    const result = await check.run();

    expect(result?.status).toBe('pass');
    expect(result?.message).toContain('pulled 5h ago');
    expect(result?.message).not.toMatch(/\d{4,} days ago/);
  });

  it('leaves the age out when only the epoch is available', async () => {
    tryExecMock.mockResolvedValue(inspectOutput());

    const result = await check.run();

    expect(result?.status).toBe('pass');
    expect(result?.message).not.toContain('pulled');
    expect(result?.message).not.toMatch(/\d{4,} days ago/);
    expect(result?.message).toContain('1.49 GB');
  });

  it('offers a pull when the image is missing', async () => {
    tryExecMock.mockResolvedValue(undefined);

    const result = await check.run();

    expect(result?.status).toBe('warn');
    expect(result?.fix?.command).toBe(`docker pull ${ES_SERVERLESS_DEFAULT_IMAGE}`);
  });
});

describe('Leftover serverless containers', () => {
  const check = findCheck('Leftover serverless containers');

  it('treats containers of a running serverless stack as owned, not leftover', async () => {
    tryExecMock.mockResolvedValue('es01');
    getScoutServerPidsMock.mockResolvedValue(['1234']);

    const result = await check.run();

    expect(result?.status).toBe('pass');
    expect(getScoutServerPidsMock).toHaveBeenCalledWith('serverless');
  });

  it('offers to stop containers no running stack owns', async () => {
    tryExecMock.mockResolvedValue('es01');

    const result = await check.run();

    expect(result?.status).toBe('warn');
    expect(result?.fix).toEqual({ command: 'docker kill es01', destructive: true });
  });
});
