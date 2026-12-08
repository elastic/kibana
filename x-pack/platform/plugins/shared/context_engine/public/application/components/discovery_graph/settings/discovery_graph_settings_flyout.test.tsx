/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

const mockCopyToClipboard = jest.fn<boolean, [string]>(() => true);

jest.mock('@elastic/eui', () => {
  const actual = jest.requireActual('@elastic/eui');
  return {
    ...actual,
    copyToClipboard: (text: string) => mockCopyToClipboard(text),
  };
});

import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { DEFAULT_DISCOVERY_GRAPH_SETTINGS } from './defaults';
import { DiscoveryGraphSettingsFlyout } from './discovery_graph_settings_flyout';
import { DiscoveryGraphSettingsProvider, useDiscoveryGraphSettings } from './settings_context';

jest.mock('./sections/colors_section', () => ({
  ColorsSection: (): React.ReactElement => (
    <div data-test-subj="contextDiscoveryGraphSettingsColorsSectionMock" />
  ),
}));

jest.mock('./sections/layout_section', () => ({
  LayoutSection: (): React.ReactElement => (
    <div data-test-subj="contextDiscoveryGraphSettingsLayoutSectionMock" />
  ),
}));

jest.mock('./sections/geometry_section', () => ({
  GeometrySection: (): React.ReactElement => (
    <div data-test-subj="contextDiscoveryGraphSettingsGeometrySectionMock" />
  ),
}));

jest.mock('./sections/labels_section', () => ({
  LabelsSection: (): React.ReactElement => (
    <div data-test-subj="contextDiscoveryGraphSettingsLabelsSectionMock" />
  ),
}));

jest.mock('./sections/debug_section', () => ({
  DebugSection: (): React.ReactElement => (
    <div data-test-subj="contextDiscoveryGraphSettingsDebugSectionMock" />
  ),
}));

const LayoutTweaker = (): React.ReactElement => {
  const { setSettings } = useDiscoveryGraphSettings();
  return (
    <button
      type="button"
      data-test-subj="contextDiscoveryGraphSettingsFlyoutTweakPackPadding"
      onClick={() =>
        setSettings((previous) => ({
          ...previous,
          layout: { ...previous.layout, packPadding: 42 },
        }))
      }
    >
      Tweak
    </button>
  );
};

const SettingsJsonProbe = (): React.ReactElement => {
  const { settings } = useDiscoveryGraphSettings();
  return (
    <div data-test-subj="contextDiscoveryGraphSettingsFlyoutSettingsJson">
      {JSON.stringify(settings.layout.packPadding)}
    </div>
  );
};

const renderFlyout = () =>
  render(
    <EuiProvider>
      <I18nProvider>
        <DiscoveryGraphSettingsProvider>
          <LayoutTweaker />
          <SettingsJsonProbe />
          <DiscoveryGraphSettingsFlyout onClose={() => {}} />
        </DiscoveryGraphSettingsProvider>
      </I18nProvider>
    </EuiProvider>
  );

describe('DiscoveryGraphSettingsFlyout', () => {
  beforeEach(() => {
    mockCopyToClipboard.mockClear();
    mockCopyToClipboard.mockReturnValue(true);
  });

  it('renders accordion sections and the colors section placeholder', () => {
    renderFlyout();

    expect(screen.getByTestId('contextDiscoveryGraphSettingsFlyout')).toBeInTheDocument();
    expect(
      screen.getByTestId('contextDiscoveryGraphSettingsColorsSectionMock')
    ).toBeInTheDocument();
  });

  it('starts with the debug overlays accordion closed', () => {
    renderFlyout();

    const debugAccordion = screen.getByTestId('contextDiscoveryGraphSettingsDebugAccordion');
    const toggle = debugAccordion.querySelector('button[aria-expanded]');
    expect(toggle).not.toBeNull();
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
  });

  it('reset restores default settings', () => {
    renderFlyout();

    fireEvent.click(screen.getByTestId('contextDiscoveryGraphSettingsFlyoutTweakPackPadding'));
    expect(screen.getByTestId('contextDiscoveryGraphSettingsFlyoutSettingsJson')).toHaveTextContent(
      '42'
    );

    fireEvent.click(screen.getByTestId('contextDiscoveryGraphSettingsReset'));

    expect(screen.getByTestId('contextDiscoveryGraphSettingsFlyoutSettingsJson')).toHaveTextContent(
      String(DEFAULT_DISCOVERY_GRAPH_SETTINGS.layout.packPadding)
    );
  });

  it('copy settings button copies JSON and shows confirmation', async () => {
    renderFlyout();

    fireEvent.click(screen.getByTestId('contextDiscoveryGraphSettingsCopyJson'));

    await waitFor(() => {
      expect(mockCopyToClipboard).toHaveBeenCalledWith(
        JSON.stringify(DEFAULT_DISCOVERY_GRAPH_SETTINGS, null, 2)
      );
    });
    expect(screen.getByTestId('contextDiscoveryGraphSettingsCopyJson')).toHaveTextContent(
      'Copied!'
    );
  });
});
