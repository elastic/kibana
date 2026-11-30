/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiSkeletonRectangle } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import React, { Suspense, lazy } from 'react';
import { useMemoryEnabled } from '../../../../hooks/use_memory_enabled';
import { SetupWizardStepLayout } from '../setup_wizard_step_layout';
import type { SetupWizardStep, SetupWizardStepContentProps } from '../types';
import { getSideBySideHeight } from './get_started_diagram_layout';

// Only a new AI index shows the diagram, so its graph library loads only then.
const GetStartedDiagram = lazy(() =>
  import('./get_started_diagram').then(({ GetStartedDiagram: Diagram }) => ({ default: Diagram }))
);

const stepTitle = i18n.translate('xpack.contextEngine.setupWizard.getStarted.stepTitle', {
  defaultMessage: 'Get started',
});

const getTitle = (aiIndexName: string): string =>
  i18n.translate('xpack.contextEngine.setupWizard.getStarted.title', {
    defaultMessage: 'Set up {aiIndexName}',
    values: { aiIndexName },
  });

const GetStartedStepContent = ({ aiIndex, layout }: SetupWizardStepContentProps) => {
  const isMemoryEnabled = useMemoryEnabled();

  return (
    // The AI index id is its name.
    <SetupWizardStepLayout {...layout} title={getTitle(aiIndex.id)}>
      <Suspense
        fallback={
          <EuiSkeletonRectangle width="100%" height={getSideBySideHeight(isMemoryEnabled)} />
        }
      >
        <GetStartedDiagram isMemoryEnabled={isMemoryEnabled} />
      </Suspense>
    </SetupWizardStepLayout>
  );
};

export const getStartedStep: SetupWizardStep = {
  id: 'getStarted',
  texts: {
    stepTitle,
    title: stepTitle,
    description: i18n.translate('xpack.contextEngine.setupWizard.getStarted.description', {
      defaultMessage:
        'An AI index holds the knowledge your agents search before they answer. The next steps help you set it up. You can skip any step and change it later in Settings.',
    }),
    docsLinkLabel: i18n.translate('xpack.contextEngine.setupWizard.getStarted.docsLink', {
      defaultMessage: 'How Context works',
    }),
  },
  getDocsLink: ({ overview }) => overview,
  isIntro: true,
  // It only explains setup, so there is nothing to do.
  isDone: () => false,
  Content: GetStartedStepContent,
};
