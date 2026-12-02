/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ConfigKey, MonitorTypeEnum } from '../../../common/runtime_types';
import type { KerberosConfig, MonitorFields, NtlmConfig } from '../../../common/runtime_types';
import { KerberosAuthType } from '../../../common/runtime_types';
import { DEFAULT_FIELDS } from '../../../common/constants/monitor_defaults';
import { triggerTestNow } from './test_now_monitor';

jest.mock('../monitor_cruds/edit_monitor', () => ({
  validatePermissions: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('../monitor_cruds/add_monitor/utils', () => ({
  getPrivateLocationsForMonitor: jest.fn().mockResolvedValue([]),
}));

const managedLocation = { id: 'eu-west-1', label: 'EU West', isServiceManaged: true };
const privateLocation = { id: 'private-1', label: 'Private', isServiceManaged: false };

const kerberos: KerberosConfig = {
  enabled: true,
  auth_type: KerberosAuthType.PASSWORD,
  realm: 'CORP.LOCAL',
  username: 'svc',
  password: 'kerberos-secret',
  keytab: '',
  config_path: '',
  krb5_conf: '[libdefaults]\n  default_realm = CORP.LOCAL\n',
  service_name: '',
  enable_krb5_fast: false,
};

const ntlm: NtlmConfig = {
  enabled: true,
  username: 'ntlm-user',
  password: 'ntlm-secret',
  domain: 'EXAMPLE',
  workstation: '',
};

const buildMonitor = (overrides: Partial<MonitorFields>) =>
  ({
    ...DEFAULT_FIELDS[MonitorTypeEnum.HTTP],
    [ConfigKey.NAME]: 'saved-monitor',
    [ConfigKey.URLS]: 'https://example.com',
    ...overrides,
  }) as MonitorFields;

const run = async (monitor: MonitorFields) => {
  const testNowConfigs = jest.fn().mockResolvedValue([undefined, undefined]);
  const badRequest = jest.fn((opts: unknown) => opts);
  const routeContext = {
    spaceId: 'default',
    response: { badRequest, forbidden: jest.fn((opts: unknown) => opts) },
    savedObjectsClient: {},
    syntheticsMonitorClient: { testNowConfigs },
    monitorConfigRepository: {
      getDecrypted: jest.fn().mockResolvedValue({
        normalizedMonitor: { attributes: monitor },
        decryptedMonitor: { namespaces: ['default'] },
      }),
    },
  };

  const result = await triggerTestNow('monitor-1', routeContext as never);

  return { result, testNowConfigs, badRequest };
};

describe('triggerTestNow', () => {
  // `testNowConfigs` runs the monitor even when it is disabled, so the Kerberos/NTLM checks that
  // `validateMonitor` skips for disabled monitors must still apply to a saved monitor's test run.
  describe.each([true, false])('when the saved monitor is enabled=%s', (enabled) => {
    it.each([
      ['Kerberos', { [ConfigKey.KERBEROS]: kerberos }],
      ['NTLM', { [ConfigKey.NTLM]: ntlm }],
    ])('rejects %s on an Elastic managed location', async (_name, auth) => {
      const { testNowConfigs, badRequest } = await run(
        buildMonitor({
          ...auth,
          [ConfigKey.ENABLED]: enabled,
          [ConfigKey.LOCATIONS]: [managedLocation],
        } as Partial<MonitorFields>)
      );

      expect(badRequest).toHaveBeenCalledWith({
        body: {
          message: 'Monitor authentication configuration is invalid',
          attributes: { details: expect.stringContaining('only supported on private locations') },
        },
      });
      expect(testNowConfigs).not.toHaveBeenCalled();
    });

    it('rejects Kerberos without a realm on a private location', async () => {
      const { testNowConfigs, badRequest } = await run(
        buildMonitor({
          [ConfigKey.ENABLED]: enabled,
          [ConfigKey.LOCATIONS]: [privateLocation],
          [ConfigKey.KERBEROS]: { ...kerberos, realm: '' },
        })
      );

      expect(badRequest).toHaveBeenCalledWith({
        body: {
          message: 'Monitor authentication configuration is invalid',
          attributes: { details: 'Kerberos authentication requires a realm.' },
        },
      });
      expect(testNowConfigs).not.toHaveBeenCalled();
    });

    it('runs Kerberos on a private location', async () => {
      const { testNowConfigs, badRequest } = await run(
        buildMonitor({
          [ConfigKey.ENABLED]: enabled,
          [ConfigKey.LOCATIONS]: [privateLocation],
          [ConfigKey.KERBEROS]: kerberos,
        })
      );

      expect(badRequest).not.toHaveBeenCalled();
      expect(testNowConfigs).toHaveBeenCalledTimes(1);
    });
  });

  it('does not echo the saved monitor or its secrets in the error', async () => {
    const { badRequest } = await run(
      buildMonitor({
        [ConfigKey.LOCATIONS]: [managedLocation],
        [ConfigKey.KERBEROS]: kerberos,
        [ConfigKey.NTLM]: ntlm,
      })
    );

    const body = JSON.stringify(badRequest.mock.calls[0][0]);
    expect(body).not.toContain('kerberos-secret');
    expect(body).not.toContain('ntlm-secret');
    expect(body).not.toContain('saved-monitor');
  });

  it('runs a monitor on a managed location that does not use Kerberos or NTLM', async () => {
    const { testNowConfigs, badRequest } = await run(
      buildMonitor({ [ConfigKey.LOCATIONS]: [managedLocation] })
    );

    expect(badRequest).not.toHaveBeenCalled();
    expect(testNowConfigs).toHaveBeenCalledTimes(1);
  });
});
