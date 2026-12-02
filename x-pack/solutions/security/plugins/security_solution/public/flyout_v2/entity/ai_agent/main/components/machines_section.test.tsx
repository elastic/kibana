/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import { TestProviders } from '../../../../../common/mock';
import type { AgentSession } from '../../../../../entity_analytics/components/ai_security/activity/types';
import { MachinesSection, toMachines } from './machines_section';
import { AI_AGENT_TEST_IDS } from '../test_ids';

const session = (id: string, start: string, host?: { id: string; name: string; user: string }) =>
  ({
    id,
    start,
    summary: {
      sources: [],
      agentName: 'claude_code',
      hostId: host?.id,
      hostName: host?.name,
      userName: host?.user,
      prompts: 0,
      toolCalls: 0,
      commands: 0,
      commandNames: [],
    },
  } as unknown as AgentSession);

describe('toMachines', () => {
  it('groups sessions by machine, with the OS users, the session count and the newest', () => {
    expect(
      toMachines([
        session('a', '2026-12-01T10:00:00.000Z', { id: 'h1', name: 'laptop', user: 'avery' }),
        session('b', '2026-12-02T10:00:00.000Z', { id: 'h1', name: 'laptop', user: 'root' }),
        session('c', '2026-11-30T10:00:00.000Z', { id: 'h2', name: 'build-box', user: 'ci' }),
        session('d', '2026-12-02T11:00:00.000Z'),
      ])
    ).toEqual([
      {
        key: 'h1',
        name: 'laptop',
        userNames: ['avery', 'root'],
        sessions: 2,
        last: '2026-12-02T10:00:00.000Z',
      },
      {
        key: 'h2',
        name: 'build-box',
        userNames: ['ci'],
        sessions: 1,
        last: '2026-11-30T10:00:00.000Z',
      },
    ]);
  });
});

describe('MachinesSection', () => {
  const renderSection = (props: React.ComponentProps<typeof MachinesSection>) =>
    render(
      <TestProviders>
        <MachinesSection {...props} />
      </TestProviders>
    );

  it('lists the machines', () => {
    renderSection({
      state: 'ready',
      sessions: [
        session('a', '2026-12-01T10:00:00.000Z', { id: 'h1', name: 'laptop', user: 'avery' }),
      ],
    });
    expect(screen.getByTestId(`${AI_AGENT_TEST_IDS.machines}Panel`)).toHaveTextContent('laptop');
  });

  it('says that Elastic Defend gives the machine where only telemetry saw the sessions', () => {
    renderSection({ state: 'ready', sessions: [session('d', '2026-12-02T11:00:00.000Z')] });
    expect(screen.getByTestId(AI_AGENT_TEST_IDS.machinesState)).toHaveTextContent(
      'Elastic Defend does.'
    );
  });

  it('says why when sessions are off, loading or failed', () => {
    renderSection({ state: 'error' });
    expect(screen.getByTestId(AI_AGENT_TEST_IDS.machinesState)).toHaveTextContent(
      "The sessions couldn't be read."
    );
  });
});
