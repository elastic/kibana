/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SavedObject, SavedObjectsType } from '@kbn/core-saved-objects-server';
import { createModelVersionTestMigrator } from '@kbn/core-test-helpers-model-versions';
import { EXTERNAL_SOURCE_SAVED_OBJECT_TYPE } from '../../../common/saved_object_types';
import { externalSourceMappings } from '../external_source_mappings';
import {
  externalSourceAttributesSchemaV1,
  externalSourceAttributesSchemaV2,
} from '../schemas/external_source_attributes';
import { externalSourceModelVersions } from './external_source_model_versions';

const externalSourceType: SavedObjectsType = {
  name: EXTERNAL_SOURCE_SAVED_OBJECT_TYPE,
  hidden: true,
  namespaceType: 'multiple-isolated',
  mappings: externalSourceMappings,
  modelVersions: externalSourceModelVersions,
};

type ExternalSourceDocument = SavedObject<Record<string, unknown>>;

const createExternalSourceDocument = (
  overrides: Record<string, unknown> = {}
): ExternalSourceDocument => ({
  id: 'import-1',
  type: EXTERNAL_SOURCE_SAVED_OBJECT_TYPE,
  attributes: {
    type: 'datadog',
    kind: 'alert',
    enabled: true,
    metadata: {
      name: 'Datadog production',
      description: 'Alerts from the production Datadog account',
      tags: ['datadog'],
      routing_tags: ['team-a'],
    },
    connector_id: 'connector-1',
    version: 1,
    createdBy: { profile_uid: 'u_1' },
    updatedBy: { profile_uid: 'u_1' },
    createdAt: '2025-01-01T00:00:00.000Z',
    updatedAt: '2025-01-01T00:00:00.000Z',
    ...overrides,
  },
  references: [{ name: 'connector', type: 'action', id: 'connector-1' }],
});

/** A document as model version 1 stored it, before external sources had an enabled state. */
const createVersion1Document = (): ExternalSourceDocument => {
  const document = createExternalSourceDocument();
  const { enabled: _enabled, ...attributes } = document.attributes;
  return { ...document, attributes };
};

describe('externalSourceModelVersions', () => {
  const migrator = createModelVersionTestMigrator({ type: externalSourceType });

  it('defines model versions 1 and 2', () => {
    expect(Object.keys(externalSourceModelVersions)).toEqual(['1', '2']);
  });

  it('does not change the mappings, because enabled is not searched for', () => {
    const changeTypes = (externalSourceModelVersions['2']?.changes ?? []).map(({ type }) => type);

    expect(changeTypes).toEqual(['data_backfill']);
  });

  describe('model version 1', () => {
    it('has no changes', () => {
      expect(externalSourceModelVersions['1']).toMatchObject({ changes: [] });
    });

    it('keeps the document and its connector reference unchanged', () => {
      const document = createVersion1Document();

      const migrated = migrator.migrate({ document, fromVersion: 0, toVersion: 1 });

      expect(migrated.attributes).toEqual(document.attributes);
      expect(migrated.references).toEqual(document.references);
    });

    it('uses the version 1 attributes for its schemas', () => {
      expect(externalSourceModelVersions['1']?.schemas?.create).toBe(
        externalSourceAttributesSchemaV1
      );
    });
  });

  describe('model version 2', () => {
    it('backfills enabled with true on an existing external source', () => {
      const document = createVersion1Document();

      const migrated = migrator.migrate({ document, fromVersion: 1, toVersion: 2 });

      expect(migrated.attributes).toEqual({ ...document.attributes, enabled: true });
    });

    it('keeps the connector reference', () => {
      const document = createVersion1Document();

      const migrated = migrator.migrate({ document, fromVersion: 1, toVersion: 2 });

      expect(migrated.references).toEqual(document.references);
    });

    it('migrates an external source from before version 1 through both versions', () => {
      const document = createVersion1Document();

      const migrated = migrator.migrate({ document, fromVersion: 0, toVersion: 2 });

      expect(migrated.attributes).toEqual({ ...document.attributes, enabled: true });
    });

    it('migrated documents satisfy the version 2 create schema', () => {
      const migrated = migrator.migrate({
        document: createVersion1Document(),
        fromVersion: 1,
        toVersion: 2,
      });

      expect(() => externalSourceAttributesSchemaV2.validate(migrated.attributes)).not.toThrow();
    });

    it('uses the version 2 attributes for its create schema', () => {
      expect(externalSourceModelVersions['2']?.schemas?.create).toBe(
        externalSourceAttributesSchemaV2
      );
    });
  });

  describe('forward compatibility schema', () => {
    it('drops attributes it does not know when read by an older version', () => {
      const forwardCompatibility = externalSourceAttributesSchemaV2.extends(
        {},
        { unknowns: 'ignore' }
      );
      const { attributes } = createExternalSourceDocument({ added_by_a_newer_version: 'value' });

      expect(forwardCompatibility.validate(attributes)).not.toHaveProperty(
        'added_by_a_newer_version'
      );
    });

    it('keeps enabled', () => {
      const forwardCompatibility = externalSourceAttributesSchemaV2.extends(
        {},
        { unknowns: 'ignore' }
      );
      const { attributes } = createExternalSourceDocument({ enabled: false });

      expect(forwardCompatibility.validate(attributes)).toHaveProperty('enabled', false);
    });
  });

  describe('version 2 attributes', () => {
    it('accepts a valid external source', () => {
      const { attributes } = createExternalSourceDocument();

      expect(() => externalSourceAttributesSchemaV2.validate(attributes)).not.toThrow();
    });

    it('accepts a disabled external source', () => {
      const { attributes } = createExternalSourceDocument({ enabled: false });

      expect(() => externalSourceAttributesSchemaV2.validate(attributes)).not.toThrow();
    });

    it('accepts an external source with only a name in its metadata', () => {
      const { attributes } = createExternalSourceDocument({ metadata: { name: 'Minimal' } });

      expect(() => externalSourceAttributesSchemaV2.validate(attributes)).not.toThrow();
    });

    it.each([
      ['a type over 256 characters', { type: 'a'.repeat(257) }],
      ['a missing type', { type: undefined }],
      ['an unknown kind', { kind: 'rule' }],
      ['a missing enabled', { enabled: undefined }],
      ['a non-boolean enabled', { enabled: 'yes' }],
      ['a missing connector id', { connector_id: undefined }],
      ['a missing version', { version: undefined }],
      ['an empty tags array', { metadata: { name: 'Import', tags: [] } }],
      [
        'more than 100 routing tags',
        {
          metadata: {
            name: 'Import',
            routing_tags: Array.from({ length: 101 }, (_, i) => `t${i}`),
          },
        },
      ],
      ['a name over 256 characters', { metadata: { name: 'x'.repeat(257) } }],
    ])('rejects %s', (_, overrides) => {
      const { attributes } = createExternalSourceDocument(overrides);

      expect(() => externalSourceAttributesSchemaV2.validate(attributes)).toThrow();
    });
  });
});
