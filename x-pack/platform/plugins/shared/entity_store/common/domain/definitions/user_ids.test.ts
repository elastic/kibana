/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getBuiltInEntityDefinition } from './registry';
import { entitySchema } from './entity_schema';
import { getEuidFromObject, getEuidFromObjectForSearch } from '../euid/memory';
import { getEuidEsqlEvaluation } from '../euid/esql';
import { getEuidPainlessEvaluation } from '../euid/painless';

const definition = getBuiltInEntityDefinition('user');

/**
 * Documents from every source the user definition knows, with the ID each made before the vendor
 * accounts were added. The IDs were derived from the ranking and namespace rules of the definition
 * on upstream, and a change to any of them moves a stored entity, so none may change. A mixed-case
 * email stays mixed-case.
 */
const idsBefore: Array<{ name: string; doc: Record<string, unknown>; id: string }> = [
  {
    name: 'Okta snapshot',
    doc: {
      event: { kind: 'asset', module: 'okta' },
      data_stream: { dataset: 'entityanalytics_okta.user' },
      user: { email: 'Avery.Quinn@Example.org', id: '00u1', name: 'avery.quinn' },
    },
    id: 'user:Avery.Quinn@Example.org@okta',
  },
  {
    name: 'Entra ID snapshot',
    doc: {
      event: { kind: 'asset' },
      data_stream: { dataset: 'entityanalytics_entra_id.user' },
      user: { email: 'avery.quinn@example.org', id: 'e-1', name: 'avery' },
    },
    id: 'user:avery.quinn@example.org@entra_id',
  },
  {
    name: 'Active Directory snapshot with no email',
    doc: {
      event: { kind: 'asset' },
      data_stream: { dataset: 'entityanalytics_ad.user' },
      user: { id: 'S-1-5-21-1', name: 'aquinn' },
    },
    id: 'user:S-1-5-21-1@active_directory',
  },
  {
    name: 'Microsoft 365 audit event',
    doc: {
      event: { kind: 'event', module: 'o365' },
      data_stream: { dataset: 'o365.audit' },
      user: { email: 'Avery.Quinn@Example.org', name: 'avery.quinn' },
    },
    id: 'user:Avery.Quinn@Example.org@microsoft_365',
  },
  {
    name: 'AWS audit event, ranked on the IAM ARN',
    doc: {
      event: { kind: 'event' },
      data_stream: { dataset: 'aws.cloudtrail' },
      cloud: { provider: 'aws' },
      user: { entity: { id: 'arn:aws:iam::1:user/aq' }, name: 'aq' },
    },
    id: 'user:arn:aws:iam::1:user/aq@aws',
  },
  {
    name: 'local account on a host',
    doc: {
      event: { kind: 'event' },
      data_stream: { dataset: 'endpoint.events.process' },
      host: { id: 'host-1', name: 'dev-box' },
      user: { name: 'aquinn' },
    },
    id: 'user:aquinn@host-1@local',
  },
  {
    name: 'a source the definition has no namespace for',
    doc: {
      event: { kind: 'event' },
      data_stream: { dataset: 'something.else' },
      user: { email: 'Avery.Quinn@Example.org', name: 'avery.quinn' },
    },
    id: 'user:Avery.Quinn@Example.org@something',
  },
];

describe('user entity IDs', () => {
  it('is still a valid definition', () => {
    expect(entitySchema.safeParse({ ...definition, id: 'user-default' }).success).toBe(true);
  });

  it.each(idsBefore)('keeps the ID of a $name', ({ doc, id }) => {
    expect(getEuidFromObjectForSearch(definition, doc)).toBe(id);
  });

  describe('vendor accounts', () => {
    const claudeCode = (user: Record<string, unknown>) => ({
      event: { kind: 'event' },
      data_stream: { dataset: 'claude_code.events.otel' },
      claude_code: { events: { session: { id: 's-1' } } },
      user,
    });
    const cursorAudit = (user: Record<string, unknown>, outcome: string | null = 'success') => ({
      event: { kind: 'event', dataset: 'cursor.audit', ...(outcome && { outcome }) },
      data_stream: { dataset: 'cursor.audit' },
      user,
    });

    it('lets Claude Code telemetry and the Cursor audit log make the row', () => {
      expect(getEuidFromObject(definition, claudeCode({ email: 'a@example.org' }))).toBe(
        'user:a@example.org@claude_code'
      );
      expect(getEuidFromObject(definition, cursorAudit({ email: 'a@example.org' }))).toBe(
        'user:a@example.org@cursor'
      );
    });

    it('lets a Cursor event create a row only when it succeeded, and an event without an outcome can still find one', () => {
      const failed = cursorAudit({ email: 'a@example.org' }, 'failure');
      // A failure never identifies anyone: the definition's documents filter already says so.
      expect(getEuidFromObject(definition, failed)).toBeUndefined();
      expect(getEuidFromObjectForSearch(definition, failed)).toBeUndefined();
      const noOutcome = cursorAudit({ email: 'a@example.org' }, null);
      expect(getEuidFromObject(definition, noOutcome)).toBeUndefined();
      expect(getEuidFromObjectForSearch(definition, noOutcome)).toBe('user:a@example.org@cursor');
    });

    it('makes no row from a vendor event of another dataset, such as a person acted on', () => {
      const targetOnly = cursorAudit({ target: { email: 'b@example.org' } });
      expect(getEuidFromObject(definition, targetOnly)).toBeUndefined();
      expect(
        getEuidFromObject(definition, {
          ...claudeCode({ email: 'a@example.org' }),
          data_stream: { dataset: 'claude_code.metrics.otel' },
        })
      ).toBeUndefined();
    });

    it('keeps the email as the source spelt it, as every other namespace does', () => {
      expect(getEuidFromObject(definition, claudeCode({ email: 'Chad.Rau@Example.ORG' }))).toBe(
        'user:Chad.Rau@Example.ORG@claude_code'
      );
      expect(
        getEuidFromObjectForSearch(definition, cursorAudit({ email: 'Chad.Rau@Example.ORG' }))
      ).toBe('user:Chad.Rau@Example.ORG@cursor');
    });

    it('makes no row from a document that has no email, and gives it its upstream ID for a lookup', () => {
      const doc = claudeCode({ id: 'abc123' });
      expect(getEuidFromObject(definition, doc)).toBeUndefined();
      expect(getEuidFromObjectForSearch(definition, doc)).toBe('user:abc123@claude_code');
    });

    it('builds the same ID in ES|QL and Painless as in memory, with no lower-casing', () => {
      expect(getEuidEsqlEvaluation(definition, 'entity.id')).not.toContain('TO_LOWER(');
      expect(getEuidPainlessEvaluation(definition)).not.toContain('.toLowerCase()');
    });
  });
});
