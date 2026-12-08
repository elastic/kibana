/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import pRetry from 'p-retry';
import { Subject } from 'rxjs';
import { LicenseService } from '../../../../common/license';
import { PolicyWatcher } from './license_watch';
import type { ILicense } from '@kbn/licensing-types';
import { licenseMock } from '@kbn/licensing-plugin/common/licensing.mock';
import type { PackagePolicyClient } from '@kbn/fleet-plugin/server';
import type { ListResult, PackagePolicy } from '@kbn/fleet-plugin/common';
import { createPackagePolicyMock } from '@kbn/fleet-plugin/common/mocks';
import { policyFactory } from '../../../../common/endpoint/models/policy_config';
import { ProtectionModes } from '../../../../common/endpoint/types';
import type { PolicyConfig } from '../../../../common/endpoint/types';
import { createMockEndpointAppContextService } from '../../mocks';
import { EndpointAppContentServicesNotStartedError } from '../../errors';

/* eslint-disable @typescript-eslint/no-explicit-any */

jest.mock('p-retry', () => {
  const actual = jest.requireActual<typeof import('p-retry')>('p-retry');
  return { ...actual, __esModule: true, default: jest.fn(actual.default) };
});

const pRetryMock = jest.mocked(pRetry);

const MockPackagePolicyWithEndpointPolicy = (
  cb?: (p: PolicyConfig) => PolicyConfig
): PackagePolicy => {
  const packagePolicy = createPackagePolicyMock();
  if (!cb) {
    // eslint-disable-next-line no-param-reassign
    cb = (p) => p;
  }
  const policyConfig = cb(policyFactory());
  packagePolicy.inputs[0].config = { policy: { value: policyConfig } };

  return packagePolicy;
};

describe('Policy-Changing license watcher', () => {
  let endpointServiceMock: ReturnType<typeof createMockEndpointAppContextService>;
  let packagePolicySvcMock: jest.Mocked<PackagePolicyClient>;

  const Enterprise = licenseMock.createLicense({
    license: { type: 'enterprise', mode: 'enterprise' },
  });
  const Platinum = licenseMock.createLicense({ license: { type: 'platinum', mode: 'platinum' } });
  const Gold = licenseMock.createLicense({ license: { type: 'gold', mode: 'gold' } });
  const Basic = licenseMock.createLicense({ license: { type: 'basic', mode: 'basic' } });

  beforeEach(() => {
    endpointServiceMock = createMockEndpointAppContextService();
    packagePolicySvcMock = endpointServiceMock.getInternalFleetServices()
      .packagePolicy as jest.Mocked<PackagePolicyClient>;
  });

  it('is activated on license changes', () => {
    // mock a license-changing service to test reactivity
    const licenseEmitter: Subject<ILicense> = new Subject();
    const licenseService = new LicenseService();
    const pw = new PolicyWatcher(endpointServiceMock);

    // swap out watch function, just to ensure it gets called when a license change happens
    const mockWatch = jest.fn();
    pw.watch = mockWatch;

    // licenseService is watching our subject for incoming licenses
    licenseService.start(licenseEmitter);
    pw.start(licenseService); // and the PolicyWatcher under test, uses that to subscribe as well

    // Enqueue a license change!
    licenseEmitter.next(Platinum);

    // policywatcher should have triggered
    expect(mockWatch.mock.calls.length).toBe(1);

    pw.stop();
    licenseService.stop();
    licenseEmitter.complete();
  });

  it('pages through all endpoint policies', async () => {
    const TOTAL = 247;

    // set up the mocked package policy service to return and do what we want
    packagePolicySvcMock.list
      .mockResolvedValueOnce({
        items: Array.from({ length: 100 }, () => MockPackagePolicyWithEndpointPolicy()),
        total: TOTAL,
        page: 1,
        perPage: 100,
      })
      .mockResolvedValueOnce({
        items: Array.from({ length: 100 }, () => MockPackagePolicyWithEndpointPolicy()),
        total: TOTAL,
        page: 2,
        perPage: 100,
      })
      .mockResolvedValueOnce({
        items: Array.from({ length: TOTAL - 200 }, () => MockPackagePolicyWithEndpointPolicy()),
        total: TOTAL,
        page: 3,
        perPage: 100,
      });

    const pw = new PolicyWatcher(endpointServiceMock);
    await pw.watch(Gold); // just manually trigger with a given license

    expect(packagePolicySvcMock.list.mock.calls.length).toBe(3); // should have asked for 3 pages of resuts

    // Assert: on the first call to packagePolicy.list, we asked for page 1
    expect(packagePolicySvcMock.list.mock.calls[0][1].page).toBe(1);
    expect(packagePolicySvcMock.list.mock.calls[1][1].page).toBe(2); // second call, asked for page 2
    expect(packagePolicySvcMock.list.mock.calls[2][1].page).toBe(3); // etc
  });

  it('alters no-longer-licensed features', async () => {
    const CustomMessage = 'Custom string';

    // mock a Policy with a higher-tiered feature enabled
    packagePolicySvcMock.list.mockResolvedValueOnce({
      items: [
        MockPackagePolicyWithEndpointPolicy((pc: PolicyConfig): PolicyConfig => {
          pc.windows.popup.malware.message = CustomMessage;
          return pc;
        }),
      ],
      total: 1,
      page: 1,
      perPage: 100,
    });

    const pw = new PolicyWatcher(endpointServiceMock);

    // emulate a license change below paid tier
    await pw.watch(Basic);

    expect(packagePolicySvcMock.update).toHaveBeenCalled();
    expect(
      packagePolicySvcMock.update.mock.calls[0][3].inputs[0].config?.policy.value.windows.popup
        .malware.message
    ).not.toEqual(CustomMessage);
  });

  describe('when stopped', () => {
    const { default: actualPRetry } = jest.requireActual<typeof import('p-retry')>('p-retry');

    /** Mirrors plugin shutdown: the watcher stops, then `EndpointAppContextService.stop()` drops its start dependencies */
    const shutdown = (pw: PolicyWatcher) => {
      pw.stop();
      Object.defineProperty(endpointServiceMock, 'savedObjects', {
        get: () => {
          throw new EndpointAppContentServicesNotStartedError();
        },
      });
    };

    const policyWithPlatinumFeatures = () =>
      MockPackagePolicyWithEndpointPolicy((pc: PolicyConfig): PolicyConfig => {
        pc.windows.popup.malware.message = 'Custom string';
        return pc;
      });

    beforeEach(() => {
      // Retry without backoff so retries attempted after `stop()` are observable without real delays
      pRetryMock.mockImplementation((fn, options) =>
        actualPRetry(fn, { ...options, minTimeout: 0, maxTimeout: 0 })
      );
    });

    afterEach(() => {
      pRetryMock.mockImplementation((fn, options) => actualPRetry(fn, options));
    });

    it('abandons an in-flight check without using endpoint services', async () => {
      const logger = endpointServiceMock.createLogger('PolicyWatcher');
      const firstPage = Promise.withResolvers<ListResult<PackagePolicy>>();
      packagePolicySvcMock.list.mockReturnValueOnce(firstPage.promise);

      const pw = new PolicyWatcher(endpointServiceMock);
      const watching = pw.watch(Basic);
      shutdown(pw);

      firstPage.resolve({
        items: [policyWithPlatinumFeatures()],
        total: 150,
        page: 1,
        perPage: 100,
      });
      await watching;

      expect(packagePolicySvcMock.list).toHaveBeenCalledTimes(1);
      expect(packagePolicySvcMock.update).not.toHaveBeenCalled();
      expect(logger.warn).not.toHaveBeenCalled();
    });

    it('does not retry fetching policies', async () => {
      const logger = endpointServiceMock.createLogger('PolicyWatcher');
      const pw = new PolicyWatcher(endpointServiceMock);
      packagePolicySvcMock.list.mockImplementationOnce(async () => {
        shutdown(pw);
        throw new Error('connection reset');
      });

      await pw.watch(Basic);

      expect(packagePolicySvcMock.list).toHaveBeenCalledTimes(1);
      expect(logger.warn).not.toHaveBeenCalled();
    });

    it('does not retry updating a policy', async () => {
      const logger = endpointServiceMock.createLogger('PolicyWatcher');
      const pw = new PolicyWatcher(endpointServiceMock);
      packagePolicySvcMock.list.mockResolvedValueOnce({
        items: [policyWithPlatinumFeatures()],
        total: 1,
        page: 1,
        perPage: 100,
      });
      packagePolicySvcMock.update.mockImplementationOnce(async () => {
        shutdown(pw);
        throw new Error('connection reset');
      });

      await pw.watch(Basic);

      expect(packagePolicySvcMock.update).toHaveBeenCalledTimes(1);
      expect(logger.warn).not.toHaveBeenCalled();
    });
  });

  describe('Enterprise -> Platinum license downgrade', () => {
    // Device Control (windows/mac + their popups) is ON by default in `policyFactory()`.
    // Pinning `global_manifest_version` away from its 'latest' default lets the assertions
    // below prove that Protection Updates was actually reset, rather than happening to
    // already match the default.
    const createFullyLicensedPolicy = (): PackagePolicy =>
      MockPackagePolicyWithEndpointPolicy((pc: PolicyConfig): PolicyConfig => {
        pc.global_manifest_version = '1.0.0';
        return pc;
      });

    it('strips device control and protection updates while leaving platinum-tier protections alone', async () => {
      packagePolicySvcMock.list.mockResolvedValueOnce({
        items: [createFullyLicensedPolicy()],
        total: 1,
        page: 1,
        perPage: 100,
      });

      const pw = new PolicyWatcher(endpointServiceMock);
      await pw.watch(Platinum);

      expect(packagePolicySvcMock.update).toHaveBeenCalled();

      const updatedPolicy = packagePolicySvcMock.update.mock.calls[0][3].inputs[0].config?.policy
        .value as PolicyConfig;

      // Enterprise-only features must be stripped for a platinum license
      expect(updatedPolicy.windows.device_control?.enabled).toBe(false);
      expect(updatedPolicy.mac.device_control?.enabled).toBe(false);
      expect(updatedPolicy.windows.popup.device_control?.enabled).toBe(false);
      expect(updatedPolicy.mac.popup.device_control?.enabled).toBe(false);
      expect(updatedPolicy.global_manifest_version).toBe('latest');

      // Platinum-tier protections must NOT be stripped (this is what differentiates the
      // platinum branch of unsetPolicyFeaturesAccordingToLicenseLevel from the
      // policyFactoryWithoutPaidFeatures branch used for gold/basic downgrades)
      const licensedDefaults = policyFactory();
      expect(updatedPolicy.windows.ransomware.mode).toBe(licensedDefaults.windows.ransomware.mode);
      expect(updatedPolicy.windows.memory_protection.mode).toBe(
        licensedDefaults.windows.memory_protection.mode
      );
      expect(updatedPolicy.windows.behavior_protection.mode).toBe(
        licensedDefaults.windows.behavior_protection.mode
      );
      expect(updatedPolicy.windows.ransomware.mode).not.toBe('off');
      expect(updatedPolicy.windows.memory_protection.mode).not.toBe('off');
      expect(updatedPolicy.windows.behavior_protection.mode).not.toBe('off');
    });

    it('does not update an already-compliant policy under an enterprise license', async () => {
      packagePolicySvcMock.list.mockResolvedValueOnce({
        items: [createFullyLicensedPolicy()],
        total: 1,
        page: 1,
        perPage: 100,
      });

      const pw = new PolicyWatcher(endpointServiceMock);
      await pw.watch(Enterprise);

      expect(packagePolicySvcMock.update).not.toHaveBeenCalled();
    });

    it('sets custom_yara_signatures to false while leaving memory protection enabled, then converges', async () => {
      packagePolicySvcMock.list.mockResolvedValueOnce({
        items: [
          MockPackagePolicyWithEndpointPolicy((pc: PolicyConfig): PolicyConfig => {
            pc.windows.memory_protection.mode = ProtectionModes.prevent;
            pc.mac.memory_protection.mode = ProtectionModes.prevent;
            pc.linux.memory_protection.mode = ProtectionModes.prevent;
            pc.windows.memory_protection.custom_yara_signatures = true;
            pc.mac.memory_protection.custom_yara_signatures = true;
            pc.linux.memory_protection.custom_yara_signatures = true;
            return pc;
          }),
        ],
        total: 1,
        page: 1,
        perPage: 100,
      });

      const pw = new PolicyWatcher(endpointServiceMock);
      await pw.watch(Platinum);

      expect(packagePolicySvcMock.update).toHaveBeenCalledTimes(1);

      const persistedPolicy = packagePolicySvcMock.update.mock.calls[0][3].inputs[0].config?.policy
        .value as PolicyConfig;

      expect(persistedPolicy.windows.memory_protection.mode).not.toBe('off');
      expect(persistedPolicy.mac.memory_protection.mode).not.toBe('off');
      expect(persistedPolicy.linux.memory_protection.mode).not.toBe('off');
      expect(persistedPolicy.windows.memory_protection.custom_yara_signatures).toBe(false);
      expect(persistedPolicy.mac.memory_protection.custom_yara_signatures).toBe(false);
      expect(persistedPolicy.linux.memory_protection.custom_yara_signatures).toBe(false);

      packagePolicySvcMock.list.mockResolvedValueOnce({
        items: [MockPackagePolicyWithEndpointPolicy(() => persistedPolicy)],
        total: 1,
        page: 1,
        perPage: 100,
      });

      await pw.watch(Platinum);

      expect(packagePolicySvcMock.update).toHaveBeenCalledTimes(1);
    });

    it('resets registry_credential_hardening to false on downgrade while leaving credential_hardening alone', async () => {
      packagePolicySvcMock.list.mockResolvedValueOnce({
        items: [
          MockPackagePolicyWithEndpointPolicy((pc: PolicyConfig): PolicyConfig => {
            pc.windows.attack_surface_reduction.registry_credential_hardening = {
              enabled: true,
            };
            return pc;
          }),
        ],
        total: 1,
        page: 1,
        perPage: 100,
      });

      const pw = new PolicyWatcher(endpointServiceMock);
      await pw.watch(Platinum);

      expect(packagePolicySvcMock.update).toHaveBeenCalledTimes(1);

      const persistedPolicy = packagePolicySvcMock.update.mock.calls[0][3].inputs[0].config?.policy
        .value as PolicyConfig;

      expect(
        persistedPolicy.windows.attack_surface_reduction.registry_credential_hardening?.enabled
      ).toBe(false);
      // credential_hardening is Platinum-tier, not Enterprise-tier, so it must be unaffected.
      expect(persistedPolicy.windows.attack_surface_reduction.credential_hardening.enabled).toBe(
        policyFactory().windows.attack_surface_reduction.credential_hardening.enabled
      );
    });

    it('leaves registry_credential_hardening absent on downgrade when it was never set', async () => {
      packagePolicySvcMock.list.mockResolvedValueOnce({
        items: [
          MockPackagePolicyWithEndpointPolicy((pc: PolicyConfig): PolicyConfig => {
            delete pc.windows.attack_surface_reduction.registry_credential_hardening;
            return pc;
          }),
        ],
        total: 1,
        page: 1,
        perPage: 100,
      });

      const pw = new PolicyWatcher(endpointServiceMock);
      await pw.watch(Platinum);

      // Device control is still Enterprise-only and enabled by `policyFactory()`, so the
      // downgrade triggers an update - but not because of this field.
      expect(packagePolicySvcMock.update).toHaveBeenCalledTimes(1);

      const persistedPolicy = packagePolicySvcMock.update.mock.calls[0][3].inputs[0].config?.policy
        .value as PolicyConfig;

      expect(persistedPolicy.windows.attack_surface_reduction).not.toHaveProperty(
        'registry_credential_hardening'
      );
    });
  });

  describe('Linux ransomware license downgrade', () => {
    it('turns linux.ransomware and its popup off when downgrading from platinum to gold', async () => {
      packagePolicySvcMock.list.mockResolvedValueOnce({
        items: [
          MockPackagePolicyWithEndpointPolicy((pc: PolicyConfig): PolicyConfig => {
            pc.linux.ransomware = { mode: ProtectionModes.prevent, supported: true };
            pc.linux.popup.ransomware = { message: 'custom', enabled: true };
            return pc;
          }),
        ],
        total: 1,
        page: 1,
        perPage: 100,
      });

      const pw = new PolicyWatcher(endpointServiceMock);
      await pw.watch(Gold);

      expect(packagePolicySvcMock.update).toHaveBeenCalled();

      const updatedPolicy = packagePolicySvcMock.update.mock.calls[0][3].inputs[0].config?.policy
        .value as PolicyConfig;

      expect(updatedPolicy.linux.ransomware).toEqual({ mode: 'off', supported: false });
      expect(updatedPolicy.linux.popup.ransomware).toEqual({ message: '', enabled: false });
    });

    it('does not materialize linux ransomware branches for a policy that never had them', async () => {
      packagePolicySvcMock.list.mockResolvedValueOnce({
        items: [
          MockPackagePolicyWithEndpointPolicy((pc: PolicyConfig): PolicyConfig => {
            delete pc.linux.ransomware;
            delete pc.linux.popup.ransomware;
            return pc;
          }),
        ],
        total: 1,
        page: 1,
        perPage: 100,
      });

      const pw = new PolicyWatcher(endpointServiceMock);
      // Device Control (on by default in `policyFactory()`) is what actually makes this policy
      // non-compliant with Gold and triggers the update; that keeps this case representative of
      // a real legacy policy rather than depending on linux.ransomware to force the update.
      await pw.watch(Gold);

      expect(packagePolicySvcMock.update).toHaveBeenCalled();

      const updatedPolicy = packagePolicySvcMock.update.mock.calls[0][3].inputs[0].config?.policy
        .value as PolicyConfig;

      expect(updatedPolicy.linux).not.toHaveProperty('ransomware');
      expect(updatedPolicy.linux.popup).not.toHaveProperty('ransomware');
    });
  });

  describe('retry logic', () => {
    beforeEach(() => {
      pRetryMock.mockClear();
    });

    it('retries package policy list operations on failure', async () => {
      pRetryMock.mockImplementationOnce((fn: any, options: any) => {
        const mockError = {
          message: 'Network error',
          attemptNumber: 1,
          retriesLeft: 2,
        };
        options.onFailedAttempt(mockError);

        const mockError2 = {
          message: 'Network error',
          attemptNumber: 2,
          retriesLeft: 1,
        };
        options.onFailedAttempt(mockError2);

        // finally succeed
        return Promise.resolve(fn());
      });

      packagePolicySvcMock.list.mockResolvedValueOnce({
        items: [MockPackagePolicyWithEndpointPolicy()],
        total: 1,
        page: 1,
        perPage: 100,
      });

      const pw = new PolicyWatcher(endpointServiceMock);
      await pw.watch(Gold);

      expect(pRetry).toHaveBeenCalledWith(
        expect.any(Function),
        expect.objectContaining({
          retries: 3,
          minTimeout: 1000,
          maxTimeout: 5000,
          onFailedAttempt: expect.any(Function),
        })
      );
    });

    it('retries package policy update operations on failure', async () => {
      const CustomMessage = 'Custom string';

      pRetryMock.mockImplementation((fn: any, options: any) => {
        if (fn.name === 'bound list') {
          return Promise.resolve(fn());
        }

        // simulate retry
        const mockError = {
          message: 'Update failed',
          attemptNumber: 1,
          retriesLeft: 2,
        };
        options.onFailedAttempt(mockError);

        return Promise.resolve(fn());
      });

      packagePolicySvcMock.list.mockResolvedValueOnce({
        items: [
          MockPackagePolicyWithEndpointPolicy((pc: PolicyConfig): PolicyConfig => {
            pc.windows.popup.malware.message = CustomMessage;
            return pc;
          }),
        ],
        total: 1,
        page: 1,
        perPage: 100,
      });

      const pw = new PolicyWatcher(endpointServiceMock);
      await pw.watch(Basic);

      expect(packagePolicySvcMock.update).toHaveBeenCalled();
      expect(pRetry).toHaveBeenCalledWith(
        expect.any(Function),
        expect.objectContaining({
          retries: 3,
          minTimeout: 1000,
          maxTimeout: 5000,
          onFailedAttempt: expect.any(Function),
        })
      );
    });

    it('logs retry attempts for package policy list failures', async () => {
      const loggerSpy = jest.spyOn(endpointServiceMock.createLogger(), 'debug');

      pRetryMock.mockImplementationOnce((fn: any, options: any) => {
        // simulate a failed attempt
        const mockError = {
          message: 'Network timeout',
          attemptNumber: 1,
          retriesLeft: 2,
        };
        options.onFailedAttempt(mockError);

        // then succeed
        return Promise.resolve(fn());
      });

      packagePolicySvcMock.list.mockResolvedValueOnce({
        items: [],
        total: 0,
        page: 1,
        perPage: 100,
      });

      const pw = new PolicyWatcher(endpointServiceMock);
      await pw.watch(Gold);

      expect(loggerSpy).toHaveBeenCalledWith(
        'attempt 1 to fetch endpoint policies failed. Trying again. [ERROR: Network timeout]'
      );
    });

    it('logs retry attempts for package policy update failures', async () => {
      const loggerSpy = jest.spyOn(endpointServiceMock.createLogger(), 'debug');

      pRetryMock.mockImplementation((fn: any, options: any) => {
        if (fn.name === 'bound list') {
          return Promise.resolve(fn());
        }

        // simulate retry
        const mockError = {
          message: 'Update timeout',
          attemptNumber: 1,
          retriesLeft: 2,
        };
        options.onFailedAttempt(mockError);

        return Promise.resolve(fn());
      });

      packagePolicySvcMock.list.mockResolvedValueOnce({
        items: [
          MockPackagePolicyWithEndpointPolicy((pc: PolicyConfig): PolicyConfig => {
            pc.windows.popup.malware.message = 'Custom';
            return pc;
          }),
        ],
        total: 1,
        page: 1,
        perPage: 100,
      });

      const pw = new PolicyWatcher(endpointServiceMock);
      await pw.watch(Basic);

      expect(loggerSpy).toHaveBeenCalledWith(
        expect.stringContaining('attempt 1 to update endpoint policy')
      );
    });
  });
});
