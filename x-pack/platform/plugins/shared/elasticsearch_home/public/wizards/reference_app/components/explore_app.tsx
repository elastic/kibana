/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiPanel, EuiText, EuiTitle, EuiSpacer } from '@elastic/eui';
import { i18n } from '@kbn/i18n';

interface ExploreAppProps {
  directory: string;
  thingsToTry: string[];
}

export const ExploreApp = ({ directory, thingsToTry }: ExploreAppProps) => {
  const bullets = [
    i18n.translate('xpack.elasticsearchHome.referenceAppWizard.swapIndexDescription', {
      defaultMessage: 'Open {directory} and swap in your own index name.',
      values: { directory },
    }),
    i18n.translate('xpack.elasticsearchHome.referenceAppWizard.specDescription', {
      defaultMessage: "Read the demo's SPEC.md for the reasoning behind its application decisions.",
    }),
    i18n.translate('xpack.elasticsearchHome.referenceAppWizard.checkDataDescription', {
      defaultMessage: 'Check the data the demo loaded in Index Management or Discover.',
    }),
    i18n.translate('xpack.elasticsearchHome.referenceAppWizard.onboardingSkillDescription', {
      defaultMessage: 'Continue building with the Elasticsearch onboarding skill.',
    }),
  ];

  return (
    <>
      <EuiText size="s">
        <p>
          {i18n.translate('xpack.elasticsearchHome.referenceAppWizard.thingsToTryDescription', {
            defaultMessage: 'Open your browser to the app and try the following:',
          })}
        </p>
        <ul>
          {thingsToTry.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      </EuiText>
      <EuiSpacer size="l" />
      <EuiPanel
        color="subdued"
        hasShadow={false}
        paddingSize="m"
        data-test-subj="elasticsearchHomeReferenceAppMakeItYours"
      >
        <EuiTitle size="xxs">
          <h3>
            {i18n.translate('xpack.elasticsearchHome.referenceAppWizard.makeItYoursTitle', {
              defaultMessage: 'Point the demo at your own data',
            })}
          </h3>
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
    </>
  );
};
