/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ObjectType, TypeOf } from '@kbn/config-schema';
import type { SavedObject, SavedObjectsType } from '@kbn/core-saved-objects-server';
import { createModelVersionTestMigrator } from '@kbn/core-test-helpers-model-versions';
import { RULE_SAVED_OBJECT_TYPE } from '../../../common/saved_object_types';
import { ruleMappings } from '../rule_mappings';
import type { ruleSavedObjectAttributesSchemaV8 } from '../schemas/rule_saved_object_attributes';
import { ruleSavedObjectAttributesSchemaV9 } from '../schemas/rule_saved_object_attributes';
import { ruleModelVersions } from './rule_model_versions';

const ruleType: SavedObjectsType = {
  name: RULE_SAVED_OBJECT_TYPE,
  hidden: true,
  namespaceType: 'multiple-isolated',
  mappings: ruleMappings,
  modelVersions: ruleModelVersions,
};

const createV5RuleDocument = (overrides: Record<string, unknown> = {}): SavedObject => ({
  id: 'rule-1',
  type: RULE_SAVED_OBJECT_TYPE,
  attributes: {
    kind: 'alert',
    metadata: { name: 'test-rule', description: 'a test alerting v2 rule', version: 1 },
    time_field: '@timestamp',
    schedule: { every: '1m', lookback: '5m' },
    recovery_strategy: 'no_breach',
    query: { format: 'standalone', breach: { query: 'FROM logs-* | LIMIT 10' } },
    grouping: { fields: ['host.name'] },
    enabled: true,
    createdBy: 'author_profile_uid',
    updatedBy: 'editor_profile_uid',
    createdAt: '2025-01-01T00:00:00.000Z',
    updatedAt: '2025-01-02T00:00:00.000Z',
    ...overrides,
  },
  references: [],
});

describe('ruleModelVersions', () => {
  describe('v5 to v6 migration', () => {
    const migrator = createModelVersionTestMigrator({ type: ruleType });

    const migrate = (document: SavedObject) =>
      migrator.migrate({ document, fromVersion: 5, toVersion: 6 }).attributes as Record<
        string,
        unknown
      >;

    it('wraps a string createdBy profile UID into the structured actor', () => {
      expect(migrate(createV5RuleDocument()).createdBy).toEqual({
        profile_uid: 'author_profile_uid',
      });
    });

    it('wraps a string updatedBy profile UID into the structured actor', () => {
      expect(migrate(createV5RuleDocument()).updatedBy).toEqual({
        profile_uid: 'editor_profile_uid',
      });
    });

    it('keeps a null createdBy null for unattributed writes', () => {
      expect(migrate(createV5RuleDocument({ createdBy: null })).createdBy).toBeNull();
    });

    it('keeps a null updatedBy null for unattributed writes', () => {
      expect(migrate(createV5RuleDocument({ updatedBy: null })).updatedBy).toBeNull();
    });

    it('migrates createdBy independently of a null updatedBy', () => {
      const attributes = migrate(createV5RuleDocument({ updatedBy: null }));
      expect(attributes.createdBy).toEqual({ profile_uid: 'author_profile_uid' });
      expect(attributes.updatedBy).toBeNull();
    });

    it('leaves an already-structured actor untouched', () => {
      const document = createV5RuleDocument({ createdBy: { profile_uid: 'already_migrated' } });
      expect(migrate(document).createdBy).toEqual({ profile_uid: 'already_migrated' });
    });

    it('does not backfill an actor when the attribute is absent', () => {
      expect(migrate(createV5RuleDocument({ createdBy: undefined })).createdBy).toBeUndefined();
    });

    it('preserves unrelated attributes unchanged', () => {
      const document = createV5RuleDocument();
      expect(migrate(document)).toEqual({
        ...(document.attributes as Record<string, unknown>),
        createdBy: { profile_uid: 'author_profile_uid' },
        updatedBy: { profile_uid: 'editor_profile_uid' },
      });
    });
  });

  describe('v7 to v8 migration', () => {
    const migrator = createModelVersionTestMigrator({ type: ruleType });

    // Built by running the real v7 migration so the fixture tracks the v7 shape.
    const createV7RuleDocument = (metadata: Record<string, unknown>): SavedObject =>
      migrator.migrate({
        document: createV5RuleDocument({
          metadata,
          createdBy: { profile_uid: 'author_profile_uid' },
          updatedBy: { profile_uid: 'editor_profile_uid' },
        }),
        fromVersion: 6,
        toVersion: 7,
      });

    const migrate = (document: SavedObject) =>
      migrator.migrate({ document, fromVersion: 7, toVersion: 8 }).attributes as Record<
        string,
        unknown
      >;

    it('copies the configuration version counter to the attributes root', () => {
      expect(migrate(createV7RuleDocument({ name: 'test-rule', version: 4 })).version).toBe(4);
    });

    it('backfills the baseline counter for a rule written before versioning', () => {
      expect(migrate(createV7RuleDocument({ name: 'test-rule' })).version).toBe(1);
    });

    it('leaves the legacy metadata.version in place for rollback', () => {
      const document = createV7RuleDocument({ name: 'test-rule', version: 4 });

      expect(migrate(document)).toEqual({
        ...(document.attributes as Record<string, unknown>),
        version: 4,
      });
    });

    it('accepts a migrated rule in the v8 forward compatibility schema', () => {
      const forwardCompatibility = ruleModelVersions['8']?.schemas
        ?.forwardCompatibility as ObjectType;
      const attributes = migrate(createV7RuleDocument({ name: 'test-rule', version: 4 }));

      expect((forwardCompatibility.validate(attributes) as Record<string, unknown>).version).toBe(
        4
      );
    });
  });

  describe('v8 to v9 migration', () => {
    const migrator = createModelVersionTestMigrator({ type: ruleType });

    const createV8RuleDocument = (): SavedObject =>
      migrator.migrate({
        document: createV5RuleDocument({
          metadata: { name: 'test-rule', tags: ['prod'] },
          createdBy: { profile_uid: 'author_profile_uid' },
          updatedBy: { profile_uid: 'editor_profile_uid' },
        }),
        fromVersion: 5,
        toVersion: 8,
      });

    it('leaves existing rules unchanged, since routing_tags is optional', () => {
      const document = createV8RuleDocument();
      const migrated = migrator.migrate({ document, fromVersion: 8, toVersion: 9 });

      expect(migrated.attributes).toEqual(document.attributes);
    });

    it('accepts routing tags in the v9 forward compatibility schema', () => {
      const forwardCompatibility = ruleModelVersions['9']?.schemas
        ?.forwardCompatibility as ObjectType;
      const attributes = {
        ...(createV8RuleDocument().attributes as Record<string, unknown>),
        metadata: { name: 'test-rule', tags: ['prod'], routing_tags: ['sre'] },
      };

      expect(
        (forwardCompatibility.validate(attributes) as { metadata: Record<string, unknown> })
          .metadata.routing_tags
      ).toEqual(['sre']);
    });

    it('drops routing tags when a v8 node reads a v9 rule', () => {
      const forwardCompatibility = ruleModelVersions['8']?.schemas
        ?.forwardCompatibility as ObjectType;
      const attributes = {
        ...(createV8RuleDocument().attributes as Record<string, unknown>),
        metadata: { name: 'test-rule', tags: ['prod'], routing_tags: ['sre'] },
      };

      expect(
        (forwardCompatibility.validate(attributes) as { metadata: Record<string, unknown> })
          .metadata
      ).toEqual({ name: 'test-rule', tags: ['prod'] });
    });
  });

  describe('v9 to v10 migration', () => {
    const migrator = createModelVersionTestMigrator({ type: ruleType });

    const createV9RuleDocument = (): SavedObject =>
      migrator.migrate({
        document: createV5RuleDocument({
          metadata: { name: 'test-rule', tags: ['prod'] },
          createdBy: { profile_uid: 'author_profile_uid' },
          updatedBy: { profile_uid: 'editor_profile_uid' },
        }),
        fromVersion: 5,
        toVersion: 9,
      });

    it('leaves existing rules unchanged, since metadata.template is optional', () => {
      const document = createV9RuleDocument();
      const migrated = migrator.migrate({ document, fromVersion: 9, toVersion: 10 });

      expect(migrated.attributes).toEqual(document.attributes);
    });

    it('accepts a template in the v10 forward compatibility schema', () => {
      const forwardCompatibility = ruleModelVersions['10']?.schemas
        ?.forwardCompatibility as ObjectType;
      const attributes = {
        ...(createV9RuleDocument().attributes as Record<string, unknown>),
        metadata: { name: 'test-rule', template: { id: 'template-1' } },
      };

      expect(
        (forwardCompatibility.validate(attributes) as { metadata: Record<string, unknown> })
          .metadata.template
      ).toEqual({ id: 'template-1' });
    });

    it('drops the template when a v9 node reads a v10 rule', () => {
      const forwardCompatibility = ruleModelVersions['9']?.schemas
        ?.forwardCompatibility as ObjectType;
      const attributes = {
        ...(createV9RuleDocument().attributes as Record<string, unknown>),
        metadata: { name: 'test-rule', template: { id: 'template-1' } },
      };

      expect(
        (forwardCompatibility.validate(attributes) as { metadata: Record<string, unknown> })
          .metadata
      ).toEqual({ name: 'test-rule' });
    });
  });

  describe('v10 to v11 migration', () => {
    const migrator = createModelVersionTestMigrator({ type: ruleType });

    const createV10RuleDocument = (): SavedObject =>
      migrator.migrate({
        document: createV5RuleDocument({
          metadata: { name: 'test-rule', tags: ['prod'], template: { id: 'template-1' } },
          createdBy: { profile_uid: 'author_profile_uid' },
          updatedBy: { profile_uid: 'editor_profile_uid' },
        }),
        fromVersion: 5,
        toVersion: 10,
      });

    it('indexes metadata.template.id as a keyword', () => {
      expect(ruleModelVersions['11']?.changes).toEqual([
        {
          type: 'mappings_addition',
          addedMappings: {
            metadata: {
              properties: {
                template: { properties: { id: { type: 'keyword', ignore_above: 256 } } },
              },
            },
          },
        },
      ]);
    });

    it('declares the same mapping on the type as the model version adds', () => {
      expect(ruleMappings.properties?.metadata).toMatchObject({
        properties: {
          template: { properties: { id: { type: 'keyword', ignore_above: 256 } } },
        },
      });
    });

    it('leaves existing rules unchanged', () => {
      const document = createV10RuleDocument();
      const migrated = migrator.migrate({ document, fromVersion: 10, toVersion: 11 });

      expect(migrated.attributes).toEqual(document.attributes);
    });

    it('keeps the template in the v11 forward compatibility schema', () => {
      const forwardCompatibility = ruleModelVersions['11']?.schemas
        ?.forwardCompatibility as ObjectType;
      const attributes = createV10RuleDocument().attributes as Record<string, unknown>;

      expect(
        (forwardCompatibility.validate(attributes) as { metadata: Record<string, unknown> })
          .metadata.template
      ).toEqual({ id: 'template-1' });
    });
  });

  describe('v11 to v12 migration', () => {
    const migrator = createModelVersionTestMigrator({ type: ruleType });

    const createV11RuleDocument = (): SavedObject<
      TypeOf<typeof ruleSavedObjectAttributesSchemaV8>
    > =>
      migrator.migrate({
        document: createV5RuleDocument({
          metadata: { name: 'test-rule', tags: ['prod'], template: { id: 'template-1' } },
          createdBy: { profile_uid: 'author_profile_uid' },
          updatedBy: { profile_uid: 'editor_profile_uid' },
        }),
        fromVersion: 5,
        toVersion: 11,
      });

    it('uses schema v9 without mapping changes or backfills', () => {
      expect(ruleModelVersions['12']?.changes).toEqual([]);
      expect(ruleModelVersions['12']?.schemas?.create).toBe(ruleSavedObjectAttributesSchemaV9);
      expect(ruleMappings.properties).not.toHaveProperty('reason');
    });

    it('leaves existing rules unchanged without adding a reason', () => {
      const document = createV11RuleDocument();
      const migrated = migrator.migrate({ document, fromVersion: 11, toVersion: 12 });

      expect(migrated.attributes).toEqual(document.attributes);
      expect(ruleSavedObjectAttributesSchemaV9.validate(migrated.attributes)).not.toHaveProperty(
        'reason'
      );
    });

    it('retains the reason and ignores future fields in forward compatibility validation', () => {
      const forwardCompatibility = ruleModelVersions['12']?.schemas
        ?.forwardCompatibility as ObjectType;
      const attributes = {
        ...createV11RuleDocument().attributes,
        reason: { template: 'CPU on {{data.host.name}} was {{data.cpu_pct}}%.' },
      };

      expect(forwardCompatibility.validate({ ...attributes, future_field: true })).toEqual(
        ruleSavedObjectAttributesSchemaV9.validate(attributes)
      );
      expect(
        forwardCompatibility.validate({
          ...attributes,
          reason: { ...attributes.reason, future_field: true },
        })
      ).toEqual(ruleSavedObjectAttributesSchemaV9.validate(attributes));
    });

    it('strips the reason when rolling back to v11', () => {
      const document = createV11RuleDocument();
      const migrated = migrator.migrate({
        document: {
          ...document,
          attributes: {
            ...document.attributes,
            reason: { template: 'CPU on {{data.host.name}} was {{data.cpu_pct}}%.' },
          },
        },
        fromVersion: 12,
        toVersion: 11,
      });

      expect(migrated.attributes).toEqual(document.attributes);
    });
  });

  describe('v12 to v13 migration', () => {
    const migrator = createModelVersionTestMigrator({ type: ruleType });

    it('indexes metadata.builder_type as a keyword', () => {
      expect(ruleModelVersions['13']?.changes).toEqual([
        {
          type: 'mappings_addition',
          addedMappings: {
            metadata: {
              properties: { builder_type: { type: 'keyword', ignore_above: 256 } },
            },
          },
        },
      ]);
      expect(ruleModelVersions['13']?.schemas?.create).toBe(ruleSavedObjectAttributesSchemaV9);
    });

    it('declares the same mapping on the type as the model version adds', () => {
      expect(ruleMappings.properties?.metadata).toMatchObject({
        properties: { builder_type: { type: 'keyword', ignore_above: 256 } },
      });
    });

    it('leaves existing rules unchanged', () => {
      const document = migrator.migrate({
        document: createV5RuleDocument({
          metadata: { name: 'test-rule', tags: ['prod'], builder_type: 'threshold' },
          createdBy: { profile_uid: 'author_profile_uid' },
          updatedBy: { profile_uid: 'editor_profile_uid' },
        }),
        fromVersion: 5,
        toVersion: 12,
      });
      const migrated = migrator.migrate({ document, fromVersion: 12, toVersion: 13 });

      expect(migrated.attributes).toEqual(document.attributes);
    });
  });

  // The actor is a nested object, so these pin that `unknowns: 'ignore'` on the
  // attributes schema reaches it. It does: config-schema maps the option to Joi's
  // `stripUnknown`, which cascades to children that do not override it. Without
  // that, a v6 node could not read a rule whose actor a newer node had extended.
  describe('v6 forward compatibility', () => {
    const forwardCompatibility = ruleModelVersions['6']?.schemas
      ?.forwardCompatibility as ObjectType;

    const validate = (attributes: Record<string, unknown>) =>
      forwardCompatibility.validate(attributes) as Record<string, unknown>;

    const v6Attributes = (actor: Record<string, unknown>) => ({
      ...(createV5RuleDocument().attributes as Record<string, unknown>),
      createdBy: actor,
      updatedBy: null,
    });

    it('drops identity fields a newer node added to the actor', () => {
      expect(
        validate(v6Attributes({ profile_uid: 'author_profile_uid', username: 'author' })).createdBy
      ).toEqual({ profile_uid: 'author_profile_uid' });
    });

    it('keeps the actor intact when it carries no extra fields', () => {
      expect(validate(v6Attributes({ profile_uid: 'author_profile_uid' })).createdBy).toEqual({
        profile_uid: 'author_profile_uid',
      });
    });
  });
});
