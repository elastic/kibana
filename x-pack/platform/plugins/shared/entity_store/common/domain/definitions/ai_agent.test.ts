/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getBuiltInEntityDefinition } from './registry';
import { entitySchema } from './entity_schema';
import { getEuidFromObject } from '../euid/memory';
import { getEuidEsqlDocumentsContainsIdFilter } from '../euid/esql';
import { applyWhenConditionTrueSetFields, resolveFieldValueSchema } from '../euid/commons';

const definition = getBuiltInEntityDefinition('ai_agent');

const agentEvent = (aiAgent: Record<string, unknown>, overrides: Record<string, unknown> = {}) => ({
  host: { id: 'host-1', name: 'dev-box' },
  user: { name: 'ec2-user' },
  process: { ai_agent: aiAgent },
  ...overrides,
});

describe('ai_agent entity definition', () => {
  it('is a valid definition', () => {
    expect(entitySchema.safeParse({ ...definition, id: 'ai_agent-default' }).success).toBe(true);
  });

  it('identifies one install per agent name, host and OS user', () => {
    expect(
      getEuidFromObject(definition, agentEvent({ name: 'claude_code', is_descendant: false }))
    ).toBe('ai_agent:claude_code@host-1@ec2-user@local');
  });

  it('gives an own event with the signed-in email the ID of the account, and one without it the install', () => {
    const signedIn = agentEvent({
      name: 'claude_code',
      is_descendant: false,
      email: 'a@example.com',
    });
    const other = agentEvent({ name: 'claude_code', is_descendant: false, email: 'b@example.com' });
    expect(getEuidFromObject(definition, signedIn)).toBe('ai_agent:a@example.com@claude_code');
    expect(getEuidFromObject(definition, other)).toBe('ai_agent:b@example.com@claude_code');
    expect(
      getEuidFromObject(definition, agentEvent({ name: 'claude_code', is_descendant: false }))
    ).toBe('ai_agent:claude_code@host-1@ec2-user@local');
  });

  it('lower-cases the email, so one account is one agent however its address is spelt', () => {
    const mixed = agentEvent({
      name: 'claude_code',
      is_descendant: false,
      email: 'Chad.Rau@Example.ORG',
    });
    expect(getEuidFromObject(definition, mixed)).toBe('ai_agent:chad.rau@example.org@claude_code');
    expect(
      getEuidFromObject(definition, {
        data_stream: { dataset: 'claude_code.events.otel' },
        claude_code: { events: { session: { id: 's' } } },
        user: { email: 'Chad.Rau@Example.ORG' },
      })
    ).toBe('ai_agent:chad.rau@example.org@claude_code');
    expect(
      getEuidFromObject(definition, {
        event: { dataset: 'cursor.audit' },
        user: { email: 'Chad.Rau@Example.ORG' },
      })
    ).toBe('ai_agent:chad.rau@example.org@cursor');
  });

  it.each([
    ['boolean', false],
    ['string', 'false'],
  ])('admits the agent own events with a %s flag', (_, isDescendant) => {
    expect(
      getEuidFromObject(definition, agentEvent({ name: 'cursor', is_descendant: isDescendant }))
    ).toBe('ai_agent:cursor@host-1@ec2-user@local');
  });

  it.each([
    ['boolean', true],
    ['string', 'true'],
  ])("doesn't admit descendants with a %s flag", (_, isDescendant) => {
    expect(
      getEuidFromObject(definition, agentEvent({ name: 'cursor', is_descendant: isDescendant }))
    ).toBeUndefined();
  });

  it('admits events without is_descendant', () => {
    expect(getEuidFromObject(definition, agentEvent({ name: 'cursor' }))).toBe(
      'ai_agent:cursor@host-1@ec2-user@local'
    );
  });

  it("doesn't admit descendants, so a sudo child can't mint a root agent", () => {
    expect(
      getEuidFromObject(
        definition,
        agentEvent({ name: 'claude_code', is_descendant: true }, { user: { name: 'root' } })
      )
    ).toBeUndefined();
  });

  it.each([
    ['agent name', agentEvent({ is_descendant: false })],
    ['host.id', agentEvent({ name: 'claude_code' }, { host: { name: 'dev-box' } })],
    ['user.name', agentEvent({ name: 'claude_code' }, { user: {} })],
  ])('needs %s', (_, doc) => {
    expect(getEuidFromObject(definition, doc)).toBeUndefined();
  });

  it('admits a descendant only when it carries the account email, in ES|QL', () => {
    expect(getEuidEsqlDocumentsContainsIdFilter(definition)).toMatchSnapshot();
  });

  it('writes the host EUID to depends_on of an install and the email to acts_on_behalf_of before STATS', () => {
    const doc = agentEvent({ name: 'claude_code' });
    const signedIn = agentEvent({ name: 'claude_code', email: 'a@example.com' });
    applyWhenConditionTrueSetFields(
      signedIn,
      definition.extraction.whenConditionTrueSetFieldsPreAgg ?? []
    );
    expect(
      resolveFieldValueSchema(signedIn, {
        source: 'entity.relationships.acts_on_behalf_of.user.email',
      })
    ).toBe('a@example.com');
    expect(
      resolveFieldValueSchema(signedIn, { source: 'entity.relationships.depends_on.entity.id' })
    ).toBeUndefined();
    applyWhenConditionTrueSetFields(
      doc,
      definition.extraction.whenConditionTrueSetFieldsPreAgg ?? []
    );
    expect(
      resolveFieldValueSchema(doc, { source: 'entity.relationships.depends_on.entity.id' })
    ).toBe('host:host-1');
    expect(getEuidFromObject(getBuiltInEntityDefinition('host'), doc)).toBe('host:host-1');
  });
});

describe('composition prefix', () => {
  it('puts the literal before the joined fields', () => {
    expect(
      resolveFieldValueSchema(
        { a: 'x', b: 'y' },
        { composition: { prefix: 'p:', fields: ['a', 'b'], sep: '@' } }
      )
    ).toBe('p:x@y');
  });

  it('is undefined when a field is missing', () => {
    expect(
      resolveFieldValueSchema(
        { a: 'x' },
        { composition: { prefix: 'p:', fields: ['a', 'b'], sep: '@' } }
      )
    ).toBeUndefined();
  });
});
