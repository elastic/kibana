/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import { HOME_PATHS } from '../../common/constants';
import type { WizardHomeCard } from './types';

export const GUIDED_API_HOME_CARD: WizardHomeCard = {
  key: 'guidedApi',
  path: HOME_PATHS.guidedApi,
  title: i18n.translate('xpack.elasticsearchHome.wizards.guidedApi.title', {
    defaultMessage: 'Guided API setup',
  }),
  getDescription: () =>
    i18n.translate('xpack.elasticsearchHome.integratedHome.wizardCards.guidedApi', {
      defaultMessage: 'Step-by-step guides for using the API to set up your application.',
    }),
};
