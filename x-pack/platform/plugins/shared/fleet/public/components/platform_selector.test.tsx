/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, fireEvent, waitFor } from '@testing-library/react';

import { createFleetTestRendererMock } from '../mock';
import type { CommandsByPlatform } from '../applications/fleet/components/fleet_server_instructions/utils';
import type { PLATFORM_TYPE } from '../hooks';

import { PlatformSelector } from './platform_selector';

const PLATFORMS: PLATFORM_TYPE[] = [
  'linux_aarch64',
  'linux_x86_64',
  'mac_aarch64',
  'mac_x86_64',
  'windows',
  'windows_arm64',
  'windows_msi',
  'deb_aarch64',
  'deb_x86_64',
  'rpm_aarch64',
  'rpm_x86_64',
  'kubernetes',
];

const buildCommands = (prefix: string): CommandsByPlatform =>
  PLATFORMS.reduce(
    (acc, platform) => ({ ...acc, [platform]: `${prefix} ${platform}` }),
    {} as CommandsByPlatform
  );

const installCommand = buildCommands('regular');
const fipsInstallCommand = buildCommands('fips');

const render = (props: Partial<React.ComponentProps<typeof PlatformSelector>> = {}) =>
  createFleetTestRendererMock().render(
    <PlatformSelector
      installCommand={installCommand}
      hasK8sIntegration={false}
      hasK8sIntegrationMultiPage={false}
      {...props}
    />
  );

describe('PlatformSelector', () => {
  it('does not render the FIPS switch when no FIPS commands are provided', () => {
    const results = render();

    expect(results.queryByTestId('platformSelectorFipsSwitch')).not.toBeInTheDocument();
    expect(results.getByTestId('enrollmentInstructionsCodeBlock')).toHaveTextContent(
      'regular linux_aarch64'
    );
  });

  it('switches to FIPS commands when the FIPS switch is turned on', () => {
    const results = render({ fipsInstallCommand });

    expect(results.getByTestId('enrollmentInstructionsCodeBlock')).toHaveTextContent(
      'regular linux_aarch64'
    );

    act(() => {
      fireEvent.click(results.getByTestId('platformSelectorFipsSwitch'));
    });

    expect(results.getByTestId('enrollmentInstructionsCodeBlock')).toHaveTextContent(
      'fips linux_aarch64'
    );
  });

  it('enables FIPS by default when defaultFipsEnabled is true and disables unsupported platforms', () => {
    const results = render({ fipsInstallCommand, defaultFipsEnabled: true });

    expect(results.getByTestId('platformSelectorFipsSwitch')).toHaveAttribute(
      'aria-checked',
      'true'
    );
    expect(results.getByTestId('enrollmentInstructionsCodeBlock')).toHaveTextContent(
      'fips linux_aarch64'
    );
    expect(results.getByTestId('platformTypeMac')).toBeDisabled();
    expect(results.getByTestId('platformTypeLinuxDeb')).not.toBeDisabled();
  });

  it('shows a warning instead of a command when FIPS is turned on for an unsupported platform', () => {
    const results = render({ fipsInstallCommand });

    act(() => {
      fireEvent.click(results.getByTestId('platformTypeMac'));
    });
    act(() => {
      fireEvent.click(results.getByTestId('platformSelectorFipsSwitch'));
    });

    expect(results.getByTestId('platformSelectorFipsUnavailableCallout')).toBeInTheDocument();
    expect(results.queryByTestId('enrollmentInstructionsCodeBlock')).not.toBeInTheDocument();
  });

  it('marks extended platforms without a FIPS package as disabled', async () => {
    const results = render({ fipsInstallCommand, defaultFipsEnabled: true });

    act(() => {
      fireEvent.click(results.getByTestId('platformSelectorExtended'));
    });

    await waitFor(() => {
      expect(results.getByRole('option', { name: /Windows x86_64/ })).toHaveAttribute(
        'aria-disabled',
        'true'
      );
    });
    expect(results.getByRole('option', { name: /Linux x86_64/ })).not.toHaveAttribute(
      'aria-disabled',
      'true'
    );
    expect(results.getAllByText('No FIPS build').length).toBeGreaterThan(0);
  });
});
