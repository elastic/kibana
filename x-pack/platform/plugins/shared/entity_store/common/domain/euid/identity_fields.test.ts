/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EntityType } from '../definitions/entity_schema';
import { getBuiltInEntityDefinition } from '../definitions/registry';
import { getEuidFromObject, getEuidFromObjectForSearch } from './memory';
import {
  getEuidSourceFields,
  getEuidNamespaceSourceFields,
  getEuidNamespaceSourcePrefix,
} from './identity_fields';

describe('getEuidSourceFields', () => {
  it('returns expected host identity invariants deduplicated', () => {
    const result = getEuidSourceFields(getBuiltInEntityDefinition(EntityType.enum.host));

    expect(result.requiresOneOf).toEqual(result.identitySourceFields);
    expect(result.requiresOneOf).toEqual(
      expect.arrayContaining(['host.id', 'host.name', 'host.hostname'])
    );
    expect(result.identitySourceFields).toHaveLength(new Set(result.identitySourceFields).size);
  });

  it('excludes fieldEvaluation destinations (entity.namespace, entity.confidence) for user', () => {
    const result = getEuidSourceFields(getBuiltInEntityDefinition(EntityType.enum.user));

    expect(result.identitySourceFields).not.toContain('entity.namespace');
    expect(result.identitySourceFields).not.toContain('entity.confidence');
    expect(result.identitySourceFields).toEqual(
      expect.arrayContaining(['user.email', 'user.id', 'user.name', 'user.domain', 'host.id'])
    );
    expect(result.requiresOneOf).toEqual(result.identitySourceFields);
  });

  it('includes user.entity.id for user (ranked first for cloud.provider aws)', () => {
    const result = getEuidSourceFields(getBuiltInEntityDefinition(EntityType.enum.user));

    expect(result.identitySourceFields).toContain('user.entity.id');
    expect(result.identitySourceFields).not.toContain('cloud.provider');
  });
});

describe('getEuidNamespaceSourceFields', () => {
  it('splits the user namespace sources by how each is matched', () => {
    const result = getEuidNamespaceSourceFields(getBuiltInEntityDefinition(EntityType.enum.user));

    // `event.module` is declared as a plain `{ field }` source, so it is compared with a term;
    // `data_stream.dataset` is `{ firstChunkOfField, splitBy }`, so it needs a prefix.
    expect(result.exactMatchFields).toContain('event.module');
    expect(result.prefixMatchFields).toContain('data_stream.dataset');
    expect(result.exactMatchFields).not.toContain('data_stream.dataset');
    expect(result.prefixMatchFields).not.toContain('event.module');
  });

  it('returns nothing for a single-field identity, which has no field evaluations', () => {
    expect(
      getEuidNamespaceSourceFields(getBuiltInEntityDefinition(EntityType.enum.generic))
    ).toEqual({
      exactMatchFields: [],
      prefixMatchFields: [],
    });
  });
});

describe('getEuidNamespaceSourcePrefix', () => {
  it('reduces a prefix-matched value to the chunk before its delimiter', () => {
    expect(
      getEuidNamespaceSourcePrefix(
        getBuiltInEntityDefinition(EntityType.enum.user),
        'data_stream.dataset',
        'okta.system'
      )
    ).toBe('okta');
    expect(
      getEuidNamespaceSourcePrefix(
        getBuiltInEntityDefinition(EntityType.enum.user),
        'data_stream.dataset',
        'gcp.audit'
      )
    ).toBe('gcp');
    expect(
      getEuidNamespaceSourcePrefix(
        getBuiltInEntityDefinition(EntityType.enum.user),
        'data_stream.dataset',
        'entityanalytics_okta.user'
      )
    ).toBe('entityanalytics_okta');
  });

  it('does not merely strip a string prefix, so near-miss namespaces stay distinct', () => {
    // The reason callers must not use `value.startsWith(prefix)`: both of these start with `okta`
    // and `gcp` respectively, but each belongs to its own namespace.
    expect(
      getEuidNamespaceSourcePrefix(
        getBuiltInEntityDefinition(EntityType.enum.user),
        'data_stream.dataset',
        'okta_legacy.system'
      )
    ).toBe('okta_legacy');
    expect(
      getEuidNamespaceSourcePrefix(
        getBuiltInEntityDefinition(EntityType.enum.user),
        'data_stream.dataset',
        'gcp_beta.audit'
      )
    ).toBe('gcp_beta');
  });

  it('returns the whole value when it contains no delimiter', () => {
    expect(
      getEuidNamespaceSourcePrefix(
        getBuiltInEntityDefinition(EntityType.enum.user),
        'data_stream.dataset',
        'okta'
      )
    ).toBe('okta');
  });

  it('returns undefined for a field that is not a prefix-matched source', () => {
    // `event.module` is an exact-match source, so no prefix can be derived from it.
    expect(
      getEuidNamespaceSourcePrefix(
        getBuiltInEntityDefinition(EntityType.enum.user),
        'event.module',
        'okta'
      )
    ).toBeUndefined();
    // And a field the definition never mentions.
    expect(
      getEuidNamespaceSourcePrefix(
        getBuiltInEntityDefinition(EntityType.enum.user),
        'user.email',
        'alice@example.com'
      )
    ).toBeUndefined();
  });

  it('returns undefined for a single-field identity, which declares no namespace sources', () => {
    expect(
      getEuidNamespaceSourcePrefix(
        getBuiltInEntityDefinition(EntityType.enum.generic),
        'data_stream.dataset',
        'okta.system'
      )
    ).toBeUndefined();
  });
});

describe('getEuidSourceFields evaluationSourceFields', () => {
  it('is empty for a single-field identity', () => {
    expect(
      getEuidSourceFields(getBuiltInEntityDefinition(EntityType.enum.service))
        .evaluationSourceFields
    ).toEqual([]);
  });

  it('holds the fields of conditions, evaluations and gates, apart from the identity fields', () => {
    const { identitySourceFields, evaluationSourceFields } = getEuidSourceFields(
      getBuiltInEntityDefinition(EntityType.enum.user)
    );

    expect(evaluationSourceFields).toEqual(
      expect.arrayContaining([
        'event.module',
        'data_stream.dataset',
        'event.kind',
        'event.outcome',
        'cloud.provider',
      ])
    );
    expect(evaluationSourceFields).not.toContain('entity.namespace');
    expect(evaluationSourceFields.filter((field) => identitySourceFields.includes(field))).toEqual(
      []
    );
    expect(evaluationSourceFields).toHaveLength(new Set(evaluationSourceFields).size);
  });

  const docs: Record<string, Array<Record<string, unknown>>> = {
    host: [
      { 'host.id': 'h1', 'host.name': 'n1', 'host.hostname': 'hn1', 'os.name': 'x' },
      { 'host.name': 'n1', 'host.hostname': 'hn1' },
      { 'host.hostname': 'hn1' },
    ],
    user: [
      { 'user.name': 'alice', 'host.id': 'h1', 'host.name': 'n1', 'event.module': 'system' },
      {
        'user.name': 'alice',
        'user.domain': 'corp',
        'event.module': 'okta',
        'event.kind': 'event',
      },
      { 'user.email': 'a@b.c', 'user.id': 'u1', 'data_stream.dataset': 'okta.system' },
      { 'user.name': 'alice', 'event.kind': 'asset', 'event.module': 'entityanalytics_okta' },
      {
        'user.entity.id': 'arn:aws:iam::1:user/a',
        'user.name': 'alice',
        'cloud.provider': 'aws',
        'event.module': 'aws',
        'event.outcome': 'failure',
        message: 'noise',
      },
      { 'user.name': 'Administrator', 'host.id': 'h2', 'data_stream.dataset': 'windows.security' },
    ],
    service: [{ 'service.name': 'svc', 'host.id': 'h1' }],
    generic: [{ 'entity.id': 'e1', 'host.id': 'h1' }],
  };

  describe.each(Object.keys(docs))('for %s', (type) => {
    const definition = getBuiltInEntityDefinition(type as typeof EntityType.enum.host);
    const { identitySourceFields, evaluationSourceFields } = getEuidSourceFields(definition);
    const fields = [...identitySourceFields, ...evaluationSourceFields];
    const trim = (doc: Record<string, unknown>) =>
      Object.fromEntries(Object.entries(doc).filter(([field]) => fields.includes(field)));

    it.each(docs[type].map((doc, index) => [index, doc] as const))(
      'gives the same EUID from a document trimmed to those fields (doc %i)',
      (_index, doc) => {
        expect(getEuidFromObjectForSearch(definition, trim(doc))).toEqual(
          getEuidFromObjectForSearch(definition, doc)
        );
        expect(getEuidFromObject(definition, trim(doc))).toEqual(
          getEuidFromObject(definition, doc)
        );
      }
    );
  });
});
