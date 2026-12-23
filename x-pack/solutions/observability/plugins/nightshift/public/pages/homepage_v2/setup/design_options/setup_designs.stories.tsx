/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/*
 * Design exploration only: three options for the setup section at the top of Homepage V2. All
 * state is mocked, see `mock_setup.ts`. "Set up Nightshift" plays a fake run of about 4 seconds.
 */

import React from 'react';
import { css } from '@emotion/react';
import type { Meta, StoryObj } from '@storybook/react';
import { EuiPageTemplate, EuiPanel, EuiSpacer, EuiText, EuiTitle, useEuiTheme } from '@elastic/eui';
import { DesignATimeline } from './design_a_timeline';
import { DesignBHeroCards } from './design_b_hero_cards';
import { DesignCSplit } from './design_c_split';
import {
  useMockConnections,
  useSimulatedSetup,
  type GithubScenario,
  type SetupDesignProps,
  type SetupStage,
  type SlackScenario,
} from './mock_setup';

type DesignId = 'A' | 'B' | 'C';
type Blocked = 'no' | 'needsAdmin' | 'serviceAccountsOff';

const DESIGNS: Record<DesignId, { name: string; Component: React.FC<SetupDesignProps> }> = {
  A: { name: 'A. Timeline', Component: DesignATimeline },
  B: { name: 'B. Hero and outcome cards', Component: DesignBHeroCards },
  C: { name: 'C. Split: Nightshift and you', Component: DesignCSplit },
};

const BLOCKED_REASON: Record<Blocked, string | undefined> = {
  no: undefined,
  needsAdmin:
    'A space administrator with the manage_security privilege and permission to configure Nightshift has to enable it once for this space.',
  serviceAccountsOff:
    'Service accounts are turned off in this deployment. Turn them on in kibana.yml, then come back to enable Nightshift.',
};

interface StoryProps {
  design: DesignId | 'all';
  stage: SetupStage;
  github: GithubScenario;
  slack: SlackScenario;
  blocked: Blocked;
}

/** Each design keeps its own mocked state, so the three can run side by side. */
const DesignWithState = ({
  design,
  stage,
  github,
  slack,
  blocked,
}: Omit<StoryProps, 'design'> & { design: DesignId }) => {
  const setup = useSimulatedSetup(stage);
  const connections = useMockConnections({ github, slack });
  const { Component } = DESIGNS[design];
  return (
    <Component setup={setup} connections={connections} blockedReason={BLOCKED_REASON[blocked]} />
  );
};

const RestOfHomepage = () => {
  const { euiTheme } = useEuiTheme();
  return (
    <EuiPanel
      hasShadow={false}
      color="transparent"
      paddingSize="l"
      css={css`
        border: ${euiTheme.border.width.thin} dashed ${euiTheme.colors.borderBasePlain};
      `}
    >
      <EuiText size="s" color="subdued" textAlign="center">
        The rest of the homepage starts here: always-on status, active alerts, significant events,
        recent investigations.
      </EuiText>
    </EuiPanel>
  );
};

const SetupDesignStory = ({ design, ...state }: StoryProps): React.ReactElement => (
  <EuiPageTemplate restrictWidth={false}>
    <EuiPageTemplate.Section component="div" color="transparent" restrictWidth="1200px">
      {design === 'all' ? (
        (Object.keys(DESIGNS) as DesignId[]).map((id) => (
          <React.Fragment key={id}>
            <EuiTitle size="xs">
              <h2>{DESIGNS[id].name}</h2>
            </EuiTitle>
            <EuiSpacer size="s" />
            <DesignWithState design={id} {...state} />
            <EuiSpacer size="xxl" />
          </React.Fragment>
        ))
      ) : (
        <>
          <DesignWithState design={design} {...state} />
          <EuiSpacer size="l" />
          <RestOfHomepage />
        </>
      )}
    </EuiPageTemplate.Section>
  </EuiPageTemplate>
);

const meta: Meta<typeof SetupDesignStory> = {
  title: 'app/Nightshift/Homepage V2/Setup designs',
  component: SetupDesignStory,
  parameters: { layout: 'fullscreen' },
  args: { stage: 'before', github: 'existing', slack: 'disconnected', blocked: 'no' },
  argTypes: {
    design: { control: 'inline-radio', options: ['A', 'B', 'C', 'all'] },
    stage: {
      control: 'inline-radio',
      options: ['before', 'discovering', 'generating', 'finished', 'failed'],
      description: 'Where the automatic setup is. "before" has the Set up button.',
    },
    github: {
      control: 'inline-radio',
      options: ['none', 'existing', 'enabled'],
      description: 'GitHub connectors in the space: none, 2 not used yet, or 1 already enabled.',
    },
    slack: { control: 'inline-radio', options: ['unavailable', 'disconnected', 'connected'] },
    blocked: {
      control: 'inline-radio',
      options: ['no', 'needsAdmin', 'serviceAccountsOff'],
      description: 'Why the user cannot start the setup. Only shows in the "before" stage.',
    },
  },
};

export default meta;

type Story = StoryObj<typeof SetupDesignStory>;

export const ATimelineBefore: Story = {
  name: 'A. Timeline: before setup',
  args: { design: 'A', stage: 'before' },
};

export const ATimelineAfter: Story = {
  name: 'A. Timeline: after setup',
  args: { design: 'A', stage: 'finished' },
};

export const BHeroCardsBefore: Story = {
  name: 'B. Hero cards: before setup',
  args: { design: 'B', stage: 'before' },
};

export const BHeroCardsAfter: Story = {
  name: 'B. Hero cards: after setup',
  args: { design: 'B', stage: 'finished' },
};

export const CSplitBefore: Story = {
  name: 'C. Split: before setup',
  args: { design: 'C', stage: 'before' },
};

export const CSplitAfter: Story = {
  name: 'C. Split: after setup',
  args: { design: 'C', stage: 'finished' },
};

export const AllBefore: Story = {
  name: 'Compare all: before setup',
  args: { design: 'all', stage: 'before' },
};

export const AllAfter: Story = {
  name: 'Compare all: after setup',
  args: { design: 'all', stage: 'finished' },
};
