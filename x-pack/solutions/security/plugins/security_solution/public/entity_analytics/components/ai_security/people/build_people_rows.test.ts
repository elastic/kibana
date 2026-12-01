/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  mockActivityProfile,
  mockInventoryRow as agent,
  mockPerson,
} from '../components/test_utils';
import { buildPeopleRows, filterPeopleBySearch } from './build_people_rows';
import type { PersonUserRow } from './types';

const userRow = (overrides: Partial<PersonUserRow> & { entityId: string }): PersonUserRow => ({
  emails: [],
  resolvedTo: [],
  watchlistIds: [],
  ...overrides,
});

const OKTA = 'user:avery.quinn@example.com@okta';
const ENTRA = 'user:avery.quinn@example.com@entra_id';

const avery = userRow({
  entityId: OKTA,
  name: 'Avery Quinn',
  emails: ['avery.quinn@example.com'],
  watchlistIds: ['departing'],
  riskScore: 61,
});

describe('buildPeopleRows', () => {
  it('joins Claude Code telemetry to the stored user row by email, without case', () => {
    const [row, ...rest] = buildPeopleRows({
      agents: [],
      claudeCode: [
        {
          email: 'avery.quinn@example.com',
          sessions: 12,
          prompts: 40,
          lastActive: '2026-12-01T09:00:00.000Z',
        },
      ],
      cursorAudit: [],
      userRows: [{ ...avery, emails: ['Avery.Quinn@example.com'] }],
    });
    expect(rest).toHaveLength(0);
    expect(row).toMatchObject({
      key: OKTA,
      entityId: OKTA,
      name: 'Avery Quinn',
      tools: [{ name: 'claude_code', sources: ['telemetry'] }],
      telemetrySessions: 12,
      agentCount: 0,
      watchlistIds: ['departing'],
      riskScore: 61,
    });
  });

  it('keeps an account no user row carries, without store facts', () => {
    const [row] = buildPeopleRows({
      agents: [],
      claudeCode: [{ email: 'contractor@example.net', sessions: 2, prompts: 3 }],
      cursorAudit: [],
      userRows: [],
    });
    expect(row).toMatchObject({
      key: 'email:contractor@example.net',
      name: 'contractor@example.net',
      telemetrySessions: 2,
      watchlistIds: [],
    });
    expect(row.entityId).toBeUndefined();
    expect(row.riskScore).toBeUndefined();
  });

  it('shows a Cursor audit log account as a Cursor user with no sessions', () => {
    const [row] = buildPeopleRows({
      agents: [],
      claudeCode: [],
      cursorAudit: [
        { email: 'avery.quinn@example.com', events: 4, lastActive: '2026-11-30T08:00:00.000Z' },
      ],
      userRows: [avery],
    });
    expect(row.tools).toEqual([{ name: 'cursor', sources: ['audit_log'] }]);
    expect(row.telemetrySessions).toBeUndefined();
    expect(row.lastActive).toBe('2026-11-30T08:00:00.000Z');
  });

  it('puts one person on one row across telemetry, the audit log and their agents', () => {
    const person = mockPerson({ entityId: OKTA, name: 'Avery Quinn' });
    const rows = buildPeopleRows({
      agents: [
        agent({
          entityId: 'ai_agent:claude_code@ci@ec2-user',
          lastSeen: '2026-12-01T10:00:00.000Z',
          accounts: [{ person, emails: ['avery.quinn@example.com'] }],
          activityProfile: mockActivityProfile({ sessions: 30 }),
        }),
        agent({
          entityId: 'ai_agent:cursor@laptop@aquinn',
          agentName: 'cursor',
          lastSeen: '2026-11-20T10:00:00.000Z',
          accounts: [{ person, emails: ['avery.quinn@example.com'] }],
          activityProfile: mockActivityProfile({ sessions: 4 }),
        }),
      ],
      claudeCode: [
        {
          email: 'avery.quinn@example.com',
          sessions: 31,
          prompts: 35,
          lastActive: '2026-12-01T09:59:00.000Z',
        },
      ],
      cursorAudit: [{ email: 'avery.quinn@example.com', events: 1 }],
      userRows: [avery],
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      key: OKTA,
      tools: [
        { name: 'claude_code', sources: ['telemetry', 'agent'] },
        { name: 'cursor', sources: ['audit_log', 'agent'] },
      ],
      telemetrySessions: 31,
      agentCount: 2,
      agentSessions: 34,
      lastActive: '2026-12-01T10:00:00.000Z',
    });
  });

  it('follows entity resolution, so two IdP rows are one person', () => {
    const rows = buildPeopleRows({
      agents: [],
      claudeCode: [{ email: 'avery.quinn@example.com', sessions: 1, prompts: 1 }],
      cursorAudit: [],
      userRows: [
        avery,
        userRow({
          entityId: ENTRA,
          emails: ['avery.quinn@example.com'],
          resolvedTo: [OKTA],
          watchlistIds: ['privileged'],
        }),
      ],
    });
    expect(rows).toHaveLength(1);
    expect(rows[0].key).toBe(OKTA);
    expect(rows[0].watchlistIds).toEqual(['departing', 'privileged']);
  });

  it('gives an agent with an unresolved email its own row, keyed by the email', () => {
    const [row] = buildPeopleRows({
      agents: [
        agent({
          entityId: 'ai_agent:cursor@mac@kim',
          agentName: 'cursor',
          accounts: [{ emails: ['Kim@personal.example'] }],
        }),
      ],
      claudeCode: [],
      cursorAudit: [],
      userRows: [],
    });
    expect(row).toMatchObject({
      key: 'email:kim@personal.example',
      agentCount: 1,
      tools: [{ name: 'cursor', sources: ['agent'] }],
    });
  });
});

describe('filterPeopleBySearch', () => {
  it('matches every word against name, emails and tools', () => {
    const rows = buildPeopleRows({
      agents: [],
      claudeCode: [
        { email: 'avery.quinn@example.com', sessions: 1, prompts: 1 },
        { email: 'jordan.blake@example.com', sessions: 1, prompts: 1 },
      ],
      cursorAudit: [{ email: 'jordan.blake@example.com', events: 1 }],
      userRows: [avery],
    });
    expect(filterPeopleBySearch(rows, 'avery claude').map((row) => row.key)).toEqual([OKTA]);
    expect(filterPeopleBySearch(rows, 'cursor').map((row) => row.key)).toEqual([
      'email:jordan.blake@example.com',
    ]);
    expect(filterPeopleBySearch(rows, '')).toHaveLength(2);
  });
});
