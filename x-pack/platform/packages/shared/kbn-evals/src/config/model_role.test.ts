/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getModelRoleConnectorId } from './model_role';

describe('getModelRoleConnectorId', () => {
  const original = { ...process.env };

  afterEach(() => {
    process.env = { ...original };
  });

  it('reads EVAL_MODEL_<ROLE> for a role', () => {
    process.env.EVAL_MODEL_DREAMING = 'eis-anthropic-claude-4-5-haiku';

    expect(getModelRoleConnectorId('dreaming')).toBe('eis-anthropic-claude-4-5-haiku');
  });

  it('maps dashes in the role to underscores', () => {
    process.env.EVAL_MODEL_QUERY_REWRITE = 'eis-x';

    expect(getModelRoleConnectorId('query-rewrite')).toBe('eis-x');
  });

  it('returns undefined when the role is unset or blank', () => {
    process.env.EVAL_MODEL_BLANK = '  ';

    expect(getModelRoleConnectorId('dreaming')).toBeUndefined();
    expect(getModelRoleConnectorId('blank')).toBeUndefined();
  });
});
