/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getInternalSavedObjectsClient } from '../../lib/helpers/get_internal_saved_objects_client';
import { getTailSamplingStore } from '../settings/tail_sampling/tail_sampling_store';
import { getTailSamplingStatus } from './get_tail_sampling_status';

jest.mock('../../lib/helpers/get_internal_saved_objects_client', () => ({
  getInternalSavedObjectsClient: jest.fn(),
}));
jest.mock('../settings/tail_sampling/tail_sampling_store', () => ({
  getTailSamplingStore: jest.fn(),
}));

const fetchAllItems = jest.fn();
const getStore = getTailSamplingStore as jest.Mock;

const policy = (...inputs: Array<{ enabled: boolean; tailSampling?: unknown }>) => ({
  enabled: true,
  inputs: inputs.map(({ enabled, tailSampling }) => ({
    enabled,
    vars: tailSampling === undefined ? {} : { tail_sampling_enabled: { value: tailSampling } },
  })),
});

/** What Fleet gives back: the policies page by page, read as the caller asks for the next. */
const pagesOf = (pages: Array<Array<ReturnType<typeof policy>>>, read = jest.fn()) =>
  (async function* () {
    for (const page of pages) {
      read();
      yield page;
    }
  })();

function getResources({ fleet = true, managedFlag = false } = {}) {
  return {
    core: { start: async () => ({}) },
    plugins: {
      fleet: fleet
        ? { start: async () => ({ packagePolicyService: { fetchAllItems } }) }
        : undefined,
    },
    context: {
      core: Promise.resolve({ featureFlags: { getBooleanValue: () => managedFlag } }),
    },
  } as unknown as Parameters<typeof getTailSamplingStatus>[0];
}

describe('getTailSamplingStatus', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(getInternalSavedObjectsClient).mockResolvedValue({} as never);
    fetchAllItems.mockResolvedValue(pagesOf([]));
    getStore.mockResolvedValue({ get: async () => undefined });
  });

  it('is off without Fleet and without the managed tail sampling', async () => {
    expect(await getTailSamplingStatus(getResources({ fleet: false }))).toEqual({
      tailSamplingEnabled: false,
    });
    expect(fetchAllItems).not.toHaveBeenCalled();
  });

  it('is off when no APM policy exists', async () => {
    expect(await getTailSamplingStatus(getResources())).toEqual({ tailSamplingEnabled: false });
  });

  it('is on when an APM policy has tail-based sampling on', async () => {
    fetchAllItems.mockResolvedValue(pagesOf([[policy({ enabled: true, tailSampling: true })]]));
    expect(await getTailSamplingStatus(getResources())).toEqual({ tailSamplingEnabled: true });
  });

  it.each([false, undefined, 'true'])('is off when the variable is %p', async (tailSampling) => {
    fetchAllItems.mockResolvedValue(pagesOf([[policy({ enabled: true, tailSampling })]]));
    expect(await getTailSamplingStatus(getResources())).toEqual({ tailSamplingEnabled: false });
  });

  it('is off when the input with it on is disabled', async () => {
    fetchAllItems.mockResolvedValue(pagesOf([[policy({ enabled: false, tailSampling: true })]]));
    expect(await getTailSamplingStatus(getResources())).toEqual({ tailSamplingEnabled: false });
  });

  it('is off when the whole integration is disabled, whatever its inputs say', async () => {
    fetchAllItems.mockResolvedValue(
      pagesOf([[{ ...policy({ enabled: true, tailSampling: true }), enabled: false }]])
    );
    expect(await getTailSamplingStatus(getResources())).toEqual({ tailSamplingEnabled: false });
  });

  it('is on when one of several policies has it on', async () => {
    fetchAllItems.mockResolvedValue(
      pagesOf([
        [
          policy({ enabled: true, tailSampling: false }),
          policy({ enabled: true }, { enabled: true, tailSampling: true }),
        ],
      ])
    );
    expect(await getTailSamplingStatus(getResources())).toEqual({ tailSamplingEnabled: true });
  });

  it('finds a policy past the first page, and reads no further than it', async () => {
    const read = jest.fn();
    fetchAllItems.mockResolvedValue(
      pagesOf(
        [
          [policy({ enabled: true, tailSampling: false })],
          [policy({ enabled: true, tailSampling: true })],
          [policy({ enabled: true, tailSampling: false })],
        ],
        read
      )
    );
    expect(await getTailSamplingStatus(getResources())).toEqual({ tailSamplingEnabled: true });
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('is off when no page has it on', async () => {
    const read = jest.fn();
    fetchAllItems.mockResolvedValue(
      pagesOf([[policy({ enabled: true, tailSampling: false })], [policy({ enabled: true })]], read)
    );
    expect(await getTailSamplingStatus(getResources())).toEqual({ tailSamplingEnabled: false });
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('reads the policies of every space with the internal client', async () => {
    await getTailSamplingStatus(getResources());
    expect(fetchAllItems).toHaveBeenCalledWith(
      {},
      { kuery: 'ingest-package-policies.package.name:apm', spaceIds: ['*'] }
    );
  });

  it('does not read the managed tail sampling while its flag is off', async () => {
    await getTailSamplingStatus(getResources({ managedFlag: false }));
    expect(getStore).not.toHaveBeenCalled();
  });

  it.each([
    ['enabled and synced', { enabled: true, policyState: 'synced' }, true],
    ['enabled and pending', { enabled: true, policyState: 'pending' }, true],
    ['disabled and synced', { enabled: false, policyState: 'synced' }, false],
    // Disabling failed or has not finished, so the collector may still be sampling.
    ['disabled but the disable failed', { enabled: false, policyState: 'failed' }, true],
    ['disabled but the disable is pending', { enabled: false, policyState: 'pending' }, true],
    ['never saved', undefined, false],
  ])('follows the managed tail sampling when it is %s', async (_, stored, expected) => {
    getStore.mockResolvedValue({ get: async () => stored });
    expect(await getTailSamplingStatus(getResources({ managedFlag: true }))).toEqual({
      tailSamplingEnabled: expected,
    });
  });
});
