/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent } from '@testing-library/react';

import { createFleetTestRendererMock } from '../../../../../../../mock';
import type { TrackedUpgradeState } from '../../hooks/use_tracked_upgrades';
import type { TrackedUpgrade } from '../../utils/upgrade_progress';
import { getUpgradeProgress } from '../../utils/upgrade_progress';

import { UpgradeProgressStrip } from './upgrade_progress_strip';

const upgrade: TrackedUpgrade = {
  actionId: 'action-1',
  targetVersion: '9.2.1',
  label: '9.1.x',
  agentCount: 100,
  startedAt: new Date().toISOString(),
};

const stateFor = (action?: Record<string, unknown>): TrackedUpgradeState => {
  const fullAction = action && {
    actionId: 'action-1',
    nbAgentsActioned: 100,
    nbAgentsAck: 0,
    nbAgentsFailed: 0,
    ...action,
  };
  return {
    groupKey: 'minor:9.1',
    upgrade,
    action: fullAction as any,
    progress: getUpgradeProgress(upgrade, fullAction as any),
  };
};

const render = (state: TrackedUpgradeState, props: { onViewActivity?: () => void } = {}) => {
  const onDismiss = jest.fn();
  const result = createFleetTestRendererMock().render(
    <UpgradeProgressStrip state={state} onDismiss={onDismiss} {...props} />
  );
  return { ...result, onDismiss };
};

describe('UpgradeProgressStrip', () => {
  it('says the upgrade is starting while the action is not reported', () => {
    const { getByTestId } = render(stateFor(undefined));

    expect(getByTestId('agentVersionUpgradeProgressText')).toHaveTextContent(
      'Starting the upgrade of 9.1.x to 9.2.1'
    );
  });

  it('shows how many agents are upgraded and how many failed while it runs', () => {
    const { getByTestId, queryByTestId, getByRole } = render(
      stateFor({ status: 'IN_PROGRESS', nbAgentsAck: 40, nbAgentsFailed: 10 })
    );

    expect(getByTestId('agentVersionUpgradeProgressText')).toHaveTextContent(
      'Upgrading to 9.2.1: 40 of 100 agents upgraded · 10 failed'
    );
    expect(getByRole('progressbar')).toHaveAttribute('value', '50');
    // A running upgrade cannot be dismissed
    expect(queryByTestId('agentVersionUpgradeDismiss')).not.toBeInTheDocument();
  });

  it('shows when a scheduled upgrade starts', () => {
    const startTime = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
    const { getByTestId, queryByRole } = render(stateFor({ status: 'IN_PROGRESS', startTime }));

    expect(getByTestId('agentVersionUpgradeProgressText')).toHaveTextContent(
      'Upgrade of 9.1.x to 9.2.1 scheduled for'
    );
    expect(queryByRole('progressbar')).not.toBeInTheDocument();
  });

  it('can be dismissed once the upgrade is complete', () => {
    const { getByTestId, onDismiss } = render(stateFor({ status: 'COMPLETE', nbAgentsAck: 100 }));

    expect(getByTestId('agentVersionUpgradeProgressText')).toHaveTextContent(
      'Upgrade to 9.2.1 complete: 100 agents upgraded'
    );

    fireEvent.click(getByTestId('agentVersionUpgradeDismiss'));

    expect(onDismiss).toHaveBeenCalled();
  });

  it('shows failures of a finished upgrade', () => {
    const { getByTestId } = render(
      stateFor({ status: 'COMPLETE', nbAgentsAck: 97, nbAgentsFailed: 3 })
    );

    expect(getByTestId('agentVersionUpgradeProgressText')).toHaveTextContent(
      'Upgrade to 9.2.1 finished: 97 of 100 agents upgraded · 3 failed'
    );
    expect(getByTestId('agentVersionUpgradeDismiss')).toBeInTheDocument();
  });

  it('links to the agent activity when it can be opened', () => {
    const onViewActivity = jest.fn();
    const { getByTestId } = render(stateFor({ status: 'IN_PROGRESS' }), { onViewActivity });

    fireEvent.click(getByTestId('agentVersionUpgradeViewActivity'));

    expect(onViewActivity).toHaveBeenCalled();
  });

  it('has no activity link when it cannot be opened', () => {
    const { queryByTestId } = render(stateFor({ status: 'IN_PROGRESS' }));

    expect(queryByTestId('agentVersionUpgradeViewActivity')).not.toBeInTheDocument();
  });
});
