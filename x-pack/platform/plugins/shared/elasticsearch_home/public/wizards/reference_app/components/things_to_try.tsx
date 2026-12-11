/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiText } from '@elastic/eui';
import { i18n } from '@kbn/i18n';

export const ThingsToTry = ({ items }: { items: readonly string[] }) => (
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
);
