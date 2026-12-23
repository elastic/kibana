/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/* Design exploration only, see `mock_setup.ts`. */

import React from 'react';
import {
  EuiButton,
  EuiButtonIcon,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiLoadingSpinner,
  EuiText,
} from '@elastic/eui';
import type { MockConnections, SimulatedSetup, StepStatus } from './mock_setup';

const STATUS_LABEL: Record<StepStatus, string> = {
  done: 'Done',
  running: 'In progress',
  failed: 'Failed',
  pending: 'Not done yet',
};

export const StatusIcon = ({ status }: { status: StepStatus }) =>
  status === 'running' ? (
    <EuiLoadingSpinner size="m" aria-label={STATUS_LABEL.running} />
  ) : (
    <EuiIcon
      type={status === 'done' ? 'check' : status === 'failed' ? 'error' : 'dot'}
      color={status === 'done' ? 'success' : status === 'failed' ? 'danger' : 'subdued'}
      aria-label={STATUS_LABEL[status]}
    />
  );

export const SetupButton = ({
  setup,
  blockedReason,
}: {
  setup: SimulatedSetup;
  blockedReason?: string;
}) => (
  <EuiButton
    fill
    iconType={blockedReason ? 'lock' : 'sparkles'}
    isDisabled={blockedReason !== undefined}
    onClick={setup.start}
  >
    Set up Nightshift
  </EuiButton>
);

/** Why the button is off. Always on screen, since a tooltip on a disabled button is easy to miss. */
export const BlockedNote = ({ reason }: { reason?: string }) =>
  reason ? (
    <EuiFlexGroup gutterSize="s" alignItems="flexStart" responsive={false}>
      <EuiFlexItem grow={false}>
        <EuiIcon type="lock" size="s" color="subdued" aria-hidden={true} />
      </EuiFlexItem>
      <EuiFlexItem>
        <EuiText size="xs" color="subdued">
          {reason}
        </EuiText>
      </EuiFlexItem>
    </EuiFlexGroup>
  ) : null;

export const RetryButton = ({ setup }: { setup: SimulatedSetup }) => (
  <EuiButton size="s" color="danger" iconType="refresh" onClick={setup.start}>
    Try again
  </EuiButton>
);

/** A stand-in: the real one hides the section and remembers it per space. */
export const DismissButton = () => (
  <EuiButtonIcon iconType="cross" color="text" aria-label="Hide the setup section" />
);

export const BEFORE_BODY =
  'One click sets Nightshift up for you. It finds your data sources, starts learning from them and investigates high and critical significant events on its own. You only connect what needs your accounts.';

/** The title and the line under it, for the states after the click. */
export const getProgressCopy = (
  setup: SimulatedSetup,
  connections: MockConnections
): { title: string; body: string } => {
  if (setup.isRunning) {
    return {
      title: 'Setting up Nightshift',
      body: 'This runs in the background. You can leave this page and come back.',
    };
  }
  if (setup.stage === 'failed') {
    return {
      title: 'Nightshift setup did not finish',
      body: 'One step failed. Nothing is lost: try it again.',
    };
  }
  if (connections.doneCount === connections.totalCount) {
    return { title: 'Nightshift is set up', body: 'It is working and your tools are connected.' };
  }
  return {
    title: 'Finish setting up Nightshift',
    body: 'Nightshift is working. Connect your tools to give it more to work with.',
  };
};
