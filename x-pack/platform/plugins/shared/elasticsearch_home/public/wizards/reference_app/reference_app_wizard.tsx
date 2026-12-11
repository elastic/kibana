/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import { EuiSpacer, EuiText, EuiFlexGroup, EuiFlexItem } from '@elastic/eui';

import { i18n } from '@kbn/i18n';
import { WizardPage } from '../wizard_page';
import type { WizardStep } from '../wizard_page';
import { REFERENCE_APP_DOCUMENTATION } from './reference_app_documentation';
import { API_KEY_PLACEHOLDER, REFERENCE_APP_REPO_URL } from '../constants';
import { CreateApiKeyButton } from '../../components/create_api_key_button';
import { useTelemetryId } from '../../context';
import { useEnvSnippet } from '../../hooks/use_env_snippet';
import { DemoCards, MULTIMODAL_DEMO } from './components/demo_cards';
import { MakeItYours } from './components/make_it_yours';
import { Intro } from './components/intro';
import { Commands } from './components/commands';
import { ThingsToTry } from './components/things_to_try';
import { SAMPLE_APP_WIZARD_TITLE } from '../translations';

const CLONE_COMMANDS = [`git clone ${REFERENCE_APP_REPO_URL}`, 'cd search-reference'].join('\n');
const PRECHECK_COMMAND = 'npm install && npm run precheck';

export const ReferenceAppWizard = () => {
  const [selectedDemo, setSelectedDemo] = useState(MULTIMODAL_DEMO);
  const getTelemetryId = useTelemetryId();
  const envSnippet = useEnvSnippet();

  const steps: WizardStep[] = [
    {
      title: i18n.translate('xpack.elasticsearchHome.referenceAppWizard.setupProjectTitle', {
        defaultMessage: 'Set up the project',
      }),
      children: (
        <EuiFlexGroup direction="column" gutterSize="l">
          <EuiFlexItem>
            <Commands
              description={i18n.translate(
                'xpack.elasticsearchHome.referenceAppWizard.cloneDescription',
                {
                  defaultMessage: 'Clone the repository. Needs Node 22 or later.',
                }
              )}
              testSubj="elasticsearchHomeReferenceAppCloneCommands"
            >
              {CLONE_COMMANDS}
            </Commands>
          </EuiFlexItem>
          <EuiFlexItem>
            <Commands
              description={i18n.translate(
                'xpack.elasticsearchHome.referenceAppWizard.envFileDescription',
                {
                  defaultMessage:
                    'Add your Elasticsearch credentials to a .env file in the repository root. See .env.example for optional settings.',
                }
              )}
              copyAriaLabel={i18n.translate(
                'xpack.elasticsearchHome.referenceAppWizard.copyEnvAriaLabel',
                { defaultMessage: 'Copy environment variables' }
              )}
              testSubj="elasticsearchHomeReferenceAppEnv"
            >
              {envSnippet}
            </Commands>
            <EuiSpacer size="s" />

            <EuiFlexGroup gutterSize="m" alignItems="center" responsive={false} wrap>
              <EuiFlexItem grow={false}>
                <CreateApiKeyButton
                  size="s"
                  data-test-subj="elasticsearchHomeReferenceAppCreateApiKeyButton"
                  telemetryId={getTelemetryId('referenceApp-createApiKey')}
                />
              </EuiFlexItem>
              <EuiFlexItem>
                <EuiText size="xs" color="subdued">
                  <p>
                    {i18n.translate(
                      'xpack.elasticsearchHome.referenceAppWizard.apiKeyNoteDescription',
                      {
                        defaultMessage:
                          'Replace {apiKey} with your own key. It is shown once, so copy it when you create it.',
                        values: { apiKey: API_KEY_PLACEHOLDER },
                      }
                    )}
                  </p>
                </EuiText>
              </EuiFlexItem>
            </EuiFlexGroup>
          </EuiFlexItem>
          <EuiFlexItem>
            <Commands
              description={i18n.translate(
                'xpack.elasticsearchHome.referenceAppWizard.precheckDescription',
                {
                  defaultMessage:
                    'Confirm the key connects and has the privileges and inference endpoints the demos need.',
                }
              )}
              testSubj="elasticsearchHomeReferenceAppPrecheckCommand"
            >
              {PRECHECK_COMMAND}
            </Commands>
          </EuiFlexItem>
        </EuiFlexGroup>
      ),
    },
    {
      title: i18n.translate('xpack.elasticsearchHome.referenceAppWizard.selectUseCaseTitle', {
        defaultMessage: 'Select a use case',
      }),
      children: (
        <>
          <EuiText size="s" grow={false}>
            <p>
              {i18n.translate('xpack.elasticsearchHome.referenceAppWizard.pickDemoDescription', {
                defaultMessage:
                  'Each has its own demo folder in search-reference. Setup downloads a 24 MB dataset and loads a sample of it into your Elasticsearch cluster. ',
              })}
            </p>
          </EuiText>
          <EuiSpacer size="m" />
          <DemoCards selectedId={selectedDemo.id} onSelect={setSelectedDemo} />
          <EuiSpacer size="xl" />
          <Commands
            description={selectedDemo.setupDescription}
            testSubj="elasticsearchHomeReferenceAppSetupCommands"
          >
            {[`cd ${selectedDemo.directory}`, 'npm install', 'npm run setup', 'npm run dev'].join(
              '\n'
            )}
          </Commands>
        </>
      ),
    },
    {
      title: i18n.translate('xpack.elasticsearchHome.referenceAppWizard.exploreTheAppTitle', {
        defaultMessage: 'Explore the app',
      }),
      children: (
        <>
          <ThingsToTry items={selectedDemo.thingsToTry} />
          <EuiSpacer size="l" />
          <MakeItYours directory={selectedDemo.directory} />
        </>
      ),
    },
  ];

  return (
    <WizardPage
      wizardId="sampleApp"
      title={SAMPLE_APP_WIZARD_TITLE}
      intro={<Intro />}
      steps={steps}
      documentation={REFERENCE_APP_DOCUMENTATION}
    />
  );
};
