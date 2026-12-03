/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { i18n } from '@kbn/i18n';
import type { WizardStep } from './types';
import { UPLOAD_FILE_HOME_CARD } from './upload_file_content';
import { WizardPage } from './wizard_page';
import { WizardStepPlaceholder } from './wizard_step_placeholder';

export const UploadFileWizard = () => {
  const steps: WizardStep[] = [
    {
      title: i18n.translate('xpack.elasticsearchHome.uploadFileWizard.comingSoonTitle', {
        defaultMessage: 'Coming soon',
      }),
      children: (
        <WizardStepPlaceholder
          message={i18n.translate('xpack.elasticsearchHome.uploadFileWizard.comingSoonMessage', {
            defaultMessage: 'This guide is coming soon.',
          })}
          data-test-subj="elasticsearchHomeUploadFileComingSoon"
        />
      ),
    },
  ];

  return (
    <WizardPage
      card={UPLOAD_FILE_HOME_CARD}
      description={i18n.translate('xpack.elasticsearchHome.uploadFileWizard.pageDescription', {
        defaultMessage:
          'Start searching quickly by uploading a file directly to an index. Elasticsearch infers the fields, so you can search without writing a mapping.',
      })}
      steps={steps}
    />
  );
};
