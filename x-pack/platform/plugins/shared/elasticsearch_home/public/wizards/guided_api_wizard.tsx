/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { i18n } from '@kbn/i18n';
import { GUIDED_API_HOME_CARD } from './guided_api_content';
import type { WizardStep } from './types';
import { WizardPage } from './wizard_page';
import { WizardStepPlaceholder } from './wizard_step_placeholder';

export const GuidedApiWizard = () => {
  const steps: WizardStep[] = [
    {
      title: i18n.translate('xpack.elasticsearchHome.guidedApiWizard.comingSoonTitle', {
        defaultMessage: 'Coming soon',
      }),
      children: (
        <WizardStepPlaceholder
          message={i18n.translate('xpack.elasticsearchHome.guidedApiWizard.comingSoonMessage', {
            defaultMessage: 'This guide is coming soon.',
          })}
          data-test-subj="elasticsearchHomeGuidedApiComingSoon"
        />
      ),
    },
  ];

  return (
    <WizardPage
      card={GUIDED_API_HOME_CARD}
      description={i18n.translate('xpack.elasticsearchHome.guidedApiWizard.pageDescription', {
        defaultMessage:
          'Start learning the Elasticsearch API by setting up an index and ingesting content. Then search using the strategies that make sense for your data.',
      })}
      steps={steps}
    />
  );
};
