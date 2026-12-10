/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { computeDefinitionBinding } from './definition_binding';

describe('computeDefinitionBinding', () => {
  describe('for a workflow that is not managed', () => {
    it('is stable for the same yaml', () => {
      expect(computeDefinitionBinding({ yaml: 'name: a\nsteps: []' })).toBe(
        computeDefinitionBinding({ yaml: 'name: a\nsteps: []' })
      );
    });

    it('changes when any character of the yaml changes', () => {
      expect(computeDefinitionBinding({ yaml: 'name: a' })).not.toBe(
        computeDefinitionBinding({ yaml: 'name: b' })
      );
      expect(computeDefinitionBinding({ yaml: 'name: a' })).not.toBe(
        computeDefinitionBinding({ yaml: 'name: a ' })
      );
    });

    it('is a fixed-length hex digest', () => {
      expect(computeDefinitionBinding({ yaml: '' })).toMatch(/^[0-9a-f]{64}$/);
    });

    it('ignores the managed inputs', () => {
      expect(
        computeDefinitionBinding({
          yaml: 'name: a',
          managed: false,
          originManagedWorkflowId: 'origin',
          managedTemplateValues: { recipient: 'World' },
        })
      ).toBe(computeDefinitionBinding({ yaml: 'name: a' }));
    });
  });

  describe('for a managed workflow', () => {
    const managed = {
      managed: true,
      originManagedWorkflowId: 'origin',
      managedTemplateValues: { recipient: 'World', enabled: true },
    };

    it('does not change when registered code upgrades the yaml', () => {
      expect(computeDefinitionBinding({ ...managed, yaml: 'name: v1' })).toBe(
        computeDefinitionBinding({ ...managed, yaml: 'name: v2' })
      );
    });

    it('changes when a template value changes', () => {
      expect(computeDefinitionBinding({ ...managed, yaml: 'name: a' })).not.toBe(
        computeDefinitionBinding({
          ...managed,
          managedTemplateValues: { recipient: 'Someone else', enabled: true },
          yaml: 'name: a',
        })
      );
    });

    it('does not depend on the order of the template values', () => {
      expect(computeDefinitionBinding({ ...managed, yaml: 'name: a' })).toBe(
        computeDefinitionBinding({
          ...managed,
          managedTemplateValues: { enabled: true, recipient: 'World' },
          yaml: 'name: a',
        })
      );
    });

    it('changes with the workflow the managed definition comes from', () => {
      expect(computeDefinitionBinding({ ...managed, yaml: 'name: a' })).not.toBe(
        computeDefinitionBinding({ ...managed, originManagedWorkflowId: 'other', yaml: 'name: a' })
      );
    });

    it('treats missing and null template values alike', () => {
      expect(
        computeDefinitionBinding({
          managed: true,
          originManagedWorkflowId: 'origin',
          yaml: 'name: a',
        })
      ).toBe(
        computeDefinitionBinding({
          managed: true,
          originManagedWorkflowId: 'origin',
          managedTemplateValues: null,
          yaml: 'name: a',
        })
      );
    });

    it('is not the hash of the yaml, even for the same text', () => {
      expect(computeDefinitionBinding({ ...managed, yaml: 'name: a' })).not.toBe(
        computeDefinitionBinding({ yaml: 'name: a' })
      );
    });
  });
});
