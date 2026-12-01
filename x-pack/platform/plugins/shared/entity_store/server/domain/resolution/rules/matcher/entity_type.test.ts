/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { buildCandidateValuesQuery } from './query';
import { selectTarget } from '../../target_selection';
import { canonicalDefinitionKey } from '../custom/match_spec';

const spec = {
  namespaces: ['local'],
  matchValueExpression: 'user.email',
  declineSameNamespaceDuplicates: false,
};

describe('resolution rules over agent rows', () => {
  it('filters on the rule entity type, and on user when none is given', () => {
    expect(buildCandidateValuesQuery({ index: 'i', spec })).toContain(
      'entity.EngineMetadata.Type == "user"'
    );
    expect(
      buildCandidateValuesQuery({ index: 'i', spec: { ...spec, entityType: 'ai_agent' } })
    ).toContain('entity.EngineMetadata.Type == "ai_agent"');
  });

  it('prefers the row of a tool and an account as the target', () => {
    const install = { entityId: 'ai_agent:claude_code@a@b', namespace: 'local' };
    const account = { entityId: 'ai_agent:z@example.org@claude_code', namespace: 'claude_code' };
    expect(selectTarget([install, account])).toBe(account);
  });

  it('leaves the fingerprint of a user rule as it was', () => {
    const definition = {
      namespaces: ['a'],
      match_value: 'x',
      decline_same_namespace_duplicates: true,
    };
    expect(canonicalDefinitionKey(definition)).toBe(
      canonicalDefinitionKey({ ...definition, entity_type: 'user' })
    );
    expect(canonicalDefinitionKey(definition)).not.toBe(
      canonicalDefinitionKey({ ...definition, entity_type: 'ai_agent' })
    );
  });
});
