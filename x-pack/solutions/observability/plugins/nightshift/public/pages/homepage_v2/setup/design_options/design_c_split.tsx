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
  EuiHorizontalRule,
  EuiIcon,
  EuiLink,
  EuiProgress,
  EuiSpacer,
  EuiSplitPanel,
  EuiText,
  EuiTitle,
} from '@elastic/eui';
import { ConnectTools } from './connect_tools';
import type { AutoStep, SetupDesignProps } from './mock_setup';
import {
  BEFORE_BODY,
  BlockedNote,
  DismissButton,
  getProgressCopy,
  RetryButton,
  SetupButton,
  StatusIcon,
} from './shared_parts';

const ColumnLabel = ({ children, aside }: { children: React.ReactNode; aside?: string }) => (
  <EuiFlexGroup alignItems="baseline" gutterSize="s" responsive={false}>
    <EuiFlexItem grow={false}>
      <EuiText size="xs" color="subdued">
        <strong>{children}</strong>
      </EuiText>
    </EuiFlexItem>
    {aside && (
      <EuiFlexItem>
        <EuiText size="xs" color="subdued">
          {aside}
        </EuiText>
      </EuiFlexItem>
    )}
  </EuiFlexGroup>
);

const AutoRow = ({
  step,
  isBefore,
  retry,
}: {
  step: AutoStep;
  isBefore: boolean;
  retry: React.ReactNode;
}) => (
  <EuiFlexGroup gutterSize="m" alignItems="flexStart" responsive={false}>
    <EuiFlexItem
      grow={false}
      css={css`
        padding-top: 2px;
      `}
    >
      {isBefore ? (
        <EuiIcon type={step.iconType} color="subdued" aria-hidden={true} />
      ) : (
        <StatusIcon status={step.status} />
      )}
    </EuiFlexItem>
    <EuiFlexItem>
      <EuiText size="s">
        <strong>{step.title}</strong>
      </EuiText>
      <EuiText size="xs" color={step.status === 'failed' ? 'danger' : 'subdued'}>
        {step.detail ?? step.description}
        {step.link && (
          <>
            {' '}
            <EuiLink href="#">{step.link}</EuiLink>
          </>
        )}
      </EuiText>
      {step.status === 'failed' && (
        <>
          <EuiSpacer size="s" />
          {retry}
        </>
      )}
    </EuiFlexItem>
  </EuiFlexGroup>
);

/**
 * Design C: two columns under one header. Left is what Nightshift does, right is what the user
 * does. Both columns are on screen before and after the click: the left one goes from a plan to
 * live status, the right one unlocks.
 */
export const DesignCSplit = ({ setup, connections, blockedReason }: SetupDesignProps) => {
  const isBefore = setup.stage === 'before';
  const { title, body } = isBefore
    ? { title: 'Set up Nightshift', body: BEFORE_BODY }
    : getProgressCopy(setup, connections);

  return (
    <EuiSplitPanel.Outer
      hasBorder
      hasShadow={false}
      css={css`
        position: relative;
        overflow: hidden;
      `}
    >
      {setup.isRunning && <EuiProgress size="xs" color="primary" position="absolute" />}
      <EuiSplitPanel.Inner paddingSize="l">
        <EuiFlexGroup alignItems="center" gutterSize="l" responsive={false}>
          <EuiFlexItem>
            <EuiTitle size="s">
              <h2>{title}</h2>
            </EuiTitle>
            <EuiSpacer size="xs" />
            <EuiText
              size="s"
              color="subdued"
              css={css`
                max-width: 720px;
              `}
            >
              {body}
            </EuiText>
            {isBefore && blockedReason && (
              <>
                <EuiSpacer size="s" />
                <BlockedNote reason={blockedReason} />
              </>
            )}
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            {isBefore ? (
              <SetupButton setup={setup} blockedReason={blockedReason} />
            ) : (
              <DismissButton />
            )}
          </EuiFlexItem>
        </EuiFlexGroup>
      </EuiSplitPanel.Inner>
      <EuiHorizontalRule margin="none" />
      <EuiSplitPanel.Outer direction="row" hasShadow={false} borderRadius="none">
        <EuiSplitPanel.Inner color="subdued" paddingSize="l">
          <ColumnLabel>
            {isBefore ? 'Nightshift will do this for you' : 'Nightshift is doing this for you'}
          </ColumnLabel>
          <EuiSpacer size="m" />
          <EuiFlexGroup direction="column" gutterSize="m">
            {setup.steps.map((step) => (
              <EuiFlexItem key={step.id} grow={false}>
                <AutoRow step={step} isBefore={isBefore} retry={<RetryButton setup={setup} />} />
              </EuiFlexItem>
            ))}
          </EuiFlexGroup>
        </EuiSplitPanel.Inner>
        <EuiSplitPanel.Inner paddingSize="l">
          <ColumnLabel
            aside={
              isBefore
                ? 'Available after the setup'
                : `${connections.doneCount} of ${connections.totalCount} connected`
            }
          >
            What is left for you
          </ColumnLabel>
          <EuiSpacer size="m" />
          <ConnectTools connections={connections} isLocked={isBefore} />
        </EuiSplitPanel.Inner>
      </EuiSplitPanel.Outer>
    </EuiSplitPanel.Outer>
  );
};
