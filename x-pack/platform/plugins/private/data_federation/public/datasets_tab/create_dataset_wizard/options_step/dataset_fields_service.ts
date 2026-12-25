/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DatasetFormatFormValue } from '../create_dataset_form_state';
import type { FieldDefinition, FieldSet, FieldValueType } from '../types';
import { DatasetField } from './dataset_field';
import csvFields from './field_definitions/csv_fields.json';
import tsvFields from './field_definitions/tsv_fields.json';
import ndjsonFields from './field_definitions/ndjson_fields.json';
import universalFields from './field_definitions/universal_fields.json';

const FIELD_VALUE_TYPES: Readonly<Record<FieldValueType, true>> = {
  string: true,
  boolean: true,
  number: true,
  stringList: true,
};

const isFieldValueType = (value: string): value is FieldValueType =>
  Object.hasOwn(FIELD_VALUE_TYPES, value);

const FIELD_SETS: Readonly<Record<FieldSet, true>> = { common: true, advanced: true };

const isFieldSet = (value: string): value is FieldSet => Object.hasOwn(FIELD_SETS, value);

/** Field definitions as written in a JSON file, before their string enums are checked. */
export type FieldDefinitionJson = ReadonlyArray<
  Omit<FieldDefinition, 'valueType' | 'fieldSet'> & {
    valueType: string;
    fieldSet?: string;
  }
>;

/** Field definition JSON files, keyed by the file type whose settings they configure. */
export type FileTypeFieldsJson = Readonly<Record<'csv' | 'tsv' | 'ndjson', FieldDefinitionJson>>;

const toDatasetFields = (fields: FieldDefinitionJson): readonly DatasetField[] =>
  fields.map(({ valueType, fieldSet, ...definition }) => {
    if (!isFieldValueType(valueType)) {
      throw new Error(`Field definition ${definition.id} has unknown value type ${valueType}`);
    }
    if (fieldSet !== undefined && !isFieldSet(fieldSet)) {
      throw new Error(`Field definition ${definition.id} has unknown field set ${fieldSet}`);
    }
    return new DatasetField({ ...definition, valueType, fieldSet });
  });

/** Throws when a field depends on a field that isn't defined alongside it for a file type. */
const assertFieldDependenciesExist = (fileType: string, fields: readonly DatasetField[]): void => {
  const ids = new Set(fields.map(({ id }) => id));
  for (const { id, validation } of fields) {
    const missing = validation?.field_dependencies?.find((dependency) => !ids.has(dependency));
    if (missing !== undefined) {
      throw new Error(`Field definition ${id} depends on unknown ${fileType} field ${missing}`);
    }
  }
};

/** Loads the field definition JSON files and serves their field lists by file type. */
export class DatasetFieldsService {
  private readonly fileTypeFields: Readonly<
    Record<DatasetFormatFormValue, readonly DatasetField[]>
  >;
  private readonly fieldsByFileType: Readonly<
    Record<DatasetFormatFormValue, readonly DatasetField[]>
  >;
  private readonly universalFields: readonly DatasetField[];
  private readonly allFields: readonly DatasetField[];

  constructor(
    fileTypeFieldsJson: FileTypeFieldsJson = {
      csv: csvFields,
      tsv: tsvFields,
      ndjson: ndjsonFields,
    },
    universalFieldsJson: FieldDefinitionJson = universalFields
  ) {
    const csv = toDatasetFields(fileTypeFieldsJson.csv);
    const tsv = toDatasetFields(fileTypeFieldsJson.tsv);
    const ndjson = toDatasetFields(fileTypeFieldsJson.ndjson);

    this.fileTypeFields = { csv, tsv, ndjson, parquet: [], '': [] };
    this.universalFields = toDatasetFields(universalFieldsJson);
    this.fieldsByFileType = {
      csv: [...csv, ...this.universalFields],
      tsv: [...tsv, ...this.universalFields],
      ndjson: [...ndjson, ...this.universalFields],
      parquet: this.universalFields,
      '': this.universalFields,
    };
    Object.entries(this.fieldsByFileType).forEach(([fileType, fields]) =>
      assertFieldDependenciesExist(fileType, fields)
    );
    // One definition per field id across file types; the first file type defining an id provides it.
    this.allFields = [...csv, ...tsv, ...ndjson, ...this.universalFields].filter(
      (definition, index, definitions) =>
        definitions.findIndex(({ id }) => id === definition.id) === index
    );
  }

  /** Field definitions that configure the settings of a file type, followed by the universal ones. */
  public getFieldDefinitions(fileType: DatasetFormatFormValue): readonly DatasetField[] {
    return this.fieldsByFileType[fileType];
  }

  /** Field definitions specific to a file type, without the universal ones. */
  public getFileTypeFieldDefinitions(fileType: DatasetFormatFormValue): readonly DatasetField[] {
    return this.fileTypeFields[fileType];
  }

  /** Field definitions shared by every file type. */
  public getUniversalFieldDefinitions(): readonly DatasetField[] {
    return this.universalFields;
  }

  /** The fields defined for any file type, one definition per field id. */
  public getAllFieldDefinitions(): readonly DatasetField[] {
    return this.allFields;
  }

  /** Ids of the fields defined for any file type. */
  public getAllFieldDefinitionIds(): readonly string[] {
    return this.allFields.map(({ id }) => id);
  }

  /** Returns the definition with the given id among those specific to a file type. */
  public getFileTypeFieldDefinition(fileType: DatasetFormatFormValue, id: string): DatasetField {
    const definition = this.getFileTypeFieldDefinitions(fileType).find((field) => field.id === id);
    if (!definition) {
      throw new Error(`Unknown ${fileType} field definition: ${id}`);
    }
    return definition;
  }
}
