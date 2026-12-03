/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import { HOME_PATHS } from '../../common/constants';
import type { WizardHomeCard } from './types';

export const SAMPLE_APP_HOME_CARD: WizardHomeCard = {
  key: 'sampleApp',
  path: HOME_PATHS.sampleApp,
  title: i18n.translate('xpack.elasticsearchHome.wizards.sampleApp.title', {
    defaultMessage: 'Clone a sample app',
  }),
  getDescription: (isServerless: boolean): string =>
    isServerless
      ? i18n.translate('xpack.elasticsearchHome.integratedHome.wizardCards.sampleAppProject', {
          defaultMessage: 'Connect your project to a working app to explore search capabilities.',
        })
      : i18n.translate('xpack.elasticsearchHome.integratedHome.wizardCards.sampleAppCluster', {
          defaultMessage: 'Connect your cluster to a working app to explore search capabilities.',
        }),
};
