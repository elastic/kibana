/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/* Design exploration only, see `mock_setup.ts`. */

import React from 'react';
import { css } from '@emotion/react';
import {
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiLink,
  EuiPanel,
  EuiProgress,
  EuiSpacer,
  EuiStat,
  EuiText,
  EuiTitle,
  useEuiShadow,
  useEuiTheme,
} from '@elastic/eui';
import { HeroMark } from '../../../../components/ui/hero_mark';
import { ConnectTools } from './connect_tools';
import type { AutoStep, SetupDesignProps, SimulatedSetup } from './mock_setup';
import {
  BEFORE_BODY,
  BlockedNote,
  DismissButton,
  getProgressCopy,
  RetryButton,
  SetupButton,
  StatusIcon,
} from './shared_parts';

const IconPlate = ({ iconType }: { iconType: string }) => {
  const { euiTheme } = useEuiTheme();
  const plateShadow = useEuiShadow('xs');
  return (
    <div
      aria-hidden={true}
      css={css`
        display: flex;
        align-items: center;
        justify-content: center;
        width: ${euiTheme.size.xl};
        height: ${euiTheme.size.xl};
        border-radius: ${euiTheme.size.s};
        background: ${euiTheme.colors.backgroundBasePlain};
        ${plateShadow}
      `}
    >
      <EuiIcon type={iconType} size="m" aria-hidden={true} />
    </div>
  );
};

/** One of the three things Nightshift does: a promise before the click, a result after it. */
const OutcomeCard = ({
  step,
  number,
  isBefore,
  setup,
}: {
  step: AutoStep;
  number: number;
  isBefore: boolean;
  setup: SimulatedSetup;
}) => (
  <EuiPanel
    color={step.status === 'failed' ? 'danger' : 'subdued'}
    hasShadow={false}
    paddingSize="m"
    css={css`
      height: 100%;
    `}
  >
    <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
      <EuiFlexItem grow={false}>
        <IconPlate iconType={step.iconType} />
      </EuiFlexItem>
      <EuiFlexItem>
        <EuiText size="xs" color="subdued">
          Step {number}
        </EuiText>
      </EuiFlexItem>
      {!isBefore && (
        <EuiFlexItem grow={false}>
          <StatusIcon status={step.status} />
        </EuiFlexItem>
      )}
    </EuiFlexGroup>
    <EuiSpacer size="m" />
    <EuiTitle size="xxs">
      <h3>{step.title}</h3>
    </EuiTitle>
    <EuiSpacer size="xs" />
    {isBefore || step.status === 'pending' ? (
      <EuiText size="s" color="subdued">
        {step.description}
      </EuiText>
    ) : step.status === 'failed' ? (
      <>
        <EuiText size="s" color="danger">
          {step.detail}
        </EuiText>
        <EuiSpacer size="s" />
        <RetryButton setup={setup} />
      </>
    ) : (
      <>
        <EuiStat
          title={step.stat ?? ''}
          description={step.statLabel ?? ''}
          titleSize="m"
          reverse
          isLoading={step.status === 'running'}
        />
        {step.link && (
          <>
            <EuiSpacer size="s" />
            <EuiText size="s">
              <EuiLink href="#">{step.link}</EuiLink>
            </EuiText>
          </>
        )}
      </>
    )}
  </EuiPanel>
);

/**
 * Design B: a hero and three outcome cards. Before the click the cards say what will happen;
 * after it they turn into live results with a number each. The tools sit under the cards.
 */
export const DesignBHeroCards = ({ setup, connections, blockedReason }: SetupDesignProps) => {
  const isBefore = setup.stage === 'before';
  const progress = getProgressCopy(setup, connections);

  return (
    <EuiPanel
      hasBorder
      paddingSize="l"
      css={css`
        position: relative;
        overflow: hidden;
      `}
    >
      {setup.isRunning && <EuiProgress size="xs" color="primary" position="absolute" />}
      {isBefore ? (
        <EuiFlexGroup alignItems="center" gutterSize="l">
          <EuiFlexItem>
            <EuiFlexGroup gutterSize="m" alignItems="center" responsive={false}>
              <EuiFlexItem grow={false}>
                <HeroMark />
              </EuiFlexItem>
              <EuiFlexItem>
                <EuiTitle size="m">
                  <h2>Put Nightshift to work on this cluster</h2>
                </EuiTitle>
              </EuiFlexItem>
            </EuiFlexGroup>
            <EuiSpacer size="s" />
            <EuiText
              size="s"
              color="subdued"
              css={css`
                max-width: 640px;
              `}
            >
              <p>{BEFORE_BODY}</p>
            </EuiText>
            {blockedReason && (
              <>
                <EuiSpacer size="s" />
                <BlockedNote reason={blockedReason} />
              </>
            )}
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <SetupButton setup={setup} blockedReason={blockedReason} />
          </EuiFlexItem>
        </EuiFlexGroup>
      ) : (
        <EuiFlexGroup alignItems="center" gutterSize="m" responsive={false}>
          <EuiFlexItem grow={false}>
            <HeroMark />
          </EuiFlexItem>
          <EuiFlexItem>
            <EuiTitle size="s">
              <h2>{progress.title}</h2>
            </EuiTitle>
            <EuiText size="s" color="subdued">
              {progress.body}
            </EuiText>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <DismissButton />
          </EuiFlexItem>
        </EuiFlexGroup>
      )}

      <EuiSpacer size="l" />
      <EuiFlexGroup gutterSize="m">
        {setup.steps.map((step, index) => (
          <EuiFlexItem key={step.id}>
            <OutcomeCard step={step} number={index + 1} isBefore={isBefore} setup={setup} />
          </EuiFlexItem>
        ))}
      </EuiFlexGroup>

      <EuiSpacer size="l" />
      {isBefore ? (
        <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
          <EuiFlexItem grow={false}>
            <EuiIcon type="logoGithub" aria-hidden={true} />
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiIcon type="logoSlack" aria-hidden={true} />
          </EuiFlexItem>
          <EuiFlexItem>
            <EuiText size="xs" color="subdued">
              After the setup you can connect GitHub and Slack, so Nightshift can read code changes
              and post what it finds.
            </EuiText>
          </EuiFlexItem>
        </EuiFlexGroup>
      ) : (
        <>
          <EuiFlexGroup alignItems="baseline" gutterSize="s" responsive={false}>
            <EuiFlexItem grow={false}>
              <EuiTitle size="xxs">
                <h3>Connect your tools</h3>
              </EuiTitle>
            </EuiFlexItem>
            <EuiFlexItem>
              <EuiText size="xs" color="subdued">
                {connections.doneCount} of {connections.totalCount} connected
              </EuiText>
            </EuiFlexItem>
          </EuiFlexGroup>
          <EuiSpacer size="s" />
          <ConnectTools connections={connections} />
        </>
      )}
    </EuiPanel>
  );
};
