/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { parseDocument } from 'yaml';
import { isOwnerMode, isPersistedOwnerMode, readRunAs } from './run_as_access';

describe('run_as_access', () => {
  describe('readRunAs / isOwnerMode / isPersistedOwnerMode', () => {
    const aliasedOwnerYaml = [
      'name: Aliased owner',
      'x-mode: &owner_mode owner',
      'settings:',
      '  run_as: *owner_mode',
    ].join('\n');

    it('resolves YAML aliases in settings.run_as', () => {
      expect(readRunAs(parseDocument(aliasedOwnerYaml))).toBe('owner');
      expect(isOwnerMode(aliasedOwnerYaml)).toBe(true);
    });

    it('prefers workflow.definition.settings.run_as over raw YAML for persisted workflows', () => {
      expect(
        isPersistedOwnerMode({
          yaml: 'name: test\n',
          definition: {
            name: 'test',
            enabled: true,
            version: '1',
            triggers: [{ type: 'manual' }],
            steps: [],
            settings: { run_as: 'owner' },
          },
        })
      ).toBe(true);

      expect(
        isPersistedOwnerMode({
          yaml: aliasedOwnerYaml,
          definition: null,
        })
      ).toBe(true);
    });
  });
});
