/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiFilePicker, EuiSpacer, EuiText } from '@elastic/eui';
import { i18n } from '@kbn/i18n';

import type { WizardStep } from './types';
import { UPLOAD_FILE_DOCUMENTATION, UPLOAD_FILE_HOME_CARD } from './upload_file_content';
import { WizardPage } from './wizard_page';
import { WizardStepPlaceholder } from './wizard_step_placeholder';

export const UploadFileWizard = () => {
  const steps: WizardStep[] = [
    {
      title: i18n.translate('xpack.elasticsearchHome.uploadFileWizard.addFileTitle', {
        defaultMessage: 'Add your data',
      }),
      status: 'current',
      children: (
        <>
          <EuiText size="s" grow={false}>
            <p>
              {i18n.translate('xpack.elasticsearchHome.uploadFileWizard.addFileDescription', {
                defaultMessage:
                  'Select a file or set of files and generate an index with your preferred settings and embedding models.',
              })}
            </p>
          </EuiText>
          <EuiSpacer size="m" />
          {/* File picker is placeholder and will be replaced with the actual file picker */}
          <EuiFilePicker display="large" fullWidth />
        </>
      ),
    },
    {
      title: i18n.translate('xpack.elasticsearchHome.uploadFileWizard.searchTitle', {
        defaultMessage: 'Search your data',
      }),
      status: 'incomplete',
      children: (
        <>
          <EuiText size="s" grow={false}>
            <p>
              {i18n.translate('xpack.elasticsearchHome.uploadFileWizard.searchDescription', {
                defaultMessage:
                  'Search your data using the strategy that best fits your data and use case.',
              })}
            </p>
          </EuiText>
          <EuiSpacer size="m" />
          <WizardStepPlaceholder
            message={i18n.translate(
              'xpack.elasticsearchHome.uploadFileWizard.searchPlaceholderDescription',
              { defaultMessage: 'Finish uploading a file to see your search options' }
            )}
            data-test-subj="elasticsearchHomeUploadFileSearchPlaceholder"
          />
        </>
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
      documentation={UPLOAD_FILE_DOCUMENTATION}
      steps={steps}
    />
  );
};
