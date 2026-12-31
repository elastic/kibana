/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiCode, EuiPanel, EuiText, EuiTitle, EuiSpacer } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';

interface ExploreAppProps {
  readmePath: string;
  thingsToTry: string[];
}

export const ExploreApp = ({ readmePath, thingsToTry }: ExploreAppProps) => {
  const bullets = [
    {
      id: 'useCaseReadme',
      content: (
        <FormattedMessage
          id="xpack.elasticsearchHome.referenceAppWizard.useCaseReadmeDescription"
          defaultMessage="Read {readmePath} to learn how to adapt this use case to your own data."
          values={{ readmePath: <EuiCode>{readmePath}</EuiCode> }}
        />
      ),
    },
    {
      id: 'spec',
      content: (
        <FormattedMessage
          id="xpack.elasticsearchHome.referenceAppWizard.specDescription"
          defaultMessage="Read the demo's {fileName} for the reasoning behind its application decisions."
          values={{ fileName: <EuiCode>SPEC.md</EuiCode> }}
        />
      ),
    },
    {
      id: 'checkData',
      content: i18n.translate('xpack.elasticsearchHome.referenceAppWizard.checkDataDescription', {
        defaultMessage: 'Check the data the demo loaded in Index Management or Discover.',
      }),
    },
    {
      id: 'onboardingSkill',
      content: i18n.translate(
        'xpack.elasticsearchHome.referenceAppWizard.onboardingSkillDescription',
        { defaultMessage: 'Continue building with the Elasticsearch onboarding skill.' }
      ),
    },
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
              defaultMessage: 'Build with your own data',
            })}
          </h3>
        </EuiTitle>
        <EuiSpacer size="s" />
        <EuiText size="s" color="subdued">
          <ul>
            {bullets.map(({ id, content }) => (
              <li key={id}>{content}</li>
            ))}
          </ul>
        </EuiText>
      </EuiPanel>
    </>
  );
};
