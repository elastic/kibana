/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';

import { useFleetStatus } from '../../../hooks';

import { getInstallFleetServerStep } from './install_fleet_server';

const mockPlatformSelector = jest.fn();

// Only the platform constants are real: loading the full hooks module causes a circular import.
jest.mock('../../../hooks', () => ({
  ...jest.requireActual('../../../../../hooks/use_platform'),
  useStartServices: jest.fn().mockReturnValue({
    docLinks: { links: { fleet: { installElasticAgent: 'https://docs' } } },
  }),
  useKibanaVersion: jest.fn().mockReturnValue('9.7.0'),
  useFleetStatus: jest.fn(),
  useFleetServerHostsForPolicy: jest.fn().mockReturnValue({
    esOutput: { hosts: ['https://elasticsearch:9200'] },
  }),
}));

jest.mock('../..', () => ({
  PlatformSelector: (props: unknown) => {
    mockPlatformSelector(props);
    return null;
  },
}));

const renderStep = () => {
  const step = getInstallFleetServerStep({
    isFleetServerReady: false,
    disabled: false,
    serviceToken: 'service-token',
    fleetServerPolicyId: 'fleet-server-policy',
    deploymentMode: 'quickstart',
  });
  render(<I18nProvider>{step.children}</I18nProvider>);
  return mockPlatformSelector.mock.calls[mockPlatformSelector.mock.calls.length - 1][0];
};

describe('getInstallFleetServerStep', () => {
  beforeEach(() => {
    mockPlatformSelector.mockClear();
  });

  it('passes FIPS commands and the Fleet Server FIPS platforms to the platform selector', () => {
    jest
      .mocked(useFleetStatus)
      .mockReturnValue({ isFipsEnabled: false } as ReturnType<typeof useFleetStatus>);

    const props = renderStep();

    expect(props.defaultFipsEnabled).toBe(false);
    expect(props.fipsSupportedPlatforms).toEqual([
      'linux_aarch64',
      'linux_x86_64',
      'windows',
      'windows_arm64',
    ]);
    expect(props.installCommand.windows_arm64).toContain('elastic-agent-9.7.0-windows-arm64.zip');
    expect(props.fipsInstallCommand.windows_arm64).toContain(
      'elastic-agent-fips-9.7.0-windows-arm64.zip'
    );
    expect(props.installCommand.linux_x86_64).toContain(
      'curl -L -O https://artifacts.elastic.co/downloads/beats/elastic-agent/elastic-agent-9.7.0-linux-x86_64.tar.gz'
    );
    expect(props.fipsInstallCommand.linux_x86_64).toContain(
      'curl -L -O https://artifacts.elastic.co/downloads/beats/elastic-agent/elastic-agent-fips-9.7.0-linux-x86_64.tar.gz'
    );
    expect(props.fipsInstallCommand.linux_x86_64).toContain('cd elastic-agent-9.7.0-linux-x86_64');
  });

  it('enables FIPS by default when Kibana runs in FIPS mode', () => {
    jest
      .mocked(useFleetStatus)
      .mockReturnValue({ isFipsEnabled: true } as ReturnType<typeof useFleetStatus>);

    expect(renderStep().defaultFipsEnabled).toBe(true);
  });
});
