/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { savedObjectsClientMock } from '@kbn/core/server/mocks';
import type { SavedObject, SavedObjectsFindResponse } from '@kbn/core/server';
import {
  CASE_FIELD_DEFINITION_SAVED_OBJECT,
  MAX_EXTENDED_FIELD_VALUE_BYTES,
  MAX_FIELD_DEFINITIONS_PER_OWNER,
} from '../../../common/constants';
import { FieldDefinitionsService } from '.';
import type { FieldDefinition } from '../../../common/types/domain/field_definition/v1';

const makeFieldDefinitionSO = (
  overrides: Partial<FieldDefinition> = {}
): SavedObject<FieldDefinition> => ({
  id: 'fd-1',
  type: CASE_FIELD_DEFINITION_SAVED_OBJECT,
  references: [],
  attributes: {
    fieldDefinitionId: 'fd-1',
    name: 'my_field',
    owner: 'securitySolution',
    definition: 'name: my_field\ncontrol: INPUT_TEXT\ntype: keyword\n',
    ...overrides,
  },
});

const definitionWithDefault = (defaultValue: string): string =>
  `name: my_field\ncontrol: INPUT_TEXT\ntype: keyword\nmetadata:\n  default: ${defaultValue}\n`;

describe('FieldDefinitionsService', () => {
  let soClient: ReturnType<typeof savedObjectsClientMock.create>;
  let refreshAnalyticsV2DataView: jest.Mock;
  let service: FieldDefinitionsService;

  beforeEach(() => {
    soClient = savedObjectsClientMock.create();
    refreshAnalyticsV2DataView = jest.fn();
    service = new FieldDefinitionsService({
      unsecuredSavedObjectsClient: soClient,
      refreshAnalyticsV2DataView,
    });
  });

  describe('getFieldDefinitions', () => {
    it('keeps punctuation inside quoted owner values', async () => {
      soClient.find.mockResolvedValue({
        saved_objects: [],
        total: 0,
        per_page: MAX_FIELD_DEFINITIONS_PER_OWNER,
        page: 1,
      } as SavedObjectsFindResponse<FieldDefinition>);

      await service.getFieldDefinitions(['a(b){c}:d']);

      expect(soClient.find).toHaveBeenCalledWith(
        expect.objectContaining({
          filter: `${CASE_FIELD_DEFINITION_SAVED_OBJECT}.attributes.owner: "a(b){c}:d"`,
        })
      );
    });

    it('returns an empty result when no owners are provided', async () => {
      const result = await service.getFieldDefinitions([]);
      expect(result).toEqual({ fieldDefinitions: [], total: 0 });
      expect(soClient.find).not.toHaveBeenCalled();
    });

    it('calls find with correct filter for a single owner', async () => {
      const so = makeFieldDefinitionSO();
      soClient.find.mockResolvedValue({
        saved_objects: [so],
        total: 1,
        per_page: MAX_FIELD_DEFINITIONS_PER_OWNER,
        page: 1,
      } as SavedObjectsFindResponse<FieldDefinition>);

      const result = await service.getFieldDefinitions(['securitySolution']);

      expect(soClient.find).toHaveBeenCalledWith(
        expect.objectContaining({
          type: CASE_FIELD_DEFINITION_SAVED_OBJECT,
          filter: `${CASE_FIELD_DEFINITION_SAVED_OBJECT}.attributes.owner: "securitySolution"`,
          perPage: MAX_FIELD_DEFINITIONS_PER_OWNER,
        })
      );
      expect(result.fieldDefinitions).toHaveLength(1);
      expect(result.fieldDefinitions[0]).toEqual(so.attributes);
      expect(result.total).toBe(1);
    });

    it('builds an OR filter for multiple owners', async () => {
      soClient.find.mockResolvedValue({
        saved_objects: [],
        total: 0,
        per_page: MAX_FIELD_DEFINITIONS_PER_OWNER,
        page: 1,
      } as SavedObjectsFindResponse<FieldDefinition>);

      await service.getFieldDefinitions(['securitySolution', 'observability']);

      expect(soClient.find).toHaveBeenCalledWith(
        expect.objectContaining({
          filter: `${CASE_FIELD_DEFINITION_SAVED_OBJECT}.attributes.owner: "securitySolution" OR ${CASE_FIELD_DEFINITION_SAVED_OBJECT}.attributes.owner: "observability"`,
        })
      );
    });

    it('accepts a string owner (not an array)', async () => {
      soClient.find.mockResolvedValue({
        saved_objects: [],
        total: 0,
        per_page: MAX_FIELD_DEFINITIONS_PER_OWNER,
        page: 1,
      } as SavedObjectsFindResponse<FieldDefinition>);

      await service.getFieldDefinitions('securitySolution');

      expect(soClient.find).toHaveBeenCalledWith(
        expect.objectContaining({
          filter: `${CASE_FIELD_DEFINITION_SAVED_OBJECT}.attributes.owner: "securitySolution"`,
        })
      );
    });

    it('filters by isGlobal in application code when isGlobal is true (new isGlobal attribute)', async () => {
      const globalField = makeFieldDefinitionSO({ isGlobal: true });
      const nonGlobalField = makeFieldDefinitionSO({ name: 'non_global', isGlobal: false });
      soClient.find.mockResolvedValue({
        saved_objects: [globalField, nonGlobalField],
        total: 2,
        per_page: MAX_FIELD_DEFINITIONS_PER_OWNER,
        page: 1,
      } as SavedObjectsFindResponse<FieldDefinition>);

      const result = await service.getFieldDefinitions('securitySolution', { isGlobal: true });

      // No KQL isGlobal filter — filtering is done in application code
      expect(soClient.find).toHaveBeenCalledWith(
        expect.objectContaining({
          filter: `${CASE_FIELD_DEFINITION_SAVED_OBJECT}.attributes.owner: "securitySolution"`,
        })
      );
      expect(result.fieldDefinitions).toHaveLength(1);
      expect(result.fieldDefinitions[0].name).toBe('my_field');
    });

    it('orders global fields by their persisted display order', async () => {
      const secondField = makeFieldDefinitionSO({
        name: 'second',
        isGlobal: true,
        displayOrder: 1,
      });
      const firstField = makeFieldDefinitionSO({
        fieldDefinitionId: 'fd-2',
        name: 'first',
        isGlobal: true,
        displayOrder: 0,
      });
      soClient.find.mockResolvedValue({
        saved_objects: [secondField, firstField],
        total: 2,
        per_page: MAX_FIELD_DEFINITIONS_PER_OWNER,
        page: 1,
      } as SavedObjectsFindResponse<FieldDefinition>);

      const result = await service.getFieldDefinitions('securitySolution', { isGlobal: true });

      expect(result.fieldDefinitions.map(({ name }) => name)).toEqual(['first', 'second']);
    });

    it('returns all definitions when isGlobal is false (no filtering)', async () => {
      const fd1 = makeFieldDefinitionSO({ isGlobal: true });
      const fd2 = makeFieldDefinitionSO({ name: 'non_global', isGlobal: false });
      soClient.find.mockResolvedValue({
        saved_objects: [fd1, fd2],
        total: 2,
        per_page: MAX_FIELD_DEFINITIONS_PER_OWNER,
        page: 1,
      } as SavedObjectsFindResponse<FieldDefinition>);

      const result = await service.getFieldDefinitions('securitySolution', { isGlobal: false });

      expect(result.fieldDefinitions).toHaveLength(2);
    });
  });

  describe('getGlobalFieldDefinitionsForSearch', () => {
    it('returns only isGlobal definitions for the given owners', async () => {
      const globalField = makeFieldDefinitionSO({ isGlobal: true });
      const nonGlobalField = makeFieldDefinitionSO({ name: 'non_global', isGlobal: false });
      soClient.find.mockResolvedValue({
        saved_objects: [globalField, nonGlobalField],
        total: 2,
        per_page: 10000,
        page: 1,
      } as SavedObjectsFindResponse<FieldDefinition>);

      const result = await service.getGlobalFieldDefinitionsForSearch({
        owner: ['securitySolution'],
      });

      expect(soClient.find).toHaveBeenCalledWith(
        expect.objectContaining({
          filter: `${CASE_FIELD_DEFINITION_SAVED_OBJECT}.attributes.owner: "securitySolution"`,
          perPage: 10000,
        })
      );
      expect(result).toHaveLength(1);
      expect(result[0].name).toBe('my_field');
    });

    it('fetches all owners when owner is omitted', async () => {
      soClient.find.mockResolvedValue({
        saved_objects: [makeFieldDefinitionSO({ isGlobal: true })],
        total: 1,
        per_page: 10000,
        page: 1,
      } as SavedObjectsFindResponse<FieldDefinition>);

      await service.getGlobalFieldDefinitionsForSearch({});

      expect(soClient.find).toHaveBeenCalledWith(
        expect.objectContaining({
          filter: undefined,
          perPage: 10000,
        })
      );
    });

    it('excludes non-global definitions', async () => {
      soClient.find.mockResolvedValue({
        saved_objects: [makeFieldDefinitionSO({ isGlobal: false })],
        total: 1,
        per_page: 10000,
        page: 1,
      } as SavedObjectsFindResponse<FieldDefinition>);

      const result = await service.getGlobalFieldDefinitionsForSearch({
        owner: ['securitySolution'],
      });

      expect(result).toEqual([]);
    });
  });

  describe('getFieldDefinition', () => {
    it('retrieves a single field definition by id', async () => {
      const so = makeFieldDefinitionSO();
      soClient.get.mockResolvedValue(so);

      const result = await service.getFieldDefinition('fd-1');

      expect(soClient.get).toHaveBeenCalledWith(CASE_FIELD_DEFINITION_SAVED_OBJECT, 'fd-1');
      expect(result).toBe(so);
    });
  });

  describe('getFieldDefinitionSavedObjects', () => {
    it('returns the full saved objects (attributes + version), not bare attributes', async () => {
      const so = makeFieldDefinitionSO();
      soClient.find.mockResolvedValue({
        saved_objects: [{ ...so, version: 'so-version-1' }],
        total: 1,
        per_page: MAX_FIELD_DEFINITIONS_PER_OWNER,
        page: 1,
      } as SavedObjectsFindResponse<FieldDefinition>);

      const result = await service.getFieldDefinitionSavedObjects('securitySolution');

      expect(soClient.find).toHaveBeenCalledWith(
        expect.objectContaining({
          type: CASE_FIELD_DEFINITION_SAVED_OBJECT,
          filter: `${CASE_FIELD_DEFINITION_SAVED_OBJECT}.attributes.owner: "securitySolution"`,
          perPage: MAX_FIELD_DEFINITIONS_PER_OWNER,
        })
      );
      expect(result).toHaveLength(1);
      expect(result[0].version).toBe('so-version-1');
      expect(result[0].attributes).toEqual(so.attributes);
    });

    it('does not apply isGlobal filtering — callers (link resolution) need every definition', async () => {
      soClient.find.mockResolvedValue({
        saved_objects: [
          makeFieldDefinitionSO({ isGlobal: true }),
          makeFieldDefinitionSO({ name: 'non_global', isGlobal: false }),
        ],
        total: 2,
        per_page: MAX_FIELD_DEFINITIONS_PER_OWNER,
        page: 1,
      } as SavedObjectsFindResponse<FieldDefinition>);

      const result = await service.getFieldDefinitionSavedObjects('securitySolution');

      expect(result).toHaveLength(2);
    });

    it('pages past a single perPage when the owner has more definitions than the cap', async () => {
      const pageOne = Array.from({ length: MAX_FIELD_DEFINITIONS_PER_OWNER }, (_, i) =>
        makeFieldDefinitionSO({ fieldDefinitionId: `page1-${i}`, name: `field_${i}` })
      );
      const pageTwo = [
        makeFieldDefinitionSO({ fieldDefinitionId: 'page2-0', name: 'field_extra' }),
      ];
      const total = pageOne.length + pageTwo.length;

      soClient.find
        .mockResolvedValueOnce({
          saved_objects: pageOne,
          total,
          per_page: MAX_FIELD_DEFINITIONS_PER_OWNER,
          page: 1,
        } as SavedObjectsFindResponse<FieldDefinition>)
        .mockResolvedValueOnce({
          saved_objects: pageTwo,
          total,
          per_page: MAX_FIELD_DEFINITIONS_PER_OWNER,
          page: 2,
        } as SavedObjectsFindResponse<FieldDefinition>);

      const result = await service.getFieldDefinitionSavedObjects('securitySolution');

      expect(soClient.find).toHaveBeenCalledTimes(2);
      expect(soClient.find).toHaveBeenNthCalledWith(2, expect.objectContaining({ page: 2 }));
      expect(result).toHaveLength(total);
    });
  });

  describe('createFieldDefinition', () => {
    it('creates a saved object with a generated id', async () => {
      const so = makeFieldDefinitionSO();
      soClient.create.mockResolvedValue(so);

      const input = {
        name: 'my_field',
        owner: 'securitySolution' as const,
        definition: 'name: my_field\ncontrol: INPUT_TEXT\ntype: keyword\n',
      };
      const result = await service.createFieldDefinition(input);

      expect(soClient.create).toHaveBeenCalledWith(
        CASE_FIELD_DEFINITION_SAVED_OBJECT,
        expect.objectContaining({ name: 'my_field', owner: 'securitySolution' }),
        expect.objectContaining({ id: expect.any(String) })
      );
      expect(result).toBe(so);
    });

    it('stores the generated id as fieldDefinitionId in attributes', async () => {
      const so = makeFieldDefinitionSO();
      soClient.create.mockResolvedValue(so);

      await service.createFieldDefinition({
        name: 'my_field',
        owner: 'securitySolution',
        definition: 'name: my_field\ncontrol: INPUT_TEXT\ntype: keyword\n',
      });

      const [, attributes, options] = soClient.create.mock.calls[0];
      expect((attributes as FieldDefinition).fieldDefinitionId).toBe(options!.id);
    });

    it('appends a new global field after the existing global fields', async () => {
      const existingField = makeFieldDefinitionSO({ isGlobal: true, displayOrder: 0 });
      soClient.find.mockResolvedValue({
        saved_objects: [existingField],
        total: 1,
        per_page: MAX_FIELD_DEFINITIONS_PER_OWNER,
        page: 1,
      } as SavedObjectsFindResponse<FieldDefinition>);
      soClient.create.mockResolvedValue(makeFieldDefinitionSO({ isGlobal: true, displayOrder: 1 }));

      await service.createFieldDefinition({
        name: 'my_field',
        owner: 'securitySolution',
        definition: 'name: my_field\ncontrol: INPUT_TEXT\ntype: keyword\n',
        isGlobal: true,
      });

      expect(soClient.create).toHaveBeenCalledWith(
        CASE_FIELD_DEFINITION_SAVED_OBJECT,
        expect.objectContaining({ displayOrder: 1, isGlobal: true }),
        expect.anything()
      );
    });

    it('refreshes the analytics v2 data view after creating', async () => {
      soClient.create.mockResolvedValue(makeFieldDefinitionSO());

      await service.createFieldDefinition({
        name: 'my_field',
        owner: 'securitySolution',
        definition: 'name: my_field\ncontrol: INPUT_TEXT\ntype: keyword\n',
      });

      expect(refreshAnalyticsV2DataView).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['a library reference', '$ref: existing_field\n'],
      [
        'an invalid typed default',
        'name: my_field\ncontrol: TOGGLE\ntype: boolean\nmetadata:\n  default: "true"\n',
      ],
    ])('rejects %s before creating', async (_description, definition) => {
      await expect(
        service.createFieldDefinition({
          name: 'my_field',
          owner: 'securitySolution',
          definition,
        })
      ).rejects.toThrow('Invalid field definition:');

      expect(soClient.create).not.toHaveBeenCalled();
    });

    it('rejects malformed YAML before creating', async () => {
      await expect(
        service.createFieldDefinition({
          name: 'my_field',
          owner: 'securitySolution',
          definition: ': {not valid yaml',
        })
      ).rejects.toThrow('Invalid YAML definition');

      expect(soClient.create).not.toHaveBeenCalled();
    });

    it('rejects a default that exceeds the extended-field byte limit', async () => {
      const defaultValue = '界'.repeat(Math.floor(MAX_EXTENDED_FIELD_VALUE_BYTES / 3) + 1);

      await expect(
        service.createFieldDefinition({
          name: 'my_field',
          owner: 'securitySolution',
          definition: definitionWithDefault(defaultValue),
        })
      ).rejects.toThrow(
        `Field definition "my_field" default exceeds the maximum size of ${MAX_EXTENDED_FIELD_VALUE_BYTES} bytes`
      );

      expect(soClient.create).not.toHaveBeenCalled();
    });

    it('allows a multibyte default exactly at the extended-field byte limit', async () => {
      const cjkCharacter = '界';
      const defaultValue = cjkCharacter.repeat(
        MAX_EXTENDED_FIELD_VALUE_BYTES / new TextEncoder().encode(cjkCharacter).byteLength
      );
      soClient.create.mockResolvedValue(makeFieldDefinitionSO());

      await service.createFieldDefinition({
        name: 'my_field',
        owner: 'securitySolution',
        definition: definitionWithDefault(defaultValue),
      });

      expect(soClient.create).toHaveBeenCalledTimes(1);
    });

    describe('serverManaged (migration / configuration-mirroring only)', () => {
      it('uses the server-managed id instead of generating one', async () => {
        soClient.create.mockResolvedValue(makeFieldDefinitionSO());

        await service.createFieldDefinition(
          {
            name: 'my_field',
            owner: 'securitySolution',
            definition: 'name: my_field\ncontrol: INPUT_TEXT\ntype: keyword\n',
          },
          { id: 'deterministic-id' }
        );

        expect(soClient.create).toHaveBeenCalledWith(
          CASE_FIELD_DEFINITION_SAVED_OBJECT,
          expect.objectContaining({ fieldDefinitionId: 'deterministic-id' }),
          { id: 'deterministic-id' }
        );
      });

      it('persists the server-managed legacyKey link on the created attributes', async () => {
        soClient.create.mockResolvedValue(makeFieldDefinitionSO({ legacyKey: 'legacy_priority' }));

        await service.createFieldDefinition(
          {
            name: 'priority',
            owner: 'securitySolution',
            definition: 'name: priority\ncontrol: INPUT_TEXT\ntype: keyword\n',
          },
          { legacyKey: 'legacy_priority' }
        );

        expect(soClient.create).toHaveBeenCalledWith(
          CASE_FIELD_DEFINITION_SAVED_OBJECT,
          expect.objectContaining({ legacyKey: 'legacy_priority' }),
          expect.anything()
        );
      });

      it('omits legacyKey from the persisted attributes when not provided', async () => {
        soClient.create.mockResolvedValue(makeFieldDefinitionSO());

        await service.createFieldDefinition({
          name: 'my_field',
          owner: 'securitySolution',
          definition: 'name: my_field\ncontrol: INPUT_TEXT\ntype: keyword\n',
        });

        const [, attributes] = soClient.create.mock.calls[0];
        expect(attributes as FieldDefinition).not.toHaveProperty('legacyKey');
      });
    });
  });

  describe('updateFieldDefinition', () => {
    it('calls update then re-fetches the saved object', async () => {
      const so = makeFieldDefinitionSO({ name: 'updated_field' });
      soClient.update.mockResolvedValue(so as never);
      soClient.get.mockResolvedValue(so);

      const result = await service.updateFieldDefinition('fd-1', {
        name: 'updated_field',
        owner: 'securitySolution',
        definition: 'name: updated_field\ncontrol: INPUT_TEXT\ntype: keyword\n',
      });

      expect(soClient.update).toHaveBeenCalledWith(
        CASE_FIELD_DEFINITION_SAVED_OBJECT,
        'fd-1',
        expect.objectContaining({ name: 'updated_field' }),
        { version: undefined }
      );
      expect(soClient.get).toHaveBeenCalledWith(CASE_FIELD_DEFINITION_SAVED_OBJECT, 'fd-1');
      expect(result).toBe(so);
    });

    it('forwards options.version for optimistic concurrency', async () => {
      const so = makeFieldDefinitionSO({ name: 'updated_field' });
      soClient.update.mockResolvedValue(so as never);
      soClient.get.mockResolvedValue(so);

      await service.updateFieldDefinition(
        'fd-1',
        {
          name: 'updated_field',
          owner: 'securitySolution',
          definition: 'name: updated_field\ncontrol: INPUT_TEXT\ntype: keyword\n',
        },
        { version: 'v9' }
      );

      expect(soClient.update).toHaveBeenCalledWith(
        CASE_FIELD_DEFINITION_SAVED_OBJECT,
        'fd-1',
        expect.objectContaining({ name: 'updated_field' }),
        { version: 'v9' }
      );
    });

    it('refreshes the analytics v2 data view after updating', async () => {
      const so = makeFieldDefinitionSO({ name: 'updated_field' });
      soClient.update.mockResolvedValue(so as never);
      soClient.get.mockResolvedValue(so);

      await service.updateFieldDefinition('fd-1', {
        name: 'updated_field',
        owner: 'securitySolution',
        definition: 'name: updated_field\ncontrol: INPUT_TEXT\ntype: keyword\n',
      });

      expect(refreshAnalyticsV2DataView).toHaveBeenCalledTimes(1);
    });

    it('rejects an updated default that exceeds the extended-field byte limit', async () => {
      const defaultValue = '界'.repeat(Math.floor(MAX_EXTENDED_FIELD_VALUE_BYTES / 3) + 1);

      await expect(
        service.updateFieldDefinition('fd-1', {
          name: 'my_field',
          owner: 'securitySolution',
          definition: definitionWithDefault(defaultValue),
        })
      ).rejects.toThrow(
        `Field definition "my_field" default exceeds the maximum size of ${MAX_EXTENDED_FIELD_VALUE_BYTES} bytes`
      );

      expect(soClient.update).not.toHaveBeenCalled();
    });
  });

  describe('setLegacyKey', () => {
    it('updates only the legacyKey attribute', async () => {
      soClient.update.mockResolvedValue({} as never);

      await service.setLegacyKey('fd-1', 'legacy_priority');

      expect(soClient.update).toHaveBeenCalledWith(
        CASE_FIELD_DEFINITION_SAVED_OBJECT,
        'fd-1',
        { legacyKey: 'legacy_priority' },
        { version: undefined }
      );
    });

    it('forwards options.version so a concurrent repair/update conflicts instead of overwriting', async () => {
      soClient.update.mockResolvedValue({} as never);

      await service.setLegacyKey('fd-1', 'legacy_priority', { version: 'v3' });

      expect(soClient.update).toHaveBeenCalledWith(
        CASE_FIELD_DEFINITION_SAVED_OBJECT,
        'fd-1',
        { legacyKey: 'legacy_priority' },
        { version: 'v3' }
      );
    });

    it('propagates a version conflict from a concurrent write instead of retrying', async () => {
      soClient.update.mockRejectedValue(new Error('version conflict'));

      await expect(
        service.setLegacyKey('fd-1', 'legacy_priority', { version: 'stale' })
      ).rejects.toThrow('version conflict');
    });

    it('does not refresh the analytics v2 data view — legacyKey has no effect on runtime fields', async () => {
      soClient.update.mockResolvedValue({} as never);

      await service.setLegacyKey('fd-1', 'legacy_priority');

      expect(refreshAnalyticsV2DataView).not.toHaveBeenCalled();
    });

    it('resolves with the saved objects client update response', async () => {
      const updateResponse = { id: 'fd-1', attributes: { legacyKey: 'legacy_priority' } };
      soClient.update.mockResolvedValue(updateResponse as never);

      const result = await service.setLegacyKey('fd-1', 'legacy_priority');

      expect(result).toBe(updateResponse);
    });
  });

  describe('deleteFieldDefinition', () => {
    it('deletes the saved object by id', async () => {
      soClient.delete.mockResolvedValue({});

      await service.deleteFieldDefinition('fd-1');

      expect(soClient.delete).toHaveBeenCalledWith(CASE_FIELD_DEFINITION_SAVED_OBJECT, 'fd-1');
      expect(soClient.update).not.toHaveBeenCalled();
    });

    it('performs a version-guarded no-op update before deleting when options.version is provided', async () => {
      // SO client `delete` has no version/OCC option, so a version-guarded compare-and-swap
      // update is used as a gate: a concurrent write since the caller's read bumps the version
      // and this 409s before the delete is attempted.
      soClient.update.mockResolvedValue({} as never);
      soClient.delete.mockResolvedValue({});

      await service.deleteFieldDefinition('fd-1', { version: 'v4' });

      expect(soClient.update).toHaveBeenCalledWith(
        CASE_FIELD_DEFINITION_SAVED_OBJECT,
        'fd-1',
        {},
        { version: 'v4' }
      );
      expect(soClient.delete).toHaveBeenCalledWith(CASE_FIELD_DEFINITION_SAVED_OBJECT, 'fd-1');
    });

    it('does not delete when the version-guarded update conflicts', async () => {
      soClient.update.mockRejectedValue(new Error('version conflict'));

      await expect(service.deleteFieldDefinition('fd-1', { version: 'stale' })).rejects.toThrow(
        'version conflict'
      );

      expect(soClient.delete).not.toHaveBeenCalled();
    });

    it('refreshes the analytics v2 data view after deleting', async () => {
      soClient.delete.mockResolvedValue({});

      await service.deleteFieldDefinition('fd-1');

      expect(refreshAnalyticsV2DataView).toHaveBeenCalledTimes(1);
    });
  });
});
