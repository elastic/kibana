/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import { EuiPanel, EuiSpacer, EuiText } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { useHomeServices } from '../../context';
import {
  SAMPLE_APP_DOCUMENTATION,
  SAMPLE_APP_HOME_CARD,
  SAMPLE_DEMOS,
  buildEnvSnippet,
  type DemoId,
} from './sample_app_content';
import type { WizardStep } from '../types';
import { useSnippetElasticsearchUrl } from '../use_snippet_elasticsearch_url';
import { WizardPage } from '../wizard_page';
import { DemoCards } from './components/demo_cards';
import { MakeItYours } from './components/make_it_yours';
import { SampleAppIntro } from './components/sample_app_intro';
import { SetupInstructions } from './components/setup_instructions';

export const SampleAppWizard = () => {
  const { docLinks } = useHomeServices();
  const elasticsearchUrl = useSnippetElasticsearchUrl();
  const [selectedDemoId, setSelectedDemoId] = useState<DemoId>('multimodal');
  const { enterpriseSearch } = docLinks.links;
  const repoUrl = enterpriseSearch.searchLabsRepo.replace(/\/$/, '');
  const selectedDemo = SAMPLE_DEMOS[selectedDemoId];
  const envSnippet = buildEnvSnippet(elasticsearchUrl);

  const steps: WizardStep[] = [
    {
      title: i18n.translate('xpack.elasticsearchHome.sampleAppWizard.pickDemoTitle', {
        defaultMessage: 'Pick a demo',
      }),
      children: (
        <>
          <EuiText size="s">
            <p>
              {i18n.translate('xpack.elasticsearchHome.sampleAppWizard.pickDemoDescription', {
                defaultMessage:
                  'Each has its own demo folder in elasticsearch-labs. The commands below follow your pick.',
              })}
            </p>
          </EuiText>
          <EuiSpacer size="m" />
          <DemoCards selectedId={selectedDemo.id} onSelect={setSelectedDemoId} />
        </>
      ),
    },
    {
      title: selectedDemo.runStepTitle,
      children: (
        <SetupInstructions
          directory={selectedDemo.directory}
          thingsToTry={selectedDemo.thingsToTry}
          repoUrl={repoUrl}
          elasticsearchUrl={elasticsearchUrl}
          envSnippet={envSnippet}
        />
      ),
    },
    {
      title: i18n.translate('xpack.elasticsearchHome.sampleAppWizard.makeItYoursTitle', {
        defaultMessage: 'Make it yours',
      }),
      children: <MakeItYours directory={selectedDemo.directory} />,
    },
  ];

  return (
    <WizardPage
      card={SAMPLE_APP_HOME_CARD}
      pageTitle={i18n.translate('xpack.elasticsearchHome.sampleAppWizard.pageTitle', {
        defaultMessage: 'The Met Collection + Elasticsearch',
      })}
      description={i18n.translate('xpack.elasticsearchHome.sampleAppWizard.pageDescription', {
        defaultMessage:
          'An example search application that uses the Met Museum Collection and Elasticsearch strategies for AI-powered search.',
      })}
      intro={<SampleAppIntro repoUrl={repoUrl} />}
      introAside={
        <EuiPanel color="subdued" paddingSize="m">
          <p>Image placeholder</p>
        </EuiPanel>
      }
      documentation={SAMPLE_APP_DOCUMENTATION}
      steps={steps}
    />
  );
};
