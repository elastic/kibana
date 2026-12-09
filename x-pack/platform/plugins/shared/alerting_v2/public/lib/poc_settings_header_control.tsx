/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import { EuiHeaderSectionItemButton, EuiIcon, EuiPopover, EuiSpacer, EuiSwitch } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { CoreStart } from '@kbn/core/public';
import type { PocSettingKey } from './poc_settings';
import { isPocSettingEnabled, setPocSettingEnabled } from './poc_settings';

const SETTINGS: Array<{ key: PocSettingKey; label: string }> = [
  {
    key: 'overlay',
    label: i18n.translate('xpack.alertingV2.pocSettings.overlay', {
      defaultMessage: 'Alert episodes overlay on dashboard charts',
    }),
  },
  {
    key: 'annotationClick',
    label: i18n.translate('xpack.alertingV2.pocSettings.annotationClick', {
      defaultMessage: 'Open episode on annotation click',
    }),
  },
];

/** Header popover with the POC switches. A change reloads the page so every chart picks it up. */
export const PocSettingsHeaderControl = () => {
  const [isOpen, setIsOpen] = useState(false);
  const [values, setValues] = useState(() =>
    Object.fromEntries(SETTINGS.map(({ key }) => [key, isPocSettingEnabled(key)]))
  );

  const toggle = (key: PocSettingKey, enabled: boolean) => {
    setPocSettingEnabled(key, enabled);
    setValues({ ...values, [key]: enabled });
    window.location.reload();
  };

  return (
    <EuiPopover
      isOpen={isOpen}
      closePopover={() => setIsOpen(false)}
      anchorPosition="downRight"
      button={
        <EuiHeaderSectionItemButton
          aria-label={i18n.translate('xpack.alertingV2.pocSettings.buttonLabel', {
            defaultMessage: 'Alert episode POC settings',
          })}
          data-test-subj="alertingV2PocSettingsButton"
          onClick={() => setIsOpen(!isOpen)}
        >
          <EuiIcon type="beaker" />
        </EuiHeaderSectionItemButton>
      }
    >
      {SETTINGS.map(({ key, label }, index) => (
        <div key={key}>
          {index > 0 && <EuiSpacer size="s" />}
          <EuiSwitch
            label={label}
            checked={Boolean(values[key])}
            onChange={({ target }) => toggle(key, target.checked)}
            data-test-subj={`alertingV2PocSetting-${key}`}
          />
        </div>
      ))}
    </EuiPopover>
  );
};

/** Adds the POC switches to the Kibana header, next to the AI buttons. */
export const registerPocSettingsHeaderControl = (coreStart: CoreStart): void => {
  coreStart.chrome.controls.aiButton.register({ content: <PocSettingsHeaderControl /> });
};
