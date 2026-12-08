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
import { DiscoveryGraphSettingsProvider, useDiscoveryGraphSettings } from '../settings_context';
import { DebugSection } from './debug_section';

const SettingsProbe = (): React.ReactElement => {
  const { settings } = useDiscoveryGraphSettings();
  return (
    <div data-test-subj="contextDiscoveryGraphSettingsDebugProbe">
      {String(settings.debug.stats)}
    </div>
  );
};

const renderDebugSection = () =>
  render(
    <EuiProvider>
      <I18nProvider>
        <DiscoveryGraphSettingsProvider>
          <DebugSection />
          <SettingsProbe />
        </DiscoveryGraphSettingsProvider>
      </I18nProvider>
    </EuiProvider>
  );

const InnerCirclesProbe = (): React.ReactElement => {
  const { settings } = useDiscoveryGraphSettings();
  return (
    <div data-test-subj="contextDiscoveryGraphSettingsDebugInnerCirclesProbe">
      {String(settings.debug.innerCircles)}
    </div>
  );
};

const renderDebugSectionWithInnerCirclesProbe = () =>
  render(
    <EuiProvider>
      <I18nProvider>
        <DiscoveryGraphSettingsProvider>
          <DebugSection />
          <InnerCirclesProbe />
        </DiscoveryGraphSettingsProvider>
      </I18nProvider>
    </EuiProvider>
  );

describe('DebugSection', () => {
  it('updates innerCircles when the switch is toggled', () => {
    renderDebugSectionWithInnerCirclesProbe();

    expect(
      screen.getByTestId('contextDiscoveryGraphSettingsDebugInnerCirclesProbe')
    ).toHaveTextContent('false');

    fireEvent.click(screen.getByTestId('contextDiscoveryGraphSettingsDebugInnerCircles'));

    expect(
      screen.getByTestId('contextDiscoveryGraphSettingsDebugInnerCirclesProbe')
    ).toHaveTextContent('true');
  });

  it('updates stats when the switch is toggled', () => {
    renderDebugSection();

    expect(screen.getByTestId('contextDiscoveryGraphSettingsDebugProbe')).toHaveTextContent(
      'false'
    );

    fireEvent.click(screen.getByTestId('contextDiscoveryGraphSettingsDebugStats'));

    expect(screen.getByTestId('contextDiscoveryGraphSettingsDebugProbe')).toHaveTextContent('true');
  });
});
