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

import { UpgradeProgressBadge } from './upgrade_progress_badge';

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

const render = (
  state: TrackedUpgradeState,
  props: { onViewActivity?: () => void; showLabel?: boolean } = {}
) => {
  const onDismiss = jest.fn();
  const result = createFleetTestRendererMock().render(
    <UpgradeProgressBadge state={state} onDismiss={onDismiss} {...props} />
  );
  return { ...result, onDismiss };
};

const badge = (getByTestId: (id: string) => HTMLElement) =>
  getByTestId('agentVersionUpgradeProgress-minor:9.1');

describe('UpgradeProgressBadge', () => {
  it('says the upgrade is starting while the action is not reported', () => {
    const { getByTestId } = render(stateFor(undefined));

    expect(badge(getByTestId)).toHaveTextContent('Starting upgrade to 9.2.1');
  });

  it('shows how many agents are upgraded while it runs, and how many failed', () => {
    const { getByTestId } = render(
      stateFor({ status: 'IN_PROGRESS', nbAgentsAck: 40, nbAgentsFailed: 10 })
    );

    expect(badge(getByTestId)).toHaveTextContent('Upgrading to 9.2.1 · 40 of 100 · 10 failed');
  });

  it('cannot be dismissed while the upgrade runs', () => {
    const { queryByRole } = render(stateFor({ status: 'IN_PROGRESS', nbAgentsAck: 40 }));

    expect(queryByRole('button', { name: 'Dismiss' })).not.toBeInTheDocument();
  });

  it('shows when a scheduled upgrade starts', () => {
    const startTime = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
    const { getByTestId } = render(stateFor({ status: 'IN_PROGRESS', startTime }));

    expect(badge(getByTestId)).toHaveTextContent('Upgrade to 9.2.1 scheduled for');
  });

  it('can be dismissed once the upgrade is complete', () => {
    const { getByTestId, getByRole, onDismiss } = render(
      stateFor({ status: 'COMPLETE', nbAgentsAck: 100 })
    );

    expect(badge(getByTestId)).toHaveTextContent('Upgraded to 9.2.1 · 100 of 100');

    fireEvent.click(getByRole('button', { name: 'Dismiss' }));

    expect(onDismiss).toHaveBeenCalled();
  });

  it('shows the failures of a finished upgrade', () => {
    const { getByTestId, getByRole } = render(
      stateFor({ status: 'COMPLETE', nbAgentsAck: 97, nbAgentsFailed: 3 })
    );

    expect(badge(getByTestId)).toHaveTextContent(
      'Upgrade to 9.2.1 finished · 97 of 100 · 3 failed'
    );
    expect(getByRole('button', { name: 'Dismiss' })).toBeInTheDocument();
  });

  it('opens the agent activity when it is clicked', () => {
    const onViewActivity = jest.fn();
    const { getByRole } = render(stateFor({ status: 'IN_PROGRESS' }), { onViewActivity });

    fireEvent.click(getByRole('button', { name: 'View in agent activity' }));

    expect(onViewActivity).toHaveBeenCalled();
  });

  it('is not clickable when the agent activity cannot be opened', () => {
    const { queryByRole } = render(stateFor({ status: 'IN_PROGRESS' }));

    expect(queryByRole('button', { name: 'View in agent activity' })).not.toBeInTheDocument();
  });

  it('names the group when it is shown away from it', () => {
    const { getByTestId } = render(stateFor({ status: 'COMPLETE', nbAgentsAck: 100 }), {
      showLabel: true,
    });

    expect(badge(getByTestId)).toHaveTextContent('9.1.x: Upgraded to 9.2.1');
  });
});
