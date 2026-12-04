/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { allowedExperimentalValues } from '../../../../../common/experimental_features';
import { isRuleMigrationChatCreateEnabled } from './chat_create';

describe('isRuleMigrationChatCreateEnabled', () => {
  it('should enable chat create when the agent-builder flag and both vendor imports are on', () => {
    expect(isRuleMigrationChatCreateEnabled({ ...allowedExperimentalValues })).toBe(true);
  });

  it('should disable chat create when the QRadar import is off', () => {
    expect(
      isRuleMigrationChatCreateEnabled({
        ...allowedExperimentalValues,
        qradarRulesMigration: false,
      })
    ).toBe(false);
  });

  it('should disable chat create when the Sentinel import is off', () => {
    expect(
      isRuleMigrationChatCreateEnabled({
        ...allowedExperimentalValues,
        sentinelRulesMigration: false,
      })
    ).toBe(false);
  });

  it('should disable chat create when the agent-builder flag is off', () => {
    expect(
      isRuleMigrationChatCreateEnabled({
        ...allowedExperimentalValues,
        siemRuleMigrationsAgentBuilderEnabled: false,
      })
    ).toBe(false);
  });
});
