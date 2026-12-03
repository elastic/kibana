/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import { HOME_PATHS } from '../../common/constants';
import type { WizardHomeCard } from './types';

export const UPLOAD_FILE_HOME_CARD: WizardHomeCard = {
  key: 'uploadFile',
  path: HOME_PATHS.uploadFile,
  title: i18n.translate('xpack.elasticsearchHome.wizards.uploadFile.title', {
    defaultMessage: 'Upload a file',
  }),
  getDescription: () =>
    i18n.translate('xpack.elasticsearchHome.integratedHome.wizardCards.uploadFile', {
      defaultMessage: 'Start searching quickly by uploading a file directly to an index.',
    }),
};
