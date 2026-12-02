/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getBuiltInEntityDefinition } from './registry';
import { getEuidFromObject } from '../euid/memory';
import { aiAgentIdsBefore as beforeIds } from './ai_agent_ids_before.fixture';

const definition = getBuiltInEntityDefinition('ai_agent');

const telemetryEvent = (overrides: Record<string, unknown> = {}) => ({
  user: { id: 'install-1', email: 'a@example.com' },
  claude_code: { events: { session: { id: 'session-1' } } },
  ...overrides,
});

describe('ai_agent telemetry branch', () => {
  it('gives every agent the generated demo produced the same ID with the local namespace on the end', () => {
    const after = beforeIds.map((row) =>
      getEuidFromObject(definition, {
        host: { id: row.hostId },
        user: { name: row.userName },
        process: { ai_agent: { name: row.name, is_descendant: false } },
      })
    );
    expect(beforeIds).toHaveLength(39);
    expect(after).toEqual(beforeIds.map((row) => `${row.id}@local`));
  });

  it('gives a Claude Code telemetry document the ID of its account, in its own namespace', () => {
    expect(getEuidFromObject(definition, telemetryEvent())).toBe(
      'ai_agent:a@example.com@claude_code'
    );
  });

  it('gives two installs of one account the same ID', () => {
    const other = telemetryEvent({ user: { id: 'install-2', email: 'a@example.com' } });
    expect(getEuidFromObject(definition, other)).toBe(
      getEuidFromObject(definition, telemetryEvent())
    );
  });

  it('falls back to the install ID when the document has no account email', () => {
    expect(getEuidFromObject(definition, telemetryEvent({ user: { id: 'install-1' } }))).toBe(
      'ai_agent:install-1@claude_code'
    );
  });

  it('gives no ID to a telemetry document without an account or an install ID, or without a session ID', () => {
    expect(getEuidFromObject(definition, telemetryEvent({ user: {} }))).toBe(undefined);
    expect(getEuidFromObject(definition, telemetryEvent({ claude_code: undefined }))).toBe(
      undefined
    );
  });

  it('keeps Defend ID for a document that has the telemetry fields as well', () => {
    expect(
      getEuidFromObject(
        definition,
        telemetryEvent({
          host: { id: 'host-1' },
          user: { id: 'install-1', name: 'ec2-user' },
          process: { ai_agent: { name: 'claude_code', is_descendant: false } },
        })
      )
    ).toBe('ai_agent:claude_code@host-1@ec2-user@local');
  });
});

describe('ai_agent Cursor branch', () => {
  it('gives a Cursor telemetry document the ID of its account', () => {
    expect(
      getEuidFromObject(definition, {
        cursor: { user: { email: 'a@example.com' }, conversation: { id: 'c-1' } },
      })
    ).toBe('ai_agent:a@example.com@cursor');
  });

  it('gives an audit log document the ID of its account, or of its service account', () => {
    const audit = { event: { dataset: 'cursor.audit' } };
    expect(getEuidFromObject(definition, { ...audit, user: { email: 'a@example.com' } })).toBe(
      'ai_agent:a@example.com@cursor'
    );
    expect(
      getEuidFromObject(definition, { ...audit, cursor: { audit: { service_account_id: 'sa-1' } } })
    ).toBe('ai_agent:sa-1@cursor');
  });

  it('gives no ID to an email-bearing document from another dataset', () => {
    expect(
      getEuidFromObject(definition, {
        event: { dataset: 'okta.system' },
        user: { email: 'a@example.com' },
      })
    ).toBe(undefined);
  });

  describe('Defend events that carry the account email', () => {
    const defendEvent = (aiAgent: Record<string, unknown>, user = 'ec2-user') => ({
      host: { id: 'host-1' },
      user: { name: user },
      process: { ai_agent: { name: 'claude_code', ...aiAgent } },
    });

    it('gives an own event and a child event the same account ID, whatever OS user a child runs as', () => {
      const email = 'a@example.com';
      const own = getEuidFromObject(definition, defendEvent({ is_descendant: false, email }));
      const child = getEuidFromObject(
        definition,
        defendEvent({ is_descendant: true, email }, 'root')
      );
      expect(own).toBe('ai_agent:a@example.com@claude_code');
      expect(child).toBe(own);
    });

    it('gives that ID to the telemetry row of the same account', () => {
      expect(
        getEuidFromObject(definition, defendEvent({ is_descendant: true, email: 'a@example.com' }))
      ).toBe(getEuidFromObject(definition, telemetryEvent()));
    });

    it('keeps the install ID for an own event with no email, and drops a child with no email', () => {
      expect(getEuidFromObject(definition, defendEvent({ is_descendant: false }))).toBe(
        'ai_agent:claude_code@host-1@ec2-user@local'
      );
      expect(
        getEuidFromObject(definition, defendEvent({ is_descendant: true }, 'root'))
      ).toBeUndefined();
    });
  });
});
