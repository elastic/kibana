/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import { i18n } from '@kbn/i18n';
import { useTelemetryId } from '../../context';
import { WizardPage } from '../wizard_page';
import type { WizardStep } from '../wizard_page';
import { MULTIMODAL_DEMO } from './reference_app_demos';
import { REFERENCE_APP_DOCUMENTATION } from './reference_app_documentation';
import { ExploreApp } from './components/explore_app';
import { Intro } from './components/intro';
import { SelectUseCase } from './components/select_use_case';
import { SetUpProject } from './components/set_up_project';
import { SAMPLE_APP_WIZARD_TITLE } from '../translations';

const WIZARD_ID = 'sampleApp';

export const ReferenceAppWizard = () => {
  const getTelemetryId = useTelemetryId();
  const [selectedDemo, setSelectedDemo] = useState(MULTIMODAL_DEMO);
  const pageTelemetryPrefix = getTelemetryId(WIZARD_ID);

  const steps: WizardStep[] = [
    {
      title: i18n.translate('xpack.elasticsearchHome.referenceAppWizard.setupProjectTitle', {
        defaultMessage: 'Set up the project',
      }),
      children: <SetUpProject telemetryPrefix={pageTelemetryPrefix} />,
    },
    {
      title: i18n.translate('xpack.elasticsearchHome.referenceAppWizard.selectUseCaseTitle', {
        defaultMessage: 'Select a use case',
      }),
      children: (
        <SelectUseCase
          selectedDemo={selectedDemo}
          onSelect={setSelectedDemo}
          telemetryPrefix={pageTelemetryPrefix}
        />
      ),
    },
    {
      title: i18n.translate('xpack.elasticsearchHome.referenceAppWizard.exploreTheAppTitle', {
        defaultMessage: 'Explore the app',
      }),
      children: (
        <ExploreApp readmePath={selectedDemo.readmePath} thingsToTry={selectedDemo.thingsToTry} />
      ),
    },
  ];

  return (
    <WizardPage
      wizardId={WIZARD_ID}
      title={SAMPLE_APP_WIZARD_TITLE}
      intro={<Intro telemetryPrefix={pageTelemetryPrefix} />}
      steps={steps}
      documentation={REFERENCE_APP_DOCUMENTATION}
    />
  );
};
