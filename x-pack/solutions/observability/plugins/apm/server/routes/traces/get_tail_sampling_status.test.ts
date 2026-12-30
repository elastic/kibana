/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getApmPackagePolicies } from '../fleet/get_apm_package_policies';
import { getTailSamplingStore } from '../settings/tail_sampling/tail_sampling_store';
import { getTailSamplingStatus } from './get_tail_sampling_status';

jest.mock('../fleet/get_apm_package_policies', () => ({ getApmPackagePolicies: jest.fn() }));
jest.mock('../settings/tail_sampling/tail_sampling_store', () => ({
  getTailSamplingStore: jest.fn(),
}));

const getPolicies = getApmPackagePolicies as jest.Mock;
const getStore = getTailSamplingStore as jest.Mock;

const policy = (...inputs: Array<{ enabled: boolean; tailSampling?: unknown }>) => ({
  inputs: inputs.map(({ enabled, tailSampling }) => ({
    enabled,
    vars: tailSampling === undefined ? {} : { tail_sampling_enabled: { value: tailSampling } },
  })),
});

function getResources({ fleet = true, managedFlag = false } = {}) {
  return {
    core: { start: async () => ({}) },
    plugins: { fleet: fleet ? { start: async () => ({}) } : undefined },
    context: {
      core: Promise.resolve({ featureFlags: { getBooleanValue: () => managedFlag } }),
    },
  } as unknown as Parameters<typeof getTailSamplingStatus>[0];
}

describe('getTailSamplingStatus', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    getPolicies.mockResolvedValue({ items: [] });
    getStore.mockResolvedValue({ get: async () => undefined });
  });

  it('is off without Fleet and without the managed tail sampling', async () => {
    expect(await getTailSamplingStatus(getResources({ fleet: false }))).toEqual({
      tailSamplingEnabled: false,
    });
    expect(getPolicies).not.toHaveBeenCalled();
  });

  it('is off when no APM policy exists', async () => {
    expect(await getTailSamplingStatus(getResources())).toEqual({ tailSamplingEnabled: false });
  });

  it('is on when an APM policy has tail-based sampling on', async () => {
    getPolicies.mockResolvedValue({ items: [policy({ enabled: true, tailSampling: true })] });
    expect(await getTailSamplingStatus(getResources())).toEqual({ tailSamplingEnabled: true });
  });

  it.each([false, undefined, 'true'])('is off when the variable is %p', async (tailSampling) => {
    getPolicies.mockResolvedValue({ items: [policy({ enabled: true, tailSampling })] });
    expect(await getTailSamplingStatus(getResources())).toEqual({ tailSamplingEnabled: false });
  });

  it('is off when the input with it on is disabled', async () => {
    getPolicies.mockResolvedValue({ items: [policy({ enabled: false, tailSampling: true })] });
    expect(await getTailSamplingStatus(getResources())).toEqual({ tailSamplingEnabled: false });
  });

  it('is on when one of several policies has it on', async () => {
    getPolicies.mockResolvedValue({
      items: [
        policy({ enabled: true, tailSampling: false }),
        policy({ enabled: true }, { enabled: true, tailSampling: true }),
      ],
    });
    expect(await getTailSamplingStatus(getResources())).toEqual({ tailSamplingEnabled: true });
  });

  it('does not read the managed tail sampling while its flag is off', async () => {
    await getTailSamplingStatus(getResources({ managedFlag: false }));
    expect(getStore).not.toHaveBeenCalled();
  });

  it.each([
    [true, true],
    [false, false],
    [undefined, false],
  ])('follows the managed tail sampling when stored enabled=%p', async (enabled, expected) => {
    getStore.mockResolvedValue({
      get: async () => (enabled === undefined ? undefined : { enabled }),
    });
    expect(await getTailSamplingStatus(getResources({ managedFlag: true }))).toEqual({
      tailSamplingEnabled: expected,
    });
  });
});
