/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiButtonIcon, EuiCopy, EuiFieldText, EuiSpacer, EuiText, EuiToolTip } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { useTelemetryId } from '../../../context';

export const SampleAppIntro = ({ repoUrl }: { repoUrl: string }) => {
  const getTelemetryId = useTelemetryId();
  const repoUrlAriaLabel = i18n.translate(
    'xpack.elasticsearchHome.sampleAppWizard.repoUrlAriaLabel',
    { defaultMessage: 'Sample app repository URL' }
  );
  const copyRepoAriaLabel = i18n.translate(
    'xpack.elasticsearchHome.sampleAppWizard.copyRepoUrlAriaLabel',
    { defaultMessage: 'Copy repository URL' }
  );
  const introBullets = [
    i18n.translate('xpack.elasticsearchHome.sampleAppWizard.workingAppDescription', {
      defaultMessage: 'Working app running locally in minutes',
    }),
    i18n.translate('xpack.elasticsearchHome.sampleAppWizard.exampleQueriesDescription', {
      defaultMessage: 'Example queries for various search strategies and use cases',
    }),
    i18n.translate('xpack.elasticsearchHome.sampleAppWizard.swappableDataDescription', {
      defaultMessage: 'Swappable data to customize to your needs',
    }),
  ];

  return (
    <>
      <EuiFieldText
        compressed
        fullWidth
        readOnly
        value={repoUrl}
        aria-label={repoUrlAriaLabel}
        data-test-subj="elasticsearchHomeSampleAppRepoUrl"
        append={
          <EuiCopy textToCopy={repoUrl}>
            {(copy) => (
              <EuiToolTip content={copyRepoAriaLabel} disableScreenReaderOutput>
                <EuiButtonIcon
                  iconType="copy"
                  color="text"
                  onClick={copy}
                  aria-label={copyRepoAriaLabel}
                  data-test-subj="elasticsearchHomeSampleAppRepoUrlCopy"
                  data-telemetry-id={getTelemetryId('sampleApp-copyRepoUrl')}
                />
              </EuiToolTip>
            )}
          </EuiCopy>
        }
      />
      <EuiSpacer size="m" />
      <EuiText size="s">
        <ul>
          {introBullets.map((bullet) => (
            <li key={bullet}>{bullet}</li>
          ))}
        </ul>
      </EuiText>
    </>
  );
};
