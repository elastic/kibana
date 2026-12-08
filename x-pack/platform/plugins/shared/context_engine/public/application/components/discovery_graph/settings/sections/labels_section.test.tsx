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
import { LabelsSection } from './labels_section';

const SettingsProbe = (): React.ReactElement => {
  const { settings } = useDiscoveryGraphSettings();
  const { positions, fontSizeRatios, showKiLabels } = settings.labels;
  return (
    <div data-test-subj="contextDiscoveryGraphSettingsLabelsProbe">
      {positions.group}|{positions.type}|{positions.ki}|{fontSizeRatios.group}|{fontSizeRatios.type}
      |{fontSizeRatios.ki}|{String(showKiLabels)}
    </div>
  );
};

const renderLabelsSection = () =>
  render(
    <EuiProvider>
      <I18nProvider>
        <DiscoveryGraphSettingsProvider>
          <LabelsSection />
          <SettingsProbe />
        </DiscoveryGraphSettingsProvider>
      </I18nProvider>
    </EuiProvider>
  );

describe('LabelsSection', () => {
  it('updates per-level label position when a select changes', () => {
    renderLabelsSection();

    expect(screen.getByTestId('contextDiscoveryGraphSettingsLabelsProbe')).toHaveTextContent(
      'inside|inside|below|0.3|0.3|0.4|true'
    );

    fireEvent.change(screen.getByTestId('contextDiscoveryGraphSettingsLabelsPositionType'), {
      target: { value: 'above' },
    });

    expect(screen.getByTestId('contextDiscoveryGraphSettingsLabelsProbe')).toHaveTextContent(
      'inside|above|below|0.3|0.3|0.4|true'
    );

    fireEvent.change(screen.getByTestId('contextDiscoveryGraphSettingsLabelsPositionKi'), {
      target: { value: 'inside' },
    });

    expect(screen.getByTestId('contextDiscoveryGraphSettingsLabelsProbe')).toHaveTextContent(
      'inside|above|inside|0.3|0.3|0.4|true'
    );
  });

  it('updates per-level font size ratio when a range changes', () => {
    renderLabelsSection();

    const groupFontRanges = screen
      .getAllByTestId('contextDiscoveryGraphSettingsLabelsFontSizeRatioGroup')
      .filter((element) => element.getAttribute('type') === 'range');
    expect(groupFontRanges.length).toBeGreaterThan(0);
    fireEvent.change(groupFontRanges[0], { target: { value: '0.75' } });

    expect(screen.getByTestId('contextDiscoveryGraphSettingsLabelsProbe')).toHaveTextContent(
      'inside|inside|below|0.75|0.3|0.4|true'
    );
  });

  it('updates showKiLabels when the switch is toggled', () => {
    renderLabelsSection();

    fireEvent.click(screen.getByTestId('contextDiscoveryGraphSettingsLabelsShowKiLabels'));

    expect(screen.getByTestId('contextDiscoveryGraphSettingsLabelsProbe')).toHaveTextContent(
      'inside|inside|below|0.3|0.3|0.4|false'
    );
  });
});
