/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { DEFAULT_DISCOVERY_GRAPH_SETTINGS } from '../defaults';
import { DiscoveryGraphSettingsProvider, useDiscoveryGraphSettings } from '../settings_context';
import { LayoutSection } from './layout_section';

const getRangeNumberInput = (testSubj: string): HTMLElement => {
  const numberInput = screen
    .getAllByTestId(testSubj)
    .find((input) => input.getAttribute('type') === 'number');
  if (!numberInput) {
    throw new Error(`Missing number input for ${testSubj}`);
  }
  return numberInput;
};

const SettingsProbe = (): React.ReactElement => {
  const { settings } = useDiscoveryGraphSettings();
  return (
    <div data-test-subj="contextDiscoveryGraphSettingsLayoutProbe">
      {settings.layout.packPadding}|{settings.layout.kiSizeVariation}|
      {settings.layout.kiPositionJitter}|{settings.geometry.kiMaxRadiusRatio}
    </div>
  );
};

const renderLayoutSection = () =>
  render(
    <EuiProvider>
      <I18nProvider>
        <DiscoveryGraphSettingsProvider>
          <LayoutSection />
          <SettingsProbe />
        </DiscoveryGraphSettingsProvider>
      </I18nProvider>
    </EuiProvider>
  );

const getKiPackingAccordionToggle = (): HTMLElement => {
  const accordion = screen.getByTestId('contextDiscoveryGraphSettingsLayoutKiPackingAccordion');
  const toggle = accordion.querySelector<HTMLButtonElement>('button[aria-expanded]');
  if (!toggle) {
    throw new Error('Missing knowledge document packing accordion toggle');
  }
  return toggle;
};

const openKiPackingAccordion = (): void => {
  expect(getKiPackingAccordionToggle()).toHaveAttribute('aria-expanded', 'false');
  fireEvent.click(getKiPackingAccordionToggle());
  expect(getKiPackingAccordionToggle()).toHaveAttribute('aria-expanded', 'true');
};

describe('LayoutSection', () => {
  it('updates pack padding in settings when the range changes', () => {
    renderLayoutSection();

    expect(screen.getByTestId('contextDiscoveryGraphSettingsLayoutProbe')).toHaveTextContent(
      String(DEFAULT_DISCOVERY_GRAPH_SETTINGS.layout.packPadding)
    );

    fireEvent.change(getRangeNumberInput('contextDiscoveryGraphSettingsLayoutPackPadding'), {
      target: { value: '200' },
    });

    expect(screen.getByTestId('contextDiscoveryGraphSettingsLayoutProbe')).toHaveTextContent('200');
  });

  it('keeps knowledge document packing controls hidden until the nested accordion opens', () => {
    renderLayoutSection();
    openKiPackingAccordion();
  });

  it('updates ki packing fields in layout and max slot size in geometry', () => {
    renderLayoutSection();
    openKiPackingAccordion();

    fireEvent.change(getRangeNumberInput('contextDiscoveryGraphSettingsLayoutKiSizeVariation'), {
      target: { value: '0.25' },
    });
    fireEvent.change(getRangeNumberInput('contextDiscoveryGraphSettingsLayoutKiPositionJitter'), {
      target: { value: '0.5' },
    });
    fireEvent.change(getRangeNumberInput('contextDiscoveryGraphSettingsLayoutKiMaxRadiusRatio'), {
      target: { value: '0.2' },
    });

    const probe = screen.getByTestId('contextDiscoveryGraphSettingsLayoutProbe');
    expect(probe).toHaveTextContent('0.25');
    expect(probe).toHaveTextContent('0.5');
    expect(probe).toHaveTextContent('0.2');
  });
});
