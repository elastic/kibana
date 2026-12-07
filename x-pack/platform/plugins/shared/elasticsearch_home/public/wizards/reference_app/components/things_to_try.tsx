/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiPanel, EuiSpacer, EuiText, EuiTitle } from '@elastic/eui';
import { i18n } from '@kbn/i18n';

export const ThingsToTry = ({ items }: { items: readonly string[] }) => (
  <EuiPanel color="transparent" hasBorder={false}  paddingSize="none">
    <EuiTitle size="xxs">
      <h3>
        {i18n.translate('xpack.elasticsearchHome.referenceAppWizard.thingsToTryTitle', {
          defaultMessage: 'Things to try',
        })}
      </h3>
    </EuiTitle>
    <EuiSpacer size="s" />
    <EuiText size="s">
      <p>
        {i18n.translate('xpack.elasticsearchHome.referenceAppWizard.thingsToTryDescription', {
          defaultMessage: 'Open your browser to the app and try the following:',
        })}
      </p>
      <ul>
        {items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </EuiText>
  </EuiPanel>
);
