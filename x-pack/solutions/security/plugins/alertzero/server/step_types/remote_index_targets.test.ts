/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core/server';
import { httpServerMock } from '@kbn/core/server/mocks';
import type { StepHandlerContext } from '@kbn/workflows-extensions/server';
import {
  getRemoteIndexTargetsStepDefinition,
  resolveRemoteIndexTargets,
} from './remote_index_targets';

const ENDPOINT_EVENTS = 'logs-endpoint.events.*';
const PROCESS = 'logs-endpoint.events.process-*';
const NETWORK = 'logs-endpoint.events.network-*';

const settingsWith = (value: unknown, readable = true) => ({
  readDefaultIndex: jest.fn().mockResolvedValue({ value, readable }),
});

describe('resolveRemoteIndexTargets', () => {
  let request: KibanaRequest;

  beforeEach(() => {
    request = httpServerMock.createKibanaRequest();
  });

  it('turns the space data view into local and remote patterns', async () => {
    const { readDefaultIndex } = settingsWith([
      'remote_a:logs-aws.cloudtrail*',
      'remote_*:logs-*',
    ]);

    await expect(
      resolveRemoteIndexTargets(readDefaultIndex, request, [ENDPOINT_EVENTS])
    ).resolves.toEqual({
      index: `${ENDPOINT_EVENTS},remote_a:${ENDPOINT_EVENTS},remote_*:${ENDPOINT_EVENTS}`,
      clusters: ['remote_a', 'remote_*'],
      incomplete: false,
    });
  });

  it('adds every requested pattern for each cluster', async () => {
    const { readDefaultIndex } = settingsWith(['remote_a:logs-*']);

    await expect(
      resolveRemoteIndexTargets(readDefaultIndex, request, [PROCESS, NETWORK])
    ).resolves.toEqual({
      index: `${PROCESS},${NETWORK},remote_a:${PROCESS},remote_a:${NETWORK}`,
      clusters: ['remote_a'],
      incomplete: false,
    });
  });

  it('reads the default data view through the request', async () => {
    const { readDefaultIndex } = settingsWith(['logs-*']);

    await resolveRemoteIndexTargets(readDefaultIndex, request, [ENDPOINT_EVENTS]);

    expect(readDefaultIndex).toHaveBeenCalledWith(request);
  });

  it('still searches the remotes the data view names, and says the read was incomplete, when the saved settings were unreadable', async () => {
    // Core answers a 403 or an unavailable Elasticsearch with the built-in defaults.
    const { readDefaultIndex } = settingsWith(['remote_a:logs-*'], false);

    await expect(
      resolveRemoteIndexTargets(readDefaultIndex, request, [ENDPOINT_EVENTS])
    ).resolves.toEqual({
      index: `${ENDPOINT_EVENTS},remote_a:${ENDPOINT_EVENTS}`,
      clusters: ['remote_a'],
      incomplete: true,
    });
  });

  it('searches the local patterns only, and says so, when the value could not be verified', async () => {
    // The helper drops a value it cannot validate against a fresh read, so no stale remote is searched.
    const { readDefaultIndex } = settingsWith(undefined, false);

    await expect(
      resolveRemoteIndexTargets(readDefaultIndex, request, [ENDPOINT_EVENTS])
    ).resolves.toEqual({ index: ENDPOINT_EVENTS, clusters: [], incomplete: true });
  });

  it('is complete for a readable data view that names no cluster', async () => {
    const { readDefaultIndex } = settingsWith(['logs-*'], true);

    await expect(
      resolveRemoteIndexTargets(readDefaultIndex, request, [ENDPOINT_EVENTS])
    ).resolves.toEqual({ index: ENDPOINT_EVENTS, clusters: [], incomplete: false });
  });

  it('is incomplete for default patterns read after the saved settings were unreadable', async () => {
    const { readDefaultIndex } = settingsWith(['logs-*'], false);

    await expect(
      resolveRemoteIndexTargets(readDefaultIndex, request, [ENDPOINT_EVENTS])
    ).resolves.toEqual({ index: ENDPOINT_EVENTS, clusters: [], incomplete: true });
  });

  it('returns the local patterns when the setting is missing or not a list', async () => {
    const { readDefaultIndex } = settingsWith(undefined);

    await expect(
      resolveRemoteIndexTargets(readDefaultIndex, request, [PROCESS, NETWORK])
    ).resolves.toEqual({ index: `${PROCESS},${NETWORK}`, clusters: [], incomplete: true });
  });

  it('returns the local patterns when the read throws', async () => {
    const readDefaultIndex = jest.fn().mockRejectedValue(new Error('saved object unavailable'));

    await expect(
      resolveRemoteIndexTargets(readDefaultIndex, request, [ENDPOINT_EVENTS])
    ).resolves.toEqual({ index: ENDPOINT_EVENTS, clusters: [], incomplete: true });
  });
});

describe('remote index targets step', () => {
  const contextFor = (request: KibanaRequest | undefined, patterns = [ENDPOINT_EVENTS]) =>
    ({
      input: { patterns },
      contextManager: { getFakeRequest: () => request },
      logger: { warn: jest.fn() },
    }) as unknown as StepHandlerContext<unknown, unknown>;

  it('returns the local patterns when the workflow has no request', async () => {
    const step = getRemoteIndexTargetsStepDefinition({
      readDefaultIndex: () => {
        throw new Error('should not read settings');
      },
    });

    const { output } = await step.handler(contextFor(undefined, [PROCESS, NETWORK]));

    expect(output).toEqual({ index: `${PROCESS},${NETWORK}`, clusters: [], incomplete: true });
  });

  it('returns the local patterns when core has not started', async () => {
    const step = getRemoteIndexTargetsStepDefinition({
      readDefaultIndex: () => {
        throw new Error('CoreStart is not available until the AlertZero plugin has started');
      },
    });

    const { output } = await step.handler(contextFor(httpServerMock.createKibanaRequest()));

    expect(output).toEqual({ index: ENDPOINT_EVENTS, clusters: [], incomplete: true });
  });

  it('resolves the requested patterns for the running identity', async () => {
    const { readDefaultIndex } = settingsWith(['remote_a:logs-*']);
    const step = getRemoteIndexTargetsStepDefinition({ readDefaultIndex });

    const { output } = await step.handler(contextFor(httpServerMock.createKibanaRequest()));

    expect(output).toEqual({
      index: `${ENDPOINT_EVENTS},remote_a:${ENDPOINT_EVENTS}`,
      clusters: ['remote_a'],
      incomplete: false,
    });
  });

  it('reports an incomplete resolution for a data view it cannot read in full', async () => {
    const { readDefaultIndex } = settingsWith([
      '*:logs-*',
      ...Array.from({ length: 205 }, (_, i) => `filler-${i}-*`),
      '-remote_private:*',
    ]);
    const step = getRemoteIndexTargetsStepDefinition({ readDefaultIndex });

    const { output } = await step.handler(contextFor(httpServerMock.createKibanaRequest()));

    expect(output).toEqual({ index: ENDPOINT_EVENTS, clusters: [], incomplete: true });
  });

  it('bounds the patterns it accepts', () => {
    const { inputSchema: schema } = getRemoteIndexTargetsStepDefinition({
      readDefaultIndex: jest.fn(),
    });

    expect(schema.safeParse({ patterns: [] }).success).toBe(false);
    expect(schema.safeParse({ patterns: [''] }).success).toBe(false);
    expect(schema.safeParse({ patterns: ['x'.repeat(257)] }).success).toBe(false);
    expect(schema.safeParse({ patterns: Array(21).fill('logs-*') }).success).toBe(false);
    expect(schema.safeParse({ patterns: [ENDPOINT_EVENTS] }).success).toBe(true);
    // A string with an unpaired surrogate cannot be URL-encoded: it is invalid, not an exception.
    expect(() => schema.safeParse({ patterns: ['logs-\uD800'] })).not.toThrow();
    expect(schema.safeParse({ patterns: ['logs-\uD800'] }).success).toBe(false);
    // 20 patterns of 256 characters pass the per-field bounds but cannot fit one search request.
    expect(schema.safeParse({ patterns: Array(20).fill('x'.repeat(256)) }).success).toBe(false);
  });
});
