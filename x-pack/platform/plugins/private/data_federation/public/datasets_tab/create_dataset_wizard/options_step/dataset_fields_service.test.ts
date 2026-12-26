/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  DatasetFieldsService,
  type DatasetFieldsManifestJson,
  type FieldDefinitionJson,
} from './dataset_fields_service';

const field = (id: string, valueType = 'string'): FieldDefinitionJson[number] => ({
  id,
  valueType,
  label: id,
  infoText: id,
});

type FormatFields = Partial<Record<string, FieldDefinitionJson>>;

const manifest = (
  formatFields: FormatFields,
  universalFields: FieldDefinitionJson = []
): DatasetFieldsManifestJson => ({
  forms: {
    dataset: {
      fields: universalFields,
      format: Object.entries(formatFields).map(([name, fields = []]) => ({ name, fields })),
    },
  },
});

const createService = () =>
  new DatasetFieldsService(
    manifest(
      {
        csv: [field('delimiter'), field('header_row', 'boolean')],
        tsv: [field('delimiter'), field('skip_rows', 'number')],
        ndjson: [field('mode')],
      },
      [field('file_exclusions', 'stringList')]
    )
  );

const ids = (definitions: ReadonlyArray<{ id: string }>) => definitions.map(({ id }) => id);

describe('DatasetFieldsService', () => {
  it('returns the file type fields followed by the universal fields', () => {
    const service = createService();

    expect(ids(service.getFieldDefinitions('csv'))).toEqual([
      'delimiter',
      'header_row',
      'file_exclusions',
    ]);
    expect(ids(service.getFieldDefinitions('tsv'))).toEqual([
      'delimiter',
      'skip_rows',
      'file_exclusions',
    ]);
    expect(ids(service.getFieldDefinitions('ndjson'))).toEqual(['mode', 'file_exclusions']);
  });

  it('returns only the universal fields for file types without their own fields', () => {
    const service = createService();

    expect(ids(service.getFieldDefinitions('parquet'))).toEqual(['file_exclusions']);
    expect(ids(service.getFieldDefinitions(''))).toEqual(['file_exclusions']);
  });

  it('returns the same list on every call', () => {
    const service = createService();

    expect(service.getFieldDefinitions('csv')).toBe(service.getFieldDefinitions('csv'));
  });

  it('returns file type fields without the universal fields', () => {
    const service = createService();

    expect(ids(service.getFileTypeFieldDefinitions('tsv'))).toEqual(['delimiter', 'skip_rows']);
    expect(service.getFileTypeFieldDefinitions('parquet')).toEqual([]);
    expect(ids(service.getUniversalFieldDefinitions())).toEqual(['file_exclusions']);
  });

  it('looks up a file type field definition by id', () => {
    const service = createService();

    expect(service.getFileTypeFieldDefinition('tsv', 'skip_rows').valueType).toBe('number');
    expect(() => service.getFileTypeFieldDefinition('csv', 'skip_rows')).toThrow(
      'Unknown csv field definition: skip_rows'
    );
  });

  it('returns one definition per field id across file types', () => {
    expect(ids(createService().getAllFieldDefinitions())).toEqual([
      'delimiter',
      'header_row',
      'skip_rows',
      'mode',
      'file_exclusions',
    ]);
  });

  it('throws when a field has an unknown value type', () => {
    expect(() => new DatasetFieldsService(manifest({ csv: [field('delimiter', 'date')] }))).toThrow(
      'Field definition delimiter has unknown value type date'
    );
  });

  it('throws when a field depends on a field not defined for its file type', () => {
    expect(
      () =>
        new DatasetFieldsService(
          manifest({
            csv: [{ ...field('quote'), validation: { field_dependencies: ['delimiter'] } }],
          })
        )
    ).toThrow('Field definition quote depends on unknown csv field delimiter');
  });

  it('accepts a dependency on a universal field', () => {
    expect(
      () =>
        new DatasetFieldsService(
          manifest(
            { csv: [{ ...field('quote'), validation: { field_dependencies: ['delimiter'] } }] },
            [field('delimiter')]
          )
        )
    ).not.toThrow();
  });

  it('loads a field without a label or info text, labeled by its id', () => {
    const service = new DatasetFieldsService(
      manifest({ csv: [{ id: 'comment', valueType: 'string' }] })
    );

    expect(service.getFileTypeFieldDefinition('csv', 'comment').getLabel()).toBe('comment');
  });

  it('throws when the manifest names an unknown format', () => {
    expect(() => new DatasetFieldsService(manifest({ orc: [] }))).toThrow(
      'Field definitions name unknown format orc'
    );
  });

  it('throws when the manifest lists a format more than once', () => {
    const csv = { name: 'csv', fields: [] };
    expect(
      () => new DatasetFieldsService({ forms: { dataset: { fields: [], format: [csv, csv] } } })
    ).toThrow('Field definitions list format csv more than once');
  });

  it('returns the fields of a format followed by the universal fields', () => {
    const service = new DatasetFieldsService(
      manifest({ parquet: [field('row_group')] }, [field('file_exclusions', 'stringList')])
    );

    expect(ids(service.getFieldDefinitions('parquet'))).toEqual(['row_group', 'file_exclusions']);
    expect(ids(service.getFieldDefinitions('csv'))).toEqual(['file_exclusions']);
  });

  it('loads the bundled field definitions manifest by default', () => {
    const service = new DatasetFieldsService();

    expect(service.getFileTypeFieldDefinitions('csv').length).toBeGreaterThan(0);
    expect(service.getFileTypeFieldDefinitions('ndjson').length).toBeGreaterThan(0);
    expect(service.getUniversalFieldDefinitions().length).toBeGreaterThan(0);
  });

  it.each(['csv', 'tsv'] as const)('marks only the %s single-character settings', (fileType) => {
    const service = new DatasetFieldsService();
    const escapeCharacterIds = [
      ...service.getFileTypeFieldDefinitions(fileType),
      ...service.getUniversalFieldDefinitions(),
    ]
      .filter(({ escapeCharacter }) => escapeCharacter)
      .map(({ id }) => id);

    expect(escapeCharacterIds).toEqual(['delimiter', 'quote', 'escape']);
  });
});
