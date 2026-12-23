/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/* Design exploration only, see `mock_setup.ts`. */

import React from 'react';
import {
  EuiFlexGroup,
  EuiFlexItem,
  EuiLink,
  EuiPanel,
  EuiSpacer,
  EuiSteps,
  EuiText,
  EuiTitle,
  type EuiStepsProps,
} from '@elastic/eui';
import { HeroMark } from '../../../../components/ui/hero_mark';
import { ConnectTools } from './connect_tools';
import type { AutoStep, SetupDesignProps, StepStatus } from './mock_setup';
import {
  BlockedNote,
  DismissButton,
  getProgressCopy,
  RetryButton,
  SetupButton,
} from './shared_parts';

type Step = EuiStepsProps['steps'][number];

const STEP_STATUS: Record<StepStatus, Step['status']> = {
  pending: 'incomplete',
  running: 'loading',
  done: 'complete',
  failed: 'danger',
};

const AutoStepBody = ({ step, retry }: { step: AutoStep; retry: React.ReactNode }) => (
  <>
    <EuiText size="s" color={step.status === 'failed' ? 'danger' : 'subdued'}>
      <p>
        {step.detail ?? step.description}
        {step.link && (
          <>
            {' '}
            <EuiLink href="#">{step.link}</EuiLink>
          </>
        )}
      </p>
    </EuiText>
    {step.status === 'failed' && (
      <>
        <EuiSpacer size="s" />
        {retry}
      </>
    )}
  </>
);

/**
 * Design A: one numbered timeline. Steps 1 to 3 are what Nightshift does, step 4 is the user's.
 * The same four steps are on screen before and after the click, so nothing moves: the steps only
 * change status.
 */
export const DesignATimeline = ({ setup, connections, blockedReason }: SetupDesignProps) => {
  const isBefore = setup.stage === 'before';
  const { title, body } = isBefore
    ? {
        title: 'Set up Nightshift',
        body: 'One click. Nightshift does steps 1 to 3 on its own, then you connect your tools.',
      }
    : getProgressCopy(setup, connections);
  const toolsDone = connections.doneCount === connections.totalCount;

  const steps: Step[] = [
    ...setup.steps.map(
      (step): Step => ({
        title: step.title,
        status: STEP_STATUS[step.status],
        children: <AutoStepBody step={step} retry={<RetryButton setup={setup} />} />,
      })
    ),
    {
      title: 'Connect your tools',
      status: isBefore ? 'disabled' : toolsDone ? 'complete' : 'current',
      children: isBefore ? (
        <EuiText size="s" color="subdued">
          <p>
            Your part, after the setup: connect GitHub and Slack so Nightshift can read code changes
            and post what it finds.
          </p>
        </EuiText>
      ) : (
        <>
          <EuiText size="s" color="subdued">
            <p>
              Your part. {connections.doneCount} of {connections.totalCount} connected.
            </p>
          </EuiText>
          <EuiSpacer size="m" />
          <ConnectTools connections={connections} />
        </>
      ),
    },
  ];

  return (
    <EuiPanel hasBorder paddingSize="l">
      <EuiFlexGroup alignItems="center" gutterSize="m" responsive={false}>
        <EuiFlexItem grow={false}>
          <HeroMark />
        </EuiFlexItem>
        <EuiFlexItem>
          <EuiTitle size="s">
            <h2>{title}</h2>
          </EuiTitle>
          <EuiText size="s" color="subdued">
            {body}
          </EuiText>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          {isBefore ? (
            <SetupButton setup={setup} blockedReason={blockedReason} />
          ) : (
            <DismissButton />
          )}
        </EuiFlexItem>
      </EuiFlexGroup>
      {isBefore && blockedReason && (
        <>
          <EuiSpacer size="s" />
          <BlockedNote reason={blockedReason} />
        </>
      )}
      <EuiSpacer size="l" />
      <EuiSteps titleSize="xs" headingElement="h3" steps={steps} />
    </EuiPanel>
  );
};
