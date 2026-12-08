/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiPanel, EuiText, EuiTitle, EuiSpacer } from '@elastic/eui';
import { i18n } from '@kbn/i18n';

export const MakeItYours = ({ directory }: { directory: string }) => {
  const bullets = [
    i18n.translate('xpack.elasticsearchHome.referenceAppWizard.swapIndexDescription', {
      defaultMessage: 'Open {directory} and swap in your own index name.',
      values: { directory },
    }),
    i18n.translate('xpack.elasticsearchHome.referenceAppWizard.specDescription', {
      defaultMessage: "Read the demo's SPEC.md for the reasoning behind its application decisions.",
    }),
    i18n.translate('xpack.elasticsearchHome.referenceAppWizard.checkDataDescription', {
      defaultMessage: 'Check the data the demo loaded in Index or Discover.',
    }),
    i18n.translate('xpack.elasticsearchHome.referenceAppWizard.onboardingSkillDescription', {
      defaultMessage: 'Continue building with the Elasticsearch onboarding skill.',
    }),
  ];

  return (
    <EuiPanel
      color="subdued"
      hasShadow={false}
      paddingSize="m"
      data-test-subj="elasticsearchHomeReferenceAppMakeItYours"
    >
      <EuiTitle size="xxs">
        <h4>
          {i18n.translate('xpack.elasticsearchHome.referenceAppWizard.makeItYoursDescription', {
            defaultMessage: 'Point the demo at your own data.',
          })}
        </h4>
      </EuiTitle>
      <EuiSpacer size="s" />
      <EuiText size="s" color="subdued">
        <ul>
          {bullets.map((bullet) => (
            <li key={bullet}>{bullet}</li>
          ))}
        </ul>
      </EuiText>
    </EuiPanel>
  );
};
