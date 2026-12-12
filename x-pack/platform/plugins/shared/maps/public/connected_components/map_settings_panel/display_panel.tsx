/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ChangeEvent } from 'react';
import React from 'react';
import type { EuiSwitchEvent } from '@elastic/eui';
import { EuiFormRow, EuiPanel, EuiSelect, EuiSwitch, EuiTitle } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import type { MapSettings } from '../../../common/descriptor_types';
import { MbValidatedColorPicker } from '../../classes/styles/vector/components/color/mb_validated_color_picker';

const PROJECTION_OPTIONS = [
  {
    value: 'globeInterpolate',
    text: i18n.translate('xpack.maps.mapSettingsPanel.projection.globeLabel', {
      defaultMessage: 'Globe',
    }),
  },
  {
    value: 'mercator',
    text: i18n.translate('xpack.maps.mapSettingsPanel.projection.mercatorLabel', {
      defaultMessage: 'Mercator',
    }),
  },
];

interface Props {
  settings: MapSettings;
  updateMapSetting: (
    settingKey: keyof MapSettings,
    settingValue: string | number | boolean
  ) => void;
}

export function DisplayPanel({ settings, updateMapSetting }: Props) {
  const onBackgroundColorChange = (color: string) => {
    updateMapSetting('background_color', color);
  };

  const onProjectionChange = (event: ChangeEvent<HTMLSelectElement>) => {
    updateMapSetting('projection', event.target.value);
  };

  const onShowScale = (event: EuiSwitchEvent) => {
    updateMapSetting('show_scale_control', event.target.checked);
  };

  return (
    <EuiPanel>
      <EuiTitle size="xs">
        <h5>
          <FormattedMessage
            id="xpack.maps.mapSettingsPanel.displayTitle"
            defaultMessage="Display"
          />
        </h5>
      </EuiTitle>

      <EuiFormRow
        label={i18n.translate('xpack.maps.mapSettingsPanel.backgroundColorLabel', {
          defaultMessage: 'Background color',
        })}
        display="columnCompressed"
      >
        <MbValidatedColorPicker
          color={settings.background_color}
          onChange={onBackgroundColorChange}
        />
      </EuiFormRow>

      <EuiFormRow
        label={i18n.translate('xpack.maps.mapSettingsPanel.projectionLabel', {
          defaultMessage: 'Projection',
        })}
        display="columnCompressed"
      >
        <EuiSelect
          options={PROJECTION_OPTIONS}
          value={settings.projection}
          onChange={onProjectionChange}
        />
      </EuiFormRow>

      <EuiFormRow>
        <EuiSwitch
          label={i18n.translate('xpack.maps.mapSettingsPanel.showScaleLabel', {
            defaultMessage: 'Show scale',
          })}
          checked={settings.show_scale_control}
          onChange={onShowScale}
          compressed
        />
      </EuiFormRow>
    </EuiPanel>
  );
}
