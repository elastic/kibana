/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getBuiltInEntityDefinition } from './registry';
import { getEuidFromObject } from '../euid/memory';
import beforeIds from './ai_agent_ids_before.fixture.json';

const definition = getBuiltInEntityDefinition('ai_agent');

const telemetryEvent = (overrides: Record<string, unknown> = {}) => ({
  user: { id: 'install-1', email: 'a@example.com' },
  claude_code: { events: { session: { id: 'session-1' } } },
  ...overrides,
});

describe('ai_agent telemetry branch', () => {
  it('keeps the ID of every agent the generated demo produced before the branch existed', () => {
    const after = beforeIds.map((row) =>
      getEuidFromObject(definition, {
        host: { id: row.hostId },
        user: { name: row.userName },
        process: { ai_agent: { name: row.name, is_descendant: false } },
      })
    );
    expect(beforeIds).toHaveLength(39);
    expect(after).toEqual(beforeIds.map((row) => row.id));
  });

  it('gives a Claude Code telemetry document an ID in its own namespace', () => {
    expect(getEuidFromObject(definition, telemetryEvent())).toBe('ai_agent:install-1@claude_code');
  });

  it('gives no ID to a telemetry document without the install ID or the session ID', () => {
    expect(
      getEuidFromObject(definition, telemetryEvent({ user: { email: 'a@example.com' } }))
    ).toBe(undefined);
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
    ).toBe('ai_agent:claude_code@host-1@ec2-user');
  });
});
