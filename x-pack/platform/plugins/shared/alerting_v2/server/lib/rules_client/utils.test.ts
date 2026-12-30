/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  CreateRuleData,
  RuleChangeHistorySnapshot,
  UpdateRuleData,
} from '@kbn/alerting-v2-schemas';
import { TaskStatus } from '@kbn/task-manager-plugin/server';
import {
  putRuleDataSchema,
  ROUTING_TAGS_SIGNAL_RULE_MESSAGE,
  ruleResponseSchema,
} from '@kbn/alerting-v2-schemas';
import { createRuleSoAttributes } from '../test_utils';
import type { RotationCandidate } from './types';
import {
  transformCreateRuleBodyToRuleSoAttributes,
  transformRuleSoAttributesToRuleApiResponse,
  buildUpdateRuleAttributes,
  assertImmutableUnchanged,
  validateMergedRuleAttributes,
  pickImmutable,
  bulkErrorCodeForStatus,
  toBulkError,
  groupCandidatesByInterval,
  isTaskMidRun,
  ruleDisabledError,
  ruleRunningError,
  rotationFailedError,
  ruleSnapshotFieldsSchema,
  toRestoreRuleData,
} from './utils';

const serverFields = {
  enabled: true,
  createdBy: { profile_uid: 'user-1' },
  createdAt: '2025-01-01T00:00:00.000Z',
  updatedBy: { profile_uid: 'user-1' },
  updatedAt: '2025-01-01T00:00:00.000Z',
  version: 1,
};

const baseCreateData: CreateRuleData = {
  kind: 'alert',
  metadata: { name: 'test-rule' },
  time_field: '@timestamp',
  schedule: { every: '5m' },
  query: { base: 'FROM logs-* | LIMIT 1' },
  recovery: { strategy: 'no_breach' },
  no_data: { strategy: 'ignore' },
};

const createRuleSoAttributesWithArtifacts = () =>
  createRuleSoAttributes({
    artifacts: [
      { id: 'runbook-1', type: 'runbook', data: { content: 'steps' } },
      { id: 'dashboard-1', type: 'dashboard', data: { dashboard_id: 'dash-1' } },
    ],
  });

describe('utils', () => {
  describe('transformCreateRuleBodyToRuleSoAttributes', () => {
    it('maps description into saved object attributes', () => {
      const data: CreateRuleData = {
        ...baseCreateData,
        metadata: { name: 'rule-with-desc', description: 'My rule description' },
      };

      const result = transformCreateRuleBodyToRuleSoAttributes(data, serverFields);

      expect(result.metadata.description).toBe('My rule description');
    });

    it('sets description to undefined when not provided', () => {
      const result = transformCreateRuleBodyToRuleSoAttributes(baseCreateData, serverFields);

      expect(result.metadata.description).toBeUndefined();
    });

    it('maps metadata.builder.type to metadata.builder_type in SO attributes', () => {
      const data: CreateRuleData = {
        ...baseCreateData,
        metadata: { name: 'test-rule', builder: { type: 'threshold' } },
      };

      const result = transformCreateRuleBodyToRuleSoAttributes(data, serverFields);

      expect(result.metadata.builder_type).toBe('threshold');
    });

    it('maps routing tags into saved object attributes', () => {
      const data: CreateRuleData = {
        ...baseCreateData,
        metadata: { name: 'test-rule', routing_tags: ['sre'] },
      };

      const result = transformCreateRuleBodyToRuleSoAttributes(data, serverFields);

      expect(result.metadata.routing_tags).toEqual(['sre']);
    });

    it('stores the reason template at the top level', () => {
      const result = transformCreateRuleBodyToRuleSoAttributes(
        {
          ...baseCreateData,
          reason: { template: 'CPU on {{data.host.name}} is {{data.cpu_pct}}%' },
        },
        serverFields
      );

      expect(result.reason).toEqual({ template: 'CPU on {{data.host.name}} is {{data.cpu_pct}}%' });
    });

    it('leaves reason unset when not provided', () => {
      const result = transformCreateRuleBodyToRuleSoAttributes(baseCreateData, serverFields);

      expect(result.reason).toBeUndefined();
    });

    it('stores the server-provided template in metadata', () => {
      const result = transformCreateRuleBodyToRuleSoAttributes(baseCreateData, {
        ...serverFields,
        template: { id: 'template-1' },
      });

      expect(result.metadata.template).toEqual({ id: 'template-1' });
      expect(result).not.toHaveProperty('template');
    });

    it('stores no template when the server does not provide one', () => {
      const result = transformCreateRuleBodyToRuleSoAttributes(baseCreateData, serverFields);

      expect(result.metadata.template).toBeUndefined();
    });

    it('sets metadata.builder_type to undefined when not provided', () => {
      const result = transformCreateRuleBodyToRuleSoAttributes(baseCreateData, serverFields);

      expect(result.metadata.builder_type).toBeUndefined();
    });

    it('stores the query exactly as sent', () => {
      const data: CreateRuleData = {
        ...baseCreateData,
        query: { base: 'FROM metrics-*', breach: { segment: 'WHERE cpu > 0.9' } },
      };

      const result = transformCreateRuleBodyToRuleSoAttributes(data, serverFields);

      expect(result.query).toEqual({
        base: 'FROM metrics-*',
        breach: { segment: 'WHERE cpu > 0.9' },
      });
    });

    it('stores a breach-less query without inventing a breach block', () => {
      const data: CreateRuleData = { ...baseCreateData, query: { base: 'FROM metrics-*' } };

      const result = transformCreateRuleBodyToRuleSoAttributes(data, serverFields);

      expect(result.query).toEqual({ base: 'FROM metrics-*' });
    });

    it('stores the lifecycle an alert rule was created with', () => {
      const result = transformCreateRuleBodyToRuleSoAttributes(baseCreateData, serverFields);

      expect(result.recovery).toEqual({ strategy: 'no_breach' });
      expect(result.no_data).toEqual({ strategy: 'ignore' });
    });

    it('stores the lifecycle objects the request provided', () => {
      const data: CreateRuleData = {
        ...baseCreateData,
        query: { base: 'FROM metrics-*', breach: { segment: 'WHERE cpu > 0.9' } },
        recovery: { strategy: 'condition', segment: 'WHERE cpu < 0.5' },
        no_data: { strategy: 'alert', query: 'FROM heartbeat-*' },
      };

      const result = transformCreateRuleBodyToRuleSoAttributes(data, serverFields);

      expect(result.recovery).toEqual({ strategy: 'condition', segment: 'WHERE cpu < 0.5' });
      expect(result.no_data).toEqual({ strategy: 'alert', query: 'FROM heartbeat-*' });
    });

    it('stores no lifecycle objects for a signal rule', () => {
      const data: CreateRuleData = {
        ...baseCreateData,
        kind: 'signal',
        recovery: undefined,
        no_data: undefined,
      };

      const result = transformCreateRuleBodyToRuleSoAttributes(data, serverFields);

      expect(result).not.toHaveProperty('recovery');
      expect(result).not.toHaveProperty('no_data');
    });

    it('stores an omitted state_transition as absent', () => {
      const data: CreateRuleData = { ...baseCreateData, state_transition: undefined };

      const result = transformCreateRuleBodyToRuleSoAttributes(data, serverFields);

      expect(result.state_transition).toBeUndefined();
    });

    it('stores the state_transition phases the request provided', () => {
      const data: CreateRuleData = {
        ...baseCreateData,
        state_transition: { pending: { count: 3, timeframe: '5m', operator: 'and' } },
      };

      const result = transformCreateRuleBodyToRuleSoAttributes(data, serverFields);

      expect(result.state_transition).toEqual({
        pending: { count: 3, timeframe: '5m', operator: 'and' },
      });
    });
  });

  describe('buildUpdateRuleAttributes', () => {
    it('merges description into existing attributes', () => {
      const existing = createRuleSoAttributes({ metadata: { name: 'original' } });
      const updateData: UpdateRuleData = {
        metadata: { description: 'Added description' },
      };

      const result = buildUpdateRuleAttributes(existing, updateData, {
        updatedBy: { profile_uid: 'user-2' },
        updatedAt: '2025-01-02T00:00:00.000Z',
        version: 2,
      });

      expect(result.metadata.name).toBe('original');
      expect(result.metadata.description).toBe('Added description');
    });

    it('preserves existing description when update does not include it', () => {
      const existing = createRuleSoAttributes({
        metadata: { name: 'original', description: 'Existing desc' },
      });
      const updateData: UpdateRuleData = {
        metadata: { name: 'renamed' },
      };

      const result = buildUpdateRuleAttributes(existing, updateData, {
        updatedBy: { profile_uid: 'user-2' },
        updatedAt: '2025-01-02T00:00:00.000Z',
        version: 2,
      });

      expect(result.metadata.name).toBe('renamed');
      expect(result.metadata.description).toBe('Existing desc');
    });

    it('clears the description when update sends null', () => {
      const existing = createRuleSoAttributes({
        metadata: { name: 'original', description: 'Existing desc' },
      });
      const updateData: UpdateRuleData = { metadata: { description: null } };

      const result = buildUpdateRuleAttributes(existing, updateData, {
        updatedBy: { profile_uid: 'user-2' },
        updatedAt: '2025-01-02T00:00:00.000Z',
        version: 2,
      });

      expect(result.metadata.description).toBeUndefined();
    });

    it('patches a rule whose description is a legacy empty string on disk', () => {
      const existing = createRuleSoAttributes({ metadata: { name: 'original', description: '' } });
      const updateData: UpdateRuleData = { metadata: { name: 'renamed' } };

      const result = buildUpdateRuleAttributes(existing, updateData, {
        updatedBy: { profile_uid: 'user-2' },
        updatedAt: '2025-01-02T00:00:00.000Z',
        version: 2,
      });

      expect(result.metadata.name).toBe('renamed');
      expect(result.metadata.description).toBeUndefined();
    });

    it('clears tags when update sends null', () => {
      const existing = createRuleSoAttributes({
        metadata: { name: 'original', tags: ['prod', 'infra'] },
      });
      const updateData: UpdateRuleData = {
        metadata: { tags: null },
      };

      const result = buildUpdateRuleAttributes(existing, updateData, {
        updatedBy: { profile_uid: 'user-2' },
        updatedAt: '2025-01-02T00:00:00.000Z',
        version: 2,
      });

      expect(result.metadata.tags).toBeUndefined();
    });

    it('preserves existing tags when update omits them', () => {
      const existing = createRuleSoAttributes({
        metadata: { name: 'original', tags: ['prod', 'infra'] },
      });
      const updateData: UpdateRuleData = {
        metadata: { name: 'renamed' },
      };

      const result = buildUpdateRuleAttributes(existing, updateData, {
        updatedBy: { profile_uid: 'user-2' },
        updatedAt: '2025-01-02T00:00:00.000Z',
        version: 2,
      });

      expect(result.metadata.tags).toEqual(['prod', 'infra']);
    });

    it('sets tags when update provides a value', () => {
      const existing = createRuleSoAttributes({
        metadata: { name: 'original', tags: ['old'] },
      });
      const updateData: UpdateRuleData = {
        metadata: { tags: ['prod', 'infra'] },
      };

      const result = buildUpdateRuleAttributes(existing, updateData, {
        updatedBy: { profile_uid: 'user-2' },
        updatedAt: '2025-01-02T00:00:00.000Z',
        version: 2,
      });

      expect(result.metadata.tags).toEqual(['prod', 'infra']);
    });

    it('preserves the reason when update omits it', () => {
      const existing = createRuleSoAttributes({
        reason: { template: 'High CPU on {{data.host.name}}' },
      });

      const result = buildUpdateRuleAttributes(
        existing,
        { metadata: { name: 'renamed' } },
        { updatedBy: { profile_uid: 'user-2' }, updatedAt: '2025-01-02T00:00:00.000Z', version: 2 }
      );

      expect(result.reason).toEqual({ template: 'High CPU on {{data.host.name}}' });
    });

    it('replaces the reason when update sends a new value', () => {
      const existing = createRuleSoAttributes({ reason: { template: 'old' } });

      const result = buildUpdateRuleAttributes(
        existing,
        { reason: { template: 'new' } },
        { updatedBy: { profile_uid: 'user-2' }, updatedAt: '2025-01-02T00:00:00.000Z', version: 2 }
      );

      expect(result.reason).toEqual({ template: 'new' });
    });

    it('clears the reason when update sends null', () => {
      const existing = createRuleSoAttributes({ reason: { template: 'old' } });

      const result = buildUpdateRuleAttributes(
        existing,
        { reason: null },
        { updatedBy: { profile_uid: 'user-2' }, updatedAt: '2025-01-02T00:00:00.000Z', version: 2 }
      );

      expect(result.reason).toBeUndefined();
    });

    it('carries a reason through an update of a rule that has none', () => {
      const existing = createRuleSoAttributes();

      const result = buildUpdateRuleAttributes(
        existing,
        { reason: { template: 'new' } },
        { updatedBy: { profile_uid: 'user-2' }, updatedAt: '2025-01-02T00:00:00.000Z', version: 2 }
      );

      expect(result.reason).toEqual({ template: 'new' });
    });

    it('clears routing tags when update sends null', () => {
      const existing = createRuleSoAttributes({
        metadata: { name: 'original', routing_tags: ['sre'] },
      });

      const result = buildUpdateRuleAttributes(
        existing,
        { metadata: { routing_tags: null } },
        { updatedBy: { profile_uid: 'user-2' }, updatedAt: '2025-01-02T00:00:00.000Z', version: 2 }
      );

      expect(result.metadata.routing_tags).toBeUndefined();
    });

    it('preserves existing routing tags when update omits them', () => {
      const existing = createRuleSoAttributes({
        metadata: { name: 'original', routing_tags: ['sre'] },
      });

      const result = buildUpdateRuleAttributes(
        existing,
        { metadata: { name: 'renamed' } },
        { updatedBy: { profile_uid: 'user-2' }, updatedAt: '2025-01-02T00:00:00.000Z', version: 2 }
      );

      expect(result.metadata.routing_tags).toEqual(['sre']);
    });

    it('sets routing tags independently of tags', () => {
      const existing = createRuleSoAttributes({
        metadata: { name: 'original', tags: ['prod'], routing_tags: ['old'] },
      });

      const result = buildUpdateRuleAttributes(
        existing,
        { metadata: { routing_tags: ['sre', 'payments'] } },
        { updatedBy: { profile_uid: 'user-2' }, updatedAt: '2025-01-02T00:00:00.000Z', version: 2 }
      );

      expect(result.metadata.routing_tags).toEqual(['sre', 'payments']);
      expect(result.metadata.tags).toEqual(['prod']);
    });

    it('keeps the existing template when metadata is updated', () => {
      const existing = createRuleSoAttributes({
        metadata: { name: 'original', template: { id: 'template-1' } },
      });

      const result = buildUpdateRuleAttributes(
        existing,
        { metadata: { name: 'renamed' } },
        { updatedBy: { profile_uid: 'user-2' }, updatedAt: '2025-01-02T00:00:00.000Z', version: 2 }
      );

      expect(result.metadata.template).toEqual({ id: 'template-1' });
    });

    it('clears state_transition when update sends null (immediate mode)', () => {
      const existing = createRuleSoAttributes({
        state_transition: { pending: { count: 3 } },
      });
      const updateData: UpdateRuleData = {
        state_transition: null,
      };

      const result = buildUpdateRuleAttributes(existing, updateData, {
        updatedBy: { profile_uid: 'user-2' },
        updatedAt: '2025-01-02T00:00:00.000Z',
        version: 2,
      });

      expect(result.state_transition).toBeUndefined();
    });

    it('preserves existing state_transition when update omits it', () => {
      const existing = createRuleSoAttributes({
        state_transition: { pending: { count: 3 } },
      });
      const updateData: UpdateRuleData = {};

      const result = buildUpdateRuleAttributes(existing, updateData, {
        updatedBy: { profile_uid: 'user-2' },
        updatedAt: '2025-01-02T00:00:00.000Z',
        version: 2,
      });

      expect(result.state_transition).toEqual({ pending: { count: 3 } });
    });

    it('sets state_transition when update provides a value', () => {
      const existing = createRuleSoAttributes({});
      const updateData: UpdateRuleData = {
        state_transition: { pending: { count: 5 } },
      };

      const result = buildUpdateRuleAttributes(existing, updateData, {
        updatedBy: { profile_uid: 'user-2' },
        updatedAt: '2025-01-02T00:00:00.000Z',
        version: 2,
      });

      expect(result.state_transition).toEqual({ pending: { count: 5 } });
    });

    it('preserves metadata.builder_type when query is not changed', () => {
      const existing = createRuleSoAttributes({
        metadata: { name: 'test-rule', builder_type: 'threshold' },
      });
      const updateData: UpdateRuleData = {
        metadata: { name: 'renamed' },
      };

      const result = buildUpdateRuleAttributes(existing, updateData, {
        updatedBy: { profile_uid: 'user-2' },
        updatedAt: '2025-01-02T00:00:00.000Z',
        version: 2,
      });

      expect(result.metadata.builder_type).toBe('threshold');
    });

    it('rejects query change on a builder rule without explicit builder_type clear', () => {
      const existing = createRuleSoAttributes({
        metadata: { name: 'test-rule', builder_type: 'threshold' },
      });
      const updateData: UpdateRuleData = {
        query: { base: 'FROM new-index | LIMIT 1' },
      };

      expect(() =>
        buildUpdateRuleAttributes(existing, updateData, {
          updatedBy: { profile_uid: 'user-2' },
          updatedAt: '2025-01-02T00:00:00.000Z',
          version: 2,
        })
      ).toThrow(/Cannot update the query on a builder rule/);
    });

    it('clears builder_type when query changes and explicit builder: null is sent', () => {
      const existing = createRuleSoAttributes({
        metadata: { name: 'test-rule', builder_type: 'threshold' },
      });
      const updateData: UpdateRuleData = {
        query: { base: 'FROM new-index | LIMIT 1' },
        metadata: { builder: null },
      };

      const result = buildUpdateRuleAttributes(existing, updateData, {
        updatedBy: { profile_uid: 'user-2' },
        updatedAt: '2025-01-02T00:00:00.000Z',
        version: 2,
      });

      expect(result.metadata.builder_type).toBeUndefined();
    });

    it('allows query change on a non-builder rule without explicit builder_type', () => {
      const existing = createRuleSoAttributes({
        metadata: { name: 'test-rule' },
      });
      const updateData: UpdateRuleData = {
        query: { base: 'FROM new-index | LIMIT 1' },
      };

      const result = buildUpdateRuleAttributes(existing, updateData, {
        updatedBy: { profile_uid: 'user-2' },
        updatedAt: '2025-01-02T00:00:00.000Z',
        version: 2,
      });

      expect(result.metadata.builder_type).toBeUndefined();
    });

    it('preserves metadata.builder_type when a migrated composed rule resends its query', () => {
      const existing = createRuleSoAttributes({
        metadata: { name: 'test-rule', builder_type: 'threshold' },
        query: {
          base: 'FROM logs-* | LIMIT 10',
          breach: { segment: 'WHERE value > 80' },
          format: 'composed',
        },
      });
      const updateData: UpdateRuleData = {
        query: { base: 'FROM logs-* | LIMIT 10', breach: { segment: 'WHERE value > 80' } },
      };

      const result = buildUpdateRuleAttributes(existing, updateData, {
        updatedBy: { profile_uid: 'user-2' },
        updatedAt: '2025-01-02T00:00:00.000Z',
        version: 2,
      });

      expect(result.metadata.builder_type).toBe('threshold');
    });

    it('preserves metadata.builder_type when a migrated standalone rule resends its query', () => {
      const existing = createRuleSoAttributes({
        metadata: { name: 'test-rule', builder_type: 'threshold' },
        query: {
          base: 'FROM logs-* | WHERE value > 80',
          breach: { query: 'FROM logs-* | WHERE value > 80' },
          format: 'standalone',
        },
      });
      const updateData: UpdateRuleData = {
        query: { base: 'FROM logs-* | WHERE value > 80' },
      };

      const result = buildUpdateRuleAttributes(existing, updateData, {
        updatedBy: { profile_uid: 'user-2' },
        updatedAt: '2025-01-02T00:00:00.000Z',
        version: 2,
      });

      expect(result.metadata.builder_type).toBe('threshold');
    });

    it('rejects a query change on a migrated builder rule without an explicit clear', () => {
      const existing = createRuleSoAttributes({
        metadata: { name: 'test-rule', builder_type: 'threshold' },
        query: {
          base: 'FROM logs-* | LIMIT 10',
          breach: { segment: 'WHERE value > 80' },
          format: 'composed',
        },
      });
      const updateData: UpdateRuleData = {
        query: { base: 'FROM logs-* | LIMIT 10', breach: { segment: 'WHERE value > 90' } },
      };

      expect(() =>
        buildUpdateRuleAttributes(existing, updateData, {
          updatedBy: { profile_uid: 'user-2' },
          updatedAt: '2025-01-02T00:00:00.000Z',
          version: 2,
        })
      ).toThrow(/Cannot update the query on a builder rule/);
    });

    it('allows strategy change on a builder rule without clearing builder_type', () => {
      const existing = createRuleSoAttributes({
        metadata: { name: 'test-rule', builder_type: 'threshold' },
        recovery: { strategy: 'no_breach' },
      });
      const updateData: UpdateRuleData = {
        recovery: { strategy: 'manual' },
      };

      const result = buildUpdateRuleAttributes(existing, updateData, {
        updatedBy: { profile_uid: 'user-2' },
        updatedAt: '2025-01-02T00:00:00.000Z',
        version: 2,
      });

      expect(result.metadata.builder_type).toBe('threshold');
    });

    it('keeps metadata.builder_type when query is changed with explicit builder metadata', () => {
      const existing = createRuleSoAttributes({
        metadata: { name: 'test-rule', builder_type: 'threshold' },
      });
      const updateData: UpdateRuleData = {
        query: { base: 'FROM new-index | LIMIT 1' },
        metadata: { builder: { type: 'threshold' } },
      };

      const result = buildUpdateRuleAttributes(existing, updateData, {
        updatedBy: { profile_uid: 'user-2' },
        updatedAt: '2025-01-02T00:00:00.000Z',
        version: 2,
      });

      expect(result.metadata.builder_type).toBe('threshold');
    });

    it('clears metadata.builder_type when builder metadata is explicitly set to null', () => {
      const existing = createRuleSoAttributes({
        metadata: { name: 'test-rule', builder_type: 'threshold' },
      });
      const updateData: UpdateRuleData = {
        metadata: { builder: null },
      };

      const result = buildUpdateRuleAttributes(existing, updateData, {
        updatedBy: { profile_uid: 'user-2' },
        updatedAt: '2025-01-02T00:00:00.000Z',
        version: 2,
      });

      expect(result.metadata.builder_type).toBeUndefined();
    });

    it('does not auto-clear metadata.builder_type when same query is sent', () => {
      const existing = createRuleSoAttributes({
        metadata: { name: 'test-rule', builder_type: 'threshold' },
        query: { base: 'FROM logs-* | LIMIT 10' },
      });
      const updateData: UpdateRuleData = {
        query: { base: 'FROM logs-* | LIMIT 10' },
      };

      const result = buildUpdateRuleAttributes(existing, updateData, {
        updatedBy: { profile_uid: 'user-2' },
        updatedAt: '2025-01-02T00:00:00.000Z',
        version: 2,
      });

      expect(result.metadata.builder_type).toBe('threshold');
    });

    it('does not auto-clear metadata.builder_type when the same breach-less query is resent', () => {
      const existing = createRuleSoAttributes({
        metadata: { name: 'test-rule', builder_type: 'threshold' },
        query: { base: 'FROM metrics-*' },
      });
      const updateData: UpdateRuleData = {
        query: { base: 'FROM metrics-*' },
      };

      const result = buildUpdateRuleAttributes(existing, updateData, {
        updatedBy: { profile_uid: 'user-2' },
        updatedAt: '2025-01-02T00:00:00.000Z',
        version: 2,
      });

      expect(result.metadata.builder_type).toBe('threshold');
      expect(result.query).toEqual({ base: 'FROM metrics-*' });
    });

    it('keeps a breach block the update omits, merging query leaf by leaf', () => {
      const existing = createRuleSoAttributes({
        query: { base: 'FROM logs-*', breach: { segment: 'WHERE error' } },
      });
      const updateData: UpdateRuleData = {
        query: { base: 'FROM metrics-*' },
      };

      const result = buildUpdateRuleAttributes(existing, updateData, {
        updatedBy: { profile_uid: 'user-2' },
        updatedAt: '2025-01-02T00:00:00.000Z',
        version: 2,
      });

      expect(result.query).toEqual({
        base: 'FROM metrics-*',
        breach: { segment: 'WHERE error' },
      });
    });

    it('drops a breach block only when the update clears it explicitly', () => {
      const existing = createRuleSoAttributes({
        query: { base: 'FROM logs-*', breach: { segment: 'WHERE error' } },
      });

      const result = buildUpdateRuleAttributes(
        existing,
        { query: { breach: null } },
        { updatedBy: { profile_uid: 'user-2' }, updatedAt: '2025-01-02T00:00:00.000Z', version: 2 }
      );

      expect(result.query).toEqual({ base: 'FROM logs-*' });
    });

    it('preserves the stored query when the update omits it', () => {
      const existing = createRuleSoAttributes({
        query: { base: 'FROM logs-*', breach: { segment: 'WHERE error' } },
      });

      const result = buildUpdateRuleAttributes(
        existing,
        {},
        { updatedBy: { profile_uid: 'user-2' }, updatedAt: '2025-01-02T00:00:00.000Z', version: 2 }
      );

      expect(result.query).toEqual({ base: 'FROM logs-*', breach: { segment: 'WHERE error' } });
    });

    it('replaces recovery wholesale rather than merging the stored member', () => {
      const existing = createRuleSoAttributes({
        recovery: { strategy: 'query', query: 'FROM logs-* | WHERE ok' },
      });
      const updateData: UpdateRuleData = { recovery: { strategy: 'no_breach' } };

      const result = buildUpdateRuleAttributes(existing, updateData, {
        updatedBy: { profile_uid: 'user-2' },
        updatedAt: '2025-01-02T00:00:00.000Z',
        version: 2,
      });

      expect(result.recovery).toEqual({ strategy: 'no_breach' });
    });

    it('replaces no_data wholesale, dropping the presence query of the stored member', () => {
      const existing = createRuleSoAttributes({
        no_data: { strategy: 'alert', query: 'FROM heartbeat-*' },
      });
      const updateData: UpdateRuleData = { no_data: { strategy: 'keep_last' } };

      const result = buildUpdateRuleAttributes(existing, updateData, {
        updatedBy: { profile_uid: 'user-2' },
        updatedAt: '2025-01-02T00:00:00.000Z',
        version: 2,
      });

      expect(result.no_data).toEqual({ strategy: 'keep_last' });
    });

    it('preserves the stored recovery and no_data when the update omits them', () => {
      const existing = createRuleSoAttributes({
        recovery: { strategy: 'condition', segment: 'WHERE cpu < 0.5' },
        no_data: { strategy: 'resolve', query: 'FROM heartbeat-*' },
      });

      const result = buildUpdateRuleAttributes(
        existing,
        {},
        { updatedBy: { profile_uid: 'user-2' }, updatedAt: '2025-01-02T00:00:00.000Z', version: 2 }
      );

      expect(result.recovery).toEqual({ strategy: 'condition', segment: 'WHERE cpu < 0.5' });
      expect(result.no_data).toEqual({ strategy: 'resolve', query: 'FROM heartbeat-*' });
    });

    it('preserves stored artifacts when the update does not touch them', () => {
      const existing = createRuleSoAttributesWithArtifacts();

      const result = buildUpdateRuleAttributes(
        existing,
        {},
        {
          updatedBy: { profile_uid: 'user-2' },
          updatedAt: '2025-01-02T00:00:00.000Z',
          version: 2,
        }
      );

      expect(result.artifacts).toEqual([
        { id: 'runbook-1', type: 'runbook', data: { content: 'steps' } },
        { id: 'dashboard-1', type: 'dashboard', data: { dashboard_id: 'dash-1' } },
      ]);
    });

    it('clears artifacts by removing the key, never by storing an empty list', () => {
      const existing = createRuleSoAttributesWithArtifacts();

      const result = buildUpdateRuleAttributes(
        existing,
        { artifacts: null },
        {
          updatedBy: { profile_uid: 'user-2' },
          updatedAt: '2025-01-02T00:00:00.000Z',
          version: 2,
        }
      );

      expect(result.artifacts).toBeUndefined();
    });

    it('drops a legacy empty artifacts list rather than writing it back', () => {
      const existing = createRuleSoAttributes({ artifacts: [] });

      const result = buildUpdateRuleAttributes(
        existing,
        { metadata: { name: 'renamed' } },
        {
          updatedBy: { profile_uid: 'user-2' },
          updatedAt: '2025-01-02T00:00:00.000Z',
          version: 2,
        }
      );

      expect(result.artifacts).toBeUndefined();
    });
  });

  describe('transformRuleSoAttributesToRuleApiResponse', () => {
    it('returns routing tags alongside tags in a response that satisfies the schema', () => {
      const attrs = createRuleSoAttributes({
        metadata: { name: 'test-rule', tags: ['prod'], routing_tags: ['sre'] },
      });

      const result = transformRuleSoAttributesToRuleApiResponse('rule-id-1', attrs);

      expect(result.metadata).toMatchObject({ tags: ['prod'], routing_tags: ['sre'] });
      expect(() => ruleResponseSchema.parse(result)).not.toThrow();
    });

    it('returns the reason in a response that satisfies the schema', () => {
      const attrs = createRuleSoAttributes({
        reason: { template: 'High CPU on {{data.host.name}}' },
      });

      const result = transformRuleSoAttributesToRuleApiResponse('rule-id-1', attrs);

      expect(result.reason).toEqual({ template: 'High CPU on {{data.host.name}}' });
      expect(() => ruleResponseSchema.parse(result)).not.toThrow();
    });

    it('returns no reason for a rule stored without one', () => {
      const result = transformRuleSoAttributesToRuleApiResponse(
        'rule-id-1',
        createRuleSoAttributes()
      );

      expect(result.reason).toBeUndefined();
    });

    it('omits metadata.template from the response even when it is stored', () => {
      const attrs = createRuleSoAttributes({
        metadata: { name: 'test-rule', template: { id: 'template-1' } },
      });

      const result = transformRuleSoAttributesToRuleApiResponse('rule-id-1', attrs);

      expect(result.metadata).not.toHaveProperty('template');
      expect(() => ruleResponseSchema.parse(result)).not.toThrow();
    });

    it('returns artifacts that satisfy the strict response schema', () => {
      const attrs = createRuleSoAttributesWithArtifacts();

      const result = transformRuleSoAttributesToRuleApiResponse('rule-id-1', attrs);

      expect(result.artifacts).toEqual([
        { id: 'runbook-1', type: 'runbook', data: { content: 'steps' } },
        { id: 'dashboard-1', type: 'dashboard', data: { dashboard_id: 'dash-1' } },
      ]);
      expect(() => ruleResponseSchema.parse(result)).not.toThrow();
    });

    it('projects a legacy empty artifacts list as an absent key', () => {
      const attrs = createRuleSoAttributes({ artifacts: [] });

      const result = transformRuleSoAttributesToRuleApiResponse('rule-id-1', attrs);

      expect(result.artifacts).toBeUndefined();
      expect(() => ruleResponseSchema.parse(result)).not.toThrow();
    });

    it('projects a legacy empty description as an absent key', () => {
      const attrs = createRuleSoAttributes({ metadata: { name: 'test-rule', description: '' } });

      const result = transformRuleSoAttributesToRuleApiResponse('rule-id-1', attrs);

      expect(result.metadata.description).toBeUndefined();
      expect(() => ruleResponseSchema.parse(result)).not.toThrow();
    });

    it('strips legacy artifact value left on disk after model-version migration', () => {
      const attrs = createRuleSoAttributes({
        artifacts: [
          {
            id: 'runbook-1',
            type: 'runbook',
            data: { content: 'steps' },
            // @ts-expect-error legacy key retained on disk for rollback
            value: 'steps',
          },
          {
            id: 'dashboard-1',
            type: 'dashboard',
            data: { dashboard_id: 'dash-1' },
            // @ts-expect-error legacy key retained on disk for rollback
            value: 'dash-1',
          },
        ],
      });

      const result = transformRuleSoAttributesToRuleApiResponse('rule-id-1', attrs);

      expect(result.artifacts).toEqual([
        { id: 'runbook-1', type: 'runbook', data: { content: 'steps' } },
        { id: 'dashboard-1', type: 'dashboard', data: { dashboard_id: 'dash-1' } },
      ]);
      expect(() => ruleResponseSchema.parse(result)).not.toThrow();
    });

    it('includes description in the API response', () => {
      const attrs = createRuleSoAttributes({
        metadata: { name: 'rule-1', description: 'A test description' },
      });

      const result = transformRuleSoAttributesToRuleApiResponse('rule-id-1', attrs);

      expect(result.metadata.description).toBe('A test description');
    });

    it('sets description to undefined when not present in SO attributes', () => {
      const attrs = createRuleSoAttributes({ metadata: { name: 'rule-1' } });

      const result = transformRuleSoAttributesToRuleApiResponse('rule-id-1', attrs);

      expect(result.metadata.description).toBeUndefined();
    });

    it('round-trips description through create → transform', () => {
      const createData: CreateRuleData = {
        ...baseCreateData,
        metadata: { name: 'round-trip-rule', description: 'Round-trip desc' },
      };

      const soAttrs = transformCreateRuleBodyToRuleSoAttributes(createData, serverFields);
      const response = transformRuleSoAttributesToRuleApiResponse('rule-rt-1', soAttrs);

      expect(response.metadata.description).toBe('Round-trip desc');
    });

    it('returns the stored query unchanged', () => {
      const attrs = createRuleSoAttributes({
        query: { base: 'FROM metrics-*', breach: { segment: 'WHERE cpu > 0.9' } },
      });

      const result = transformRuleSoAttributesToRuleApiResponse('rule-id-1', attrs);

      expect(result.query).toEqual({
        base: 'FROM metrics-*',
        breach: { segment: 'WHERE cpu > 0.9' },
      });
    });

    it('exposes the stored recovery and no_data objects', () => {
      const attrs = createRuleSoAttributes({
        query: { base: 'FROM metrics-*', breach: { segment: 'WHERE cpu > 0.9' } },
        recovery: { strategy: 'condition', segment: 'WHERE cpu < 0.5' },
        no_data: { strategy: 'alert', query: 'FROM heartbeat-*' },
      });

      const result = transformRuleSoAttributesToRuleApiResponse('rule-id-1', attrs);

      expect(result.recovery).toEqual({ strategy: 'condition', segment: 'WHERE cpu < 0.5' });
      expect(result.no_data).toEqual({ strategy: 'alert', query: 'FROM heartbeat-*' });
      expect(() => ruleResponseSchema.parse(result)).not.toThrow();
    });

    it('leaves a signal rule without lifecycle objects', () => {
      const attrs = createRuleSoAttributes({
        kind: 'signal',
        recovery: undefined,
        no_data: undefined,
      });

      const result = transformRuleSoAttributesToRuleApiResponse('rule-id-1', attrs);

      expect(result.recovery).toBeUndefined();
      expect(result.no_data).toBeUndefined();
      expect(() => ruleResponseSchema.parse(result)).not.toThrow();
    });

    it('round-trips a breach-less query through create → transform', () => {
      const createData: CreateRuleData = {
        ...baseCreateData,
        query: { base: 'FROM metrics-*' },
      };

      const soAttrs = transformCreateRuleBodyToRuleSoAttributes(createData, serverFields);
      const response = transformRuleSoAttributesToRuleApiResponse('rule-rt-2', soAttrs);

      expect(soAttrs.query).toEqual({ base: 'FROM metrics-*' });
      expect(response.query).toEqual(createData.query);
    });

    it('maps metadata.builder_type to metadata.builder in the API response', () => {
      const attrs = createRuleSoAttributes({
        metadata: { name: 'test-rule', builder_type: 'threshold' },
      });

      const result = transformRuleSoAttributesToRuleApiResponse('rule-id-1', attrs);

      expect(result.metadata).toEqual({
        name: 'test-rule',
        description: undefined,
        tags: undefined,
        routing_tags: undefined,
        builder: { type: 'threshold' },
      });
    });

    it('sets metadata.builder to undefined when builder_type is absent from SO attributes', () => {
      const attrs = createRuleSoAttributes({});

      const result = transformRuleSoAttributesToRuleApiResponse('rule-id-1', attrs);

      expect(result.metadata).toEqual({
        name: 'test-rule',
        description: undefined,
        tags: undefined,
        routing_tags: undefined,
        builder: undefined,
      });
    });

    it('exposes the persisted version counter on the rule', () => {
      const attrs = createRuleSoAttributes({ metadata: { name: 'test-rule' }, version: 7 });

      const result = transformRuleSoAttributesToRuleApiResponse('rule-id-1', attrs);
      expect(result.version).toBe(7);
    });

    it('falls back to the baseline version when the rule has no version yet', () => {
      const attrs = createRuleSoAttributes({ metadata: { name: 'test-rule' }, version: undefined });

      const result = transformRuleSoAttributesToRuleApiResponse('rule-id-1', attrs);
      expect(result.version).toBe(1);
    });
  });

  describe('transformRuleSoAttributesToRuleApiResponse version counter', () => {
    it('exposes the version counter and satisfies the strict API schema', () => {
      const attrs = createRuleSoAttributes({ metadata: { name: 'rule-1' }, version: 7 });

      const result = transformRuleSoAttributesToRuleApiResponse('rule-id-1', attrs);

      expect(result.version).toBe(7);
      expect(() => ruleResponseSchema.parse(result)).not.toThrow();
    });
  });

  describe('assertImmutableUnchanged', () => {
    it('does not throw when all immutable fields match the existing rule', () => {
      const existing = createRuleSoAttributes({ kind: 'alert' });

      expect(() =>
        assertImmutableUnchanged({ ...baseCreateData, kind: 'alert' }, existing)
      ).not.toThrow();
    });

    it('throws Boom.conflict (409) when an immutable field differs', () => {
      const existing = createRuleSoAttributes({ kind: 'alert' });

      expect(() =>
        assertImmutableUnchanged({ ...baseCreateData, kind: 'signal' }, existing)
      ).toThrow(
        expect.objectContaining({
          isBoom: true,
          output: expect.objectContaining({ statusCode: 409 }),
          message: 'Some fields cannot be changed after creation: kind.',
        })
      );
    });

    it('attaches IMMUTABLE_FIELDS_CHANGED code and the changed fields in details', () => {
      const existing = createRuleSoAttributes({ kind: 'alert' });

      expect(() =>
        assertImmutableUnchanged({ ...baseCreateData, kind: 'signal' }, existing)
      ).toThrow(
        expect.objectContaining({
          data: {
            code: 'IMMUTABLE_FIELDS_CHANGED',
            details: { fields: ['kind'] },
          },
        })
      );
    });
  });

  describe('validateMergedRuleAttributes', () => {
    it('does not throw for a valid alert rule', () => {
      const attrs = createRuleSoAttributes({ kind: 'alert' });

      expect(() => validateMergedRuleAttributes('rule-1', attrs)).not.toThrow();
    });

    it('does not throw for an alert rule with a reason', () => {
      const attrs = createRuleSoAttributes({ kind: 'alert', reason: { template: 'High CPU' } });

      expect(() => validateMergedRuleAttributes('rule-1', attrs)).not.toThrow();
    });

    it('throws when a signal rule has a reason', () => {
      const attrs = createRuleSoAttributes({
        kind: 'signal',
        recovery: undefined,
        no_data: undefined,
        query: { base: 'FROM logs-* | LIMIT 1' },
        reason: { template: 'High CPU' },
      });

      expect(() => validateMergedRuleAttributes('rule-1', attrs)).toThrow(
        'reason is only allowed when kind is "alert".'
      );
    });

    it('does not throw for a valid signal rule, which carries no lifecycle objects', () => {
      const attrs = createRuleSoAttributes({
        kind: 'signal',
        recovery: undefined,
        no_data: undefined,
        query: { base: 'FROM logs-* | LIMIT 1' },
      });

      expect(() => validateMergedRuleAttributes('rule-1', attrs)).not.toThrow();
    });

    it('throws INVALID_SIGNAL_RULE (400) when a signal rule sets recovery', () => {
      const attrs = createRuleSoAttributes({
        kind: 'signal',
        recovery: { strategy: 'no_breach' },
        no_data: undefined,
      });

      expect(() => validateMergedRuleAttributes('rule-1', attrs)).toThrow(
        expect.objectContaining({
          isBoom: true,
          output: expect.objectContaining({ statusCode: 400 }),
          message: 'Signal rules cannot set recovery or no_data.',
          data: {
            code: 'INVALID_SIGNAL_RULE',
            details: { rule_id: 'rule-1', rule_kind: 'signal' },
          },
        })
      );
    });

    it('throws INVALID_SIGNAL_RULE when a signal rule sets no_data', () => {
      const attrs = createRuleSoAttributes({
        kind: 'signal',
        recovery: undefined,
        no_data: { strategy: 'keep_last' },
      });

      expect(() => validateMergedRuleAttributes('rule-1', attrs)).toThrow(
        expect.objectContaining({
          message: 'Signal rules cannot set recovery or no_data.',
          data: {
            code: 'INVALID_SIGNAL_RULE',
            details: { rule_id: 'rule-1', rule_kind: 'signal' },
          },
        })
      );
    });

    it('throws INVALID_SIGNAL_RULE when a signal rule sets routing tags', () => {
      const attrs = createRuleSoAttributes({
        kind: 'signal',
        recovery: undefined,
        no_data: undefined,
        metadata: { name: 'signal-rule', routing_tags: ['sre'] },
      });

      expect(() => validateMergedRuleAttributes('rule-1', attrs)).toThrow(
        expect.objectContaining({
          message: ROUTING_TAGS_SIGNAL_RULE_MESSAGE,
          data: {
            code: 'INVALID_SIGNAL_RULE',
            details: { rule_id: 'rule-1', rule_kind: 'signal' },
          },
        })
      );
    });

    it('throws INVALID_RULE_QUERY_CONFIG (400) when a "condition" recovery has no breach to contrast with', () => {
      const attrs = createRuleSoAttributes({
        kind: 'alert',
        query: { base: 'FROM logs-*' },
        recovery: { strategy: 'condition', segment: 'WHERE NOT error' },
      });

      expect(() => validateMergedRuleAttributes('rule-1', attrs)).toThrow(
        expect.objectContaining({
          isBoom: true,
          output: expect.objectContaining({ statusCode: 400 }),
          message: 'recovery.strategy "condition" requires query.breach.',
          data: { code: 'INVALID_RULE_QUERY_CONFIG', details: { rule_id: 'rule-1' } },
        })
      );
    });

    it('does not throw for a "condition" recovery alongside a breach segment', () => {
      const attrs = createRuleSoAttributes({
        kind: 'alert',
        query: { base: 'FROM logs-*', breach: { segment: 'WHERE error' } },
        recovery: { strategy: 'condition', segment: 'WHERE NOT error' },
      });

      expect(() => validateMergedRuleAttributes('rule-1', attrs)).not.toThrow();
    });

    it('throws INVALID_RULE_QUERY_CONFIG when the recovery segment does not compose onto the base', () => {
      const attrs = createRuleSoAttributes({
        kind: 'alert',
        query: { base: 'FROM logs-*', breach: { segment: 'WHERE error' } },
        recovery: { strategy: 'condition', segment: 'WHERE (' },
      });

      expect(() => validateMergedRuleAttributes('rule-1', attrs)).toThrow(
        expect.objectContaining({
          isBoom: true,
          output: expect.objectContaining({ statusCode: 400 }),
          message: 'recovery.segment does not compose into a valid ES|QL query with query.base.',
          data: { code: 'INVALID_RULE_QUERY_CONFIG', details: { rule_id: 'rule-1' } },
        })
      );
    });

    it('does not check composition for recovery strategies that carry no segment', () => {
      const attrs = createRuleSoAttributes({
        kind: 'alert',
        query: { base: 'FROM logs-*', breach: { segment: 'WHERE error' } },
        recovery: { strategy: 'query', query: 'FROM logs-* | WHERE NOT error' },
      });

      expect(() => validateMergedRuleAttributes('rule-1', attrs)).not.toThrow();
    });

    it('does not require a presence query when the breach segment already marks presence', () => {
      const attrs = createRuleSoAttributes({
        kind: 'alert',
        query: { base: 'FROM logs-*', breach: { segment: 'WHERE error' } },
        no_data: { strategy: 'keep_last' },
      });

      expect(() => validateMergedRuleAttributes('rule-1', attrs)).not.toThrow();
    });

    it('throws INVALID_RULE_QUERY_CONFIG when a classifying no-data strategy has neither a breach segment nor a presence query', () => {
      const attrs = createRuleSoAttributes({
        kind: 'alert',
        query: { base: 'FROM logs-* | WHERE error' },
        no_data: { strategy: 'keep_last' },
      });

      expect(() => validateMergedRuleAttributes('rule-1', attrs)).toThrow(
        expect.objectContaining({
          isBoom: true,
          output: expect.objectContaining({ statusCode: 400 }),
          message: 'A no_data strategy other than "ignore" requires query.breach or no_data.query.',
          data: { code: 'INVALID_RULE_QUERY_CONFIG', details: { rule_id: 'rule-1' } },
        })
      );
    });

    it('does not require a breach segment when a presence query is set', () => {
      const attrs = createRuleSoAttributes({
        kind: 'alert',
        query: { base: 'FROM logs-* | WHERE error' },
        no_data: { strategy: 'keep_last', query: 'FROM logs-*' },
      });

      expect(() => validateMergedRuleAttributes('rule-1', attrs)).not.toThrow();
    });

    it('accepts the "alert" no-data strategy', () => {
      const attrs = createRuleSoAttributes({
        kind: 'alert',
        no_data: { strategy: 'alert', query: 'FROM heartbeat-*' },
      });

      expect(() => validateMergedRuleAttributes('rule-1', attrs)).not.toThrow();
    });

    it('throws INVALID_STATE_TRANSITION_CONFIG (400) when a recovering delay is set under manual recovery', () => {
      const attrs = createRuleSoAttributes({
        kind: 'alert',
        recovery: { strategy: 'manual' },
        state_transition: { recovering: { count: 3 } },
      });

      expect(() => validateMergedRuleAttributes('rule-1', attrs)).toThrow(
        expect.objectContaining({
          isBoom: true,
          output: expect.objectContaining({ statusCode: 400 }),
          message: 'state_transition.recovering has no effect when recovery.strategy is "manual".',
          data: { code: 'INVALID_STATE_TRANSITION_CONFIG', details: { rule_id: 'rule-1' } },
        })
      );
    });

    it('throws INVALID_STATE_TRANSITION_CONFIG when only a recovering timeframe is set under manual recovery', () => {
      const attrs = createRuleSoAttributes({
        kind: 'alert',
        recovery: { strategy: 'manual' },
        state_transition: { recovering: { timeframe: '5m' } },
      });

      expect(() => validateMergedRuleAttributes('rule-1', attrs)).toThrow(
        expect.objectContaining({
          data: { code: 'INVALID_STATE_TRANSITION_CONFIG', details: { rule_id: 'rule-1' } },
        })
      );
    });

    it('does not throw for a recovering delay when recovery can happen', () => {
      const attrs = createRuleSoAttributes({
        kind: 'alert',
        recovery: { strategy: 'no_breach' },
        state_transition: { recovering: { count: 3, timeframe: '5m' } },
      });

      expect(() => validateMergedRuleAttributes('rule-1', attrs)).not.toThrow();
    });

    it('throws INVALID_STATE_TRANSITION_CONFIG for a recovering count of 0 under manual recovery', () => {
      const attrs = createRuleSoAttributes({
        kind: 'alert',
        recovery: { strategy: 'manual' },
        state_transition: { pending: { count: 0 }, recovering: { count: 0 } },
      });

      expect(() => validateMergedRuleAttributes('rule-1', attrs)).toThrow(
        expect.objectContaining({
          data: { code: 'INVALID_STATE_TRANSITION_CONFIG', details: { rule_id: 'rule-1' } },
        })
      );
    });

    it('does not throw for a pending delay under manual recovery', () => {
      const attrs = createRuleSoAttributes({
        kind: 'alert',
        recovery: { strategy: 'manual' },
        state_transition: { pending: { count: 3 } },
      });

      expect(() => validateMergedRuleAttributes('rule-1', attrs)).not.toThrow();
    });
  });

  describe('pickImmutable', () => {
    it('returns only the fields declared in IMMUTABLE_RULE_FIELDS', () => {
      const existing = createRuleSoAttributes({ kind: 'signal' });

      expect(pickImmutable(existing)).toEqual({ kind: 'signal' });
    });

    it('preserves immutable fields when spread last over a mutated copy', () => {
      const existing = createRuleSoAttributes({ kind: 'alert' });
      // Simulate an earlier step in a builder that incorrectly mutates an
      // immutable field. `pickImmutable(existing)` spread last must restore it.
      const buggyIntermediate = { ...existing, kind: 'signal' as const };

      const next = { ...buggyIntermediate, ...pickImmutable(existing) };

      expect(next.kind).toBe('alert');
    });
  });
});

describe('bulkErrorCodeForStatus', () => {
  it('maps 404 to RULE_NOT_FOUND', () => {
    expect(bulkErrorCodeForStatus(404)).toBe('RULE_NOT_FOUND');
  });

  it('maps 409 to RULE_VERSION_CONFLICT', () => {
    expect(bulkErrorCodeForStatus(409)).toBe('RULE_VERSION_CONFLICT');
  });

  it('maps any other status to its generic status code', () => {
    expect(bulkErrorCodeForStatus(500)).toBe('INTERNAL_SERVER_ERROR');
    expect(bulkErrorCodeForStatus(400)).toBe('BAD_REQUEST');
    expect(bulkErrorCodeForStatus(403)).toBe('FORBIDDEN');
  });
});

describe('toBulkError', () => {
  it('builds a per-rule error from a saved-object error', () => {
    expect(toBulkError('rule-1', { statusCode: 404, message: 'Not found' })).toEqual({
      id: 'rule-1',
      error: { code: 'RULE_NOT_FOUND', message: 'Not found' },
    });
  });
});

describe('groupCandidatesByInterval', () => {
  const candidate = (id: string, every: string): RotationCandidate => ({
    id,
    taskId: `task:${id}`,
    attrs: createRuleSoAttributes({ schedule: { every, lookback: '1m' } }),
    version: 'v1',
    references: [],
  });

  it('groups candidates by their schedule interval, preserving order', () => {
    const grouped = groupCandidatesByInterval([
      candidate('a', '1m'),
      candidate('b', '5m'),
      candidate('c', '1m'),
    ]);

    expect([...grouped.keys()].sort()).toEqual(['1m', '5m']);
    expect(grouped.get('1m')?.map((c) => c.id)).toEqual(['a', 'c']);
    expect(grouped.get('5m')?.map((c) => c.id)).toEqual(['b']);
  });

  it('returns an empty map when there are no candidates', () => {
    expect(groupCandidatesByInterval([]).size).toBe(0);
  });
});

describe('rotation error builders', () => {
  it('ruleDisabledError uses RULE_DISABLED and names the rule', () => {
    expect(ruleDisabledError('rule-1')).toEqual({
      id: 'rule-1',
      error: { code: 'RULE_DISABLED', message: expect.stringContaining('rule-1') },
    });
  });

  it('ruleRunningError uses RULE_ALREADY_RUNNING', () => {
    expect(ruleRunningError('rule-1')).toEqual({
      id: 'rule-1',
      error: { code: 'RULE_ALREADY_RUNNING', message: expect.stringContaining('running') },
    });
  });

  it('rotationFailedError maps the per-task status code', () => {
    expect(rotationFailedError('rule-1', 409).error.code).toBe('RULE_VERSION_CONFLICT');
  });

  it('rotationFailedError defaults to INTERNAL_SERVER_ERROR without a status', () => {
    expect(rotationFailedError('rule-1').error.code).toBe('INTERNAL_SERVER_ERROR');
  });

  it('carries the rule name in error.details when provided', () => {
    expect(ruleDisabledError('rule-1', 'My rule').error.details).toEqual({ name: 'My rule' });
    expect(ruleRunningError('rule-1', 'My rule').error.details).toEqual({ name: 'My rule' });
    expect(rotationFailedError('rule-1', 409, 'My rule').error.details).toEqual({
      name: 'My rule',
    });
    expect(
      toBulkError('rule-1', { statusCode: 409, message: 'x' }, 'My rule').error.details
    ).toEqual({ name: 'My rule' });
  });

  it('omits error.details when no name is provided (e.g. a not-found rule)', () => {
    expect(ruleDisabledError('rule-1').error.details).toBeUndefined();
    expect(ruleRunningError('rule-1').error.details).toBeUndefined();
    expect(rotationFailedError('rule-1').error.details).toBeUndefined();
    expect(toBulkError('rule-1', { statusCode: 404, message: 'x' }).error.details).toBeUndefined();
  });
});

describe('isTaskMidRun', () => {
  it('is true only for running and claiming tasks', () => {
    expect(isTaskMidRun(TaskStatus.Running)).toBe(true);
    expect(isTaskMidRun(TaskStatus.Claiming)).toBe(true);
  });

  it('is false for non-mid-run states and an unknown/absent status', () => {
    expect(isTaskMidRun(TaskStatus.Failed)).toBe(false);
    expect(isTaskMidRun(TaskStatus.Unrecognized)).toBe(false);
    expect(isTaskMidRun(TaskStatus.DeadLetter)).toBe(false);
    expect(isTaskMidRun(TaskStatus.Idle)).toBe(false);
    expect(isTaskMidRun(undefined)).toBe(false);
  });
});

describe('toRestoreRuleData', () => {
  const ruleConfiguration = {
    ...baseCreateData,
    enabled: false,
    metadata: { name: 'restored-rule', description: 'from a snapshot' },
    grouping: { fields: ['host.name'] },
    artifacts: [{ id: 'runbook-1', type: 'runbook', data: { content: 'steps' } }],
  } satisfies CreateRuleData;

  const snapshot: RuleChangeHistorySnapshot = {
    ...ruleConfiguration,
    id: 'rule-1',
    version: 3,
    created_by: { profile_uid: 'user-1' },
    created_at: '2025-01-01T00:00:00.000Z',
    updated_by: { profile_uid: 'user-2' },
    updated_at: '2025-02-01T00:00:00.000Z',
  };

  it('returns the configuration fields of the snapshot', () => {
    expect(toRestoreRuleData(snapshot)).toStrictEqual(ruleConfiguration);
  });

  it('drops server-managed fields such as created_at', () => {
    const result = toRestoreRuleData(snapshot);

    expect(result).not.toHaveProperty('created_at');
    expect(result).not.toHaveProperty('updated_by');
    expect(result).not.toHaveProperty('version');
  });

  it('returns data that the PUT rule schema accepts', () => {
    expect(putRuleDataSchema.safeParse(toRestoreRuleData(snapshot)).success).toBe(true);
  });

  it('omits optional configuration fields that the snapshot does not have', () => {
    const { grouping: _grouping, artifacts: _artifacts, ...minimalSnapshot } = snapshot;

    const result = toRestoreRuleData(minimalSnapshot);

    expect(result).not.toHaveProperty('grouping');
    expect(result).not.toHaveProperty('artifacts');
  });
});

describe('ruleSnapshotFieldsSchema', () => {
  it('accepts a snapshot with only rule response fields, whatever their values', () => {
    const result = ruleSnapshotFieldsSchema.safeParse({
      id: 'rule-1',
      kind: 'alert',
      enabled: true,
      created_by: 'legacy-profile-uid',
    });

    expect(result.success).toBe(true);
  });

  it('rejects a snapshot with top-level fields the rule response schema does not know', () => {
    const result = ruleSnapshotFieldsSchema.safeParse({
      id: 'rule-1',
      future_field: true,
      other_field: 'x',
    });

    expect(result.success).toBe(false);
    expect(result.error?.issues).toEqual([
      expect.objectContaining({
        code: 'unrecognized_keys',
        keys: ['future_field', 'other_field'],
      }),
    ]);
  });
});
