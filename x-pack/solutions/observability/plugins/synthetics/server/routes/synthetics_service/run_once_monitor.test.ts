/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ConfigKey, MonitorTypeEnum } from '../../../common/runtime_types';
import type { KerberosConfig, MonitorFields } from '../../../common/runtime_types';
import { KerberosAuthType } from '../../../common/runtime_types';
import { DEFAULT_FIELDS } from '../../../common/constants/monitor_defaults';
import { runOnceSyntheticsMonitorRoute } from './run_once_monitor';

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
  password: 'secret',
  keytab: '',
  config_path: '',
  krb5_conf: '[libdefaults]\n  default_realm = CORP.LOCAL\n',
  service_name: '',
  enable_krb5_fast: false,
};

const buildMonitor = (overrides: Partial<MonitorFields>) =>
  ({
    ...DEFAULT_FIELDS[MonitorTypeEnum.HTTP],
    [ConfigKey.NAME]: 'kerberos-monitor',
    [ConfigKey.URLS]: 'https://example.com',
    [ConfigKey.KERBEROS]: kerberos,
    ...overrides,
  }) as MonitorFields;

const runRoute = async (monitor: MonitorFields) => {
  const testNowConfigs = jest.fn().mockResolvedValue([undefined, undefined]);
  const badRequest = jest.fn((opts: unknown) => opts);
  const routeContext = {
    request: { body: monitor, params: { monitorId: 'monitor-1' } },
    response: { badRequest, forbidden: jest.fn((opts: unknown) => opts) },
    server: { cloud: { isServerlessEnabled: false }, config: {} },
    spaceId: 'default',
    savedObjectsClient: {},
    syntheticsMonitorClient: { testNowConfigs },
  };

  await runOnceSyntheticsMonitorRoute().handler(routeContext as never);

  return { testNowConfigs, badRequest };
};

describe('runOnceSyntheticsMonitorRoute', () => {
  // `testNowConfigs` runs the monitor even when the form has it disabled, so the Kerberos/NTLM
  // checks that `validateMonitor` skips for disabled monitors must still apply to a manual run.
  it.each([true, false])(
    'rejects Kerberos on an Elastic managed location when the monitor is enabled=%s',
    async (enabled) => {
      const { testNowConfigs, badRequest } = await runRoute(
        buildMonitor({
          [ConfigKey.ENABLED]: enabled,
          [ConfigKey.LOCATIONS]: [managedLocation],
        })
      );

      expect(badRequest).toHaveBeenCalledWith({
        body: expect.objectContaining({
          message: 'Monitor authentication configuration is invalid',
          attributes: expect.objectContaining({
            details: expect.stringContaining('only supported on private locations'),
          }),
        }),
      });
      expect(testNowConfigs).not.toHaveBeenCalled();
    }
  );

  it('rejects Kerberos without a realm when the monitor is disabled', async () => {
    const { testNowConfigs, badRequest } = await runRoute(
      buildMonitor({
        [ConfigKey.ENABLED]: false,
        [ConfigKey.LOCATIONS]: [privateLocation],
        [ConfigKey.KERBEROS]: { ...kerberos, realm: '' },
      })
    );

    expect(badRequest).toHaveBeenCalledWith({
      body: expect.objectContaining({
        attributes: expect.objectContaining({
          details: 'Kerberos authentication requires a realm.',
        }),
      }),
    });
    expect(testNowConfigs).not.toHaveBeenCalled();
  });

  it('runs a disabled Kerberos monitor on a private location', async () => {
    const { testNowConfigs, badRequest } = await runRoute(
      buildMonitor({ [ConfigKey.ENABLED]: false, [ConfigKey.LOCATIONS]: [privateLocation] })
    );

    expect(badRequest).not.toHaveBeenCalled();
    expect(testNowConfigs).toHaveBeenCalledTimes(1);
  });
});
