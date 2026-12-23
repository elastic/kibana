/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { Decorator, Meta, StoryObj } from '@storybook/react';
import { useEffect as usePreviewEffect, useGlobals } from '@storybook/preview-api';
import { EuiBadge, EuiButton, EuiButtonEmpty, EuiFlexGroup, EuiPageTemplate } from '@elastic/eui';
import {
  createInitialNightshiftSetupState,
  type NightshiftSetupState,
} from '@kbn/significant-events-plugin/common';
import { ToolRow, ToolRowList, ToolRowListItem } from '../../../components/ui/tool_row';
import { getAutomaticItems } from './setup_checklist_model';
import { SetupIntroView, SetupProgressView } from './setup_view';

type Stage = 'before' | 'discovering' | 'generating' | 'finished' | 'failed';

const SOURCE_IDS = Array.from({ length: 12 }, (_, index) => `source-${index}`);
const STEP_DURATION_MS = 2200;

const toSetupState = (stage: Stage): NightshiftSetupState | undefined => {
  const initial = createInitialNightshiftSetupState();
  const discovered: NightshiftSetupState['discovery'] = {
    ...initial.discovery,
    status: 'completed',
    createdSourceIds: SOURCE_IDS,
  };
  switch (stage) {
    case 'before':
      return undefined;
    case 'discovering':
      return {
        ...initial,
        status: 'running',
        discovery: { ...initial.discovery, status: 'running' },
      };
    case 'generating':
      return {
        ...initial,
        status: 'running',
        discovery: discovered,
        generation: { ...initial.generation, status: 'running' },
      };
    case 'finished':
      return {
        ...initial,
        status: 'completed',
        discovery: discovered,
        generation: { status: 'completed', scheduledSourceIds: SOURCE_IDS, failedSourceIds: [] },
      };
    case 'failed':
      return {
        ...initial,
        status: 'failed',
        discovery: {
          ...initial.discovery,
          status: 'failed',
          error: { code: 'no_model', message: 'No model is available' },
        },
      };
  }
};

/** Stands in for the real rows, which read connectors and the Slack connection from Kibana. */
const MockTools = ({
  isGithubEnabled,
  onToggleGithub,
}: {
  isGithubEnabled: boolean;
  onToggleGithub: () => void;
}) => {
  const [isGithubOpen, setIsGithubOpen] = useState(true);
  return (
    <EuiFlexGroup direction="column" gutterSize="s">
      <ToolRow
        iconType="logoGithub"
        name="GitHub"
        detail={
          isGithubEnabled
            ? '1 of 1 connector enabled for nightshift'
            : '1 connector ready to enable'
        }
        badge={
          isGithubEnabled ? (
            <EuiBadge color="success" iconType="check">
              Connected
            </EuiBadge>
          ) : undefined
        }
        action={
          <EuiButton size="s" color="text" iconType="plus" data-test-subj="storyCreateConnector">
            Create connector
          </EuiButton>
        }
        isOpen={isGithubOpen}
        onToggleOpen={setIsGithubOpen}
      >
        <ToolRowList>
          <ToolRowListItem
            label="platform-github-readonly"
            action={
              <EuiButtonEmpty
                size="s"
                color={isGithubEnabled ? 'success' : 'primary'}
                iconType={isGithubEnabled ? 'check' : undefined}
                onClick={onToggleGithub}
                data-test-subj="storyToggleConnector"
              >
                {isGithubEnabled ? 'Enabled' : 'Enable'}
              </EuiButtonEmpty>
            }
          />
        </ToolRowList>
      </ToolRow>
      <ToolRow
        iconType="logoSlack"
        name="Slack"
        detail="Lets nightshift post what it finds in a channel"
        action={
          <EuiButton size="s" iconType="logoSlack" data-test-subj="storyConnectSlack">
            Connect Slack
          </EuiButton>
        }
        isOpen={false}
        onToggleOpen={() => undefined}
      />
    </EuiFlexGroup>
  );
};

interface StoryProps {
  stage: Stage;
  disabledReason?: string;
}

/** "Set up nightshift" plays a fake run of about 4 seconds, from the intro to the results. */
const SetupStory = ({ stage: initialStage, disabledReason }: StoryProps): React.ReactElement => {
  const [stage, setStage] = useState<Stage>(initialStage);
  const [isGithubEnabled, setIsGithubEnabled] = useState(false);
  const timers = useRef<number[]>([]);
  const clearTimers = useCallback(() => {
    timers.current.forEach((timer) => window.clearTimeout(timer));
    timers.current = [];
  }, []);

  useEffect(() => {
    clearTimers();
    setStage(initialStage);
    return clearTimers;
  }, [initialStage, clearTimers]);

  const start = () => {
    clearTimers();
    setStage('discovering');
    timers.current = [
      window.setTimeout(() => setStage('generating'), STEP_DURATION_MS),
      window.setTimeout(() => setStage('finished'), STEP_DURATION_MS * 2),
    ];
  };

  const items = getAutomaticItems({
    setup: toSetupState(stage),
    hasSignificantEventsAutomation: stage !== 'before',
  });
  const isRunning = stage === 'discovering' || stage === 'generating';

  return (
    <EuiPageTemplate restrictWidth={false}>
      <EuiPageTemplate.Section component="div" color="transparent" restrictWidth="1200px">
        {stage === 'before' ? (
          <SetupIntroView
            items={items}
            disabledReason={disabledReason}
            isStarting={false}
            onStart={start}
          />
        ) : (
          <SetupProgressView
            title={
              isRunning
                ? 'Setting up nightshift'
                : stage === 'failed'
                  ? 'The nightshift setup did not finish'
                  : 'Finish setting up nightshift'
            }
            body={
              isRunning
                ? 'This runs in the background. You can leave this page and come back.'
                : stage === 'failed'
                  ? 'One step failed. Try it again.'
                  : 'Elastic nightshift is working. Connect your tools to give it more to work with.'
            }
            isRunning={isRunning}
            items={items}
            links={{
              sources: { label: 'Open sources', href: '#', ebtAction: 'openSetupSources' },
              knowledge: { label: 'Follow progress', href: '#', ebtAction: 'openSetupSources' },
              automation: { label: 'Open automation', href: '#', ebtAction: 'openAutomation' },
            }}
            runAction={
              stage === 'failed' ? (
                <EuiButton
                  size="s"
                  color="danger"
                  iconType="refresh"
                  onClick={start}
                  data-test-subj="storyRetry"
                >
                  Try again
                </EuiButton>
              ) : undefined
            }
            onDismiss={() => setStage('before')}
            toolsProgress={{ done: Number(isGithubEnabled), total: 2 }}
            tools={
              <MockTools
                isGithubEnabled={isGithubEnabled}
                onToggleGithub={() => setIsGithubEnabled((isEnabled) => !isEnabled)}
              />
            }
          />
        )}
      </EuiPageTemplate.Section>
    </EuiPageTemplate>
  );
};

let hasAppliedDarkDefault = false;

/** Opens in dark mode once per page load. The toolbar theme switch still works. */
const DarkByDefault: Decorator = (Story) => {
  const [, updateGlobals] = useGlobals();
  usePreviewEffect(() => {
    if (hasAppliedDarkDefault) return;
    hasAppliedDarkDefault = true;
    updateGlobals({ euiTheme: 'borealis.dark' });
  }, [updateGlobals]);
  return <Story />;
};

const meta: Meta<typeof SetupStory> = {
  title: 'app/Nightshift/Homepage V2/Setup',
  component: SetupStory,
  decorators: [DarkByDefault],
  parameters: { layout: 'fullscreen' },
  argTypes: {
    stage: {
      control: 'inline-radio',
      options: ['before', 'discovering', 'generating', 'finished', 'failed'],
    },
    disabledReason: { control: 'text' },
  },
};

export default meta;

type Story = StoryObj<typeof SetupStory>;

export const BeforeSetup: Story = { args: { stage: 'before' } };

export const SettingUp: Story = { args: { stage: 'generating' } };

export const AfterSetup: Story = { args: { stage: 'finished' } };

export const Failed: Story = { args: { stage: 'failed' } };

export const CannotEnable: Story = {
  args: {
    stage: 'before',
    disabledReason:
      'A space administrator with the manage_security privilege and permission to configure nightshift has to enable it once for this space.',
  },
};
