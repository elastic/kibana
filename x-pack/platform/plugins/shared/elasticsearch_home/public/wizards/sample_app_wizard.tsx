/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { i18n } from '@kbn/i18n';
import { useHomeServices } from '../context';
import { SAMPLE_APP_HOME_CARD } from './sample_app_content';
import type { WizardStep } from './types';
import { WizardPage } from './wizard_page';
import { WizardStepPlaceholder } from './wizard_step_placeholder';

export const SampleAppWizard = () => {
  const { cloud } = useHomeServices();

  const steps: WizardStep[] = [
    {
      title: i18n.translate('xpack.elasticsearchHome.sampleAppWizard.comingSoonTitle', {
        defaultMessage: 'Coming soon',
      }),
      children: (
        <WizardStepPlaceholder
          message={i18n.translate('xpack.elasticsearchHome.sampleAppWizard.comingSoonMessage', {
            defaultMessage: 'This guide is coming soon.',
          })}
          data-test-subj="elasticsearchHomeSampleAppComingSoon"
        />
      ),
    },
  ];

  return (
    <WizardPage
      card={SAMPLE_APP_HOME_CARD}
      description={SAMPLE_APP_HOME_CARD.getDescription(cloud?.isServerlessEnabled === true)}
      steps={steps}
    />
  );
};
