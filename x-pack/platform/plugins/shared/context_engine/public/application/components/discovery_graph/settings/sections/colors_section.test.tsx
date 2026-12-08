/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import React from 'react';
import { DEFAULT_DISCOVERY_GRAPH_SETTINGS } from '../defaults';
import { COLOR_PRESETS } from '../palettes';
import { DiscoveryGraphSettingsProvider, useDiscoveryGraphSettings } from '../settings_context';
import type { DiscoveryGraphSettings } from '../types';
import { ColorsSection } from './colors_section';

const SettingsProbe = (): React.ReactElement => {
  const { settings } = useDiscoveryGraphSettings();
  const { colors } = settings;

  return (
    <a
      href="/"
      data-test-subj="discoveryGraphSettingsProbe"
      data-colors-mode={colors.mode}
      data-light-group-facts={colors.light.groupFacts ?? ''}
      data-light-ki={colors.light.ki ?? ''}
      data-dark-group-facts={colors.dark.groupFacts ?? ''}
      data-dark-ki={colors.dark.ki ?? ''}
      data-fill-opacity={String(colors.fillOpacity)}
      data-hover-fill-opacity={String(colors.hoverFillOpacity)}
    >
      probe
    </a>
  );
};

const renderColorsSection = (initialSettings?: DiscoveryGraphSettings) =>
  render(
    <EuiProvider>
      <I18nProvider>
        <DiscoveryGraphSettingsProvider initialSettings={initialSettings}>
          <ColorsSection />
          <SettingsProbe />
        </DiscoveryGraphSettingsProvider>
      </I18nProvider>
    </EuiProvider>
  );

const getProbe = (): HTMLElement => screen.getByTestId('discoveryGraphSettingsProbe');

const setColorThroughPicker = (testSubj: string, hex: string): void => {
  const picker = screen.getByTestId(testSubj);
  const input = within(picker).getByRole('textbox');
  fireEvent.change(input, { target: { value: hex } });
};

const clearColorThroughPicker = (testSubj: string): void => {
  const picker = screen.getByTestId(testSubj);
  const input = within(picker).getByRole('textbox');
  fireEvent.change(input, { target: { value: '' } });
};

const setRangeValue = (testSubj: string, value: string): void => {
  const range = screen.getByTestId(testSubj);
  const input = within(range).getByRole('spinbutton');
  fireEvent.change(input, { target: { value } });
};

describe('ColorsSection', () => {
  it('renders section group headings', () => {
    renderColorsSection();

    expect(screen.getByRole('heading', { name: 'Presets' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Node colors' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Canvas and text' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Opacity' })).toBeInTheDocument();
  });

  it('does not render a color mode select', () => {
    renderColorsSection();

    expect(screen.queryByTestId('contextDiscoveryGraphSettingsColorsMode')).toBeNull();
  });

  it('replaces both palettes when a preset is applied', () => {
    renderColorsSection({
      ...DEFAULT_DISCOVERY_GRAPH_SETTINGS,
      colors: {
        ...DEFAULT_DISCOVERY_GRAPH_SETTINGS.colors,
        light: {
          ...DEFAULT_DISCOVERY_GRAPH_SETTINGS.colors.light,
          groupFacts: '#111111',
        },
        dark: {
          ...DEFAULT_DISCOVERY_GRAPH_SETTINGS.colors.dark,
          groupFacts: '#222222',
        },
      },
    });

    fireEvent.change(screen.getByTestId('contextDiscoveryGraphSettingsColorsPreset'), {
      target: { value: 'categorical' },
    });
    fireEvent.click(screen.getByTestId('contextDiscoveryGraphSettingsColorsApplyPreset'));

    const expected = COLOR_PRESETS.categorical;
    expect(getProbe()).toHaveAttribute('data-light-group-facts', expected.light.groupFacts);
    expect(getProbe()).toHaveAttribute('data-dark-group-facts', expected.dark.groupFacts);
    expect(getProbe()).toHaveAttribute('data-light-ki', expected.light.ki);
    expect(getProbe()).toHaveAttribute('data-dark-ki', expected.dark.ki);
  });

  it('writes palette edits to the light palette when mode is light', () => {
    renderColorsSection({
      ...DEFAULT_DISCOVERY_GRAPH_SETTINGS,
      colors: { ...DEFAULT_DISCOVERY_GRAPH_SETTINGS.colors, mode: 'light' },
    });

    setColorThroughPicker('contextDiscoveryGraphSettingsColorsKi', '#ABCDEF');

    expect(getProbe()).toHaveAttribute('data-light-ki', '#ABCDEF');
    expect(getProbe()).toHaveAttribute(
      'data-dark-ki',
      DEFAULT_DISCOVERY_GRAPH_SETTINGS.colors.dark.ki ?? ''
    );
  });

  it('writes palette edits to the dark palette when mode is dark', () => {
    renderColorsSection({
      ...DEFAULT_DISCOVERY_GRAPH_SETTINGS,
      colors: { ...DEFAULT_DISCOVERY_GRAPH_SETTINGS.colors, mode: 'dark' },
    });

    setColorThroughPicker('contextDiscoveryGraphSettingsColorsKi', '#FEDCBA');

    expect(getProbe()).toHaveAttribute('data-dark-ki', '#FEDCBA');
    expect(getProbe()).toHaveAttribute(
      'data-light-ki',
      DEFAULT_DISCOVERY_GRAPH_SETTINGS.colors.light.ki ?? ''
    );
  });

  it('writes palette edits to the effective palette when mode is auto', () => {
    render(
      <EuiProvider colorMode="dark">
        <I18nProvider>
          <DiscoveryGraphSettingsProvider>
            <ColorsSection />
            <SettingsProbe />
          </DiscoveryGraphSettingsProvider>
        </I18nProvider>
      </EuiProvider>
    );

    setColorThroughPicker('contextDiscoveryGraphSettingsColorsKi', '#123456');

    expect(getProbe()).toHaveAttribute('data-dark-ki', '#123456');
    expect(getProbe()).toHaveAttribute(
      'data-light-ki',
      DEFAULT_DISCOVERY_GRAPH_SETTINGS.colors.light.ki ?? ''
    );
  });

  it('sets a color field to undefined when cleared', () => {
    renderColorsSection({
      ...DEFAULT_DISCOVERY_GRAPH_SETTINGS,
      colors: {
        ...DEFAULT_DISCOVERY_GRAPH_SETTINGS.colors,
        mode: 'light',
        light: {
          ...DEFAULT_DISCOVERY_GRAPH_SETTINGS.colors.light,
          ki: '#aabbcc',
        },
      },
    });

    clearColorThroughPicker('contextDiscoveryGraphSettingsColorsKi');

    expect(getProbe()).toHaveAttribute('data-light-ki', '');
  });

  it('updates fill and hover opacity sliders', () => {
    renderColorsSection();

    setRangeValue('contextDiscoveryGraphSettingsColorsFillOpacity', '0.42');
    setRangeValue('contextDiscoveryGraphSettingsColorsHoverFillOpacity', '0.37');

    expect(getProbe()).toHaveAttribute('data-fill-opacity', '0.42');
    expect(getProbe()).toHaveAttribute('data-hover-fill-opacity', '0.37');
  });
});
