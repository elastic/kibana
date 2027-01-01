/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  camelCaseOf,
  enumValuesOf,
  lowerLeadingCapitals,
  readJsonExample,
  schemaOfLearnType,
} from './learn_schema';

const context = { entitiesByPage: new Map([['ti-indicator', 'Indicator']]) };

describe('lowerLeadingCapitals', () => {
  it.each([
    ['ID', 'id'],
    ['EPSS', 'epss'],
    ['Name', 'name'],
    ['CveSupportability', 'cveSupportability'],
    ['IPAddress', 'ipAddress'],
    ['externalID', 'externalID'],
  ])('%s becomes %s', (name, expected) => {
    expect(lowerLeadingCapitals(name)).toBe(expected);
  });
});

describe('camelCaseOf', () => {
  it.each([
    ['machine action id', 'machineActionId'],
    ['machine_id', 'machineId'],
    ['command-index', 'commandIndex'],
    ['TimeStamp', 'timeStamp'],
    ['IP', 'ip'],
  ])('%s becomes %s', (name, expected) => {
    expect(camelCaseOf(name)).toBe(expected);
  });
});

describe('enumValuesOf', () => {
  it.each([
    ['Possible values are: `A`, `B`, and `C`. **Required**', ['A', 'B', 'C']],
    [
      'Allowed values are: **Full**, **Selective**, or **UnManagedDevice**.',
      ['Full', 'Selective', 'UnManagedDevice'],
    ],
    ["Add or Remove. Allowed values are: 'Add' or 'Remove'. **Required**.", ['Add', 'Remove']],
    ['Possible values are: `32-bit`, `64-bit`. Use this property.', ['32-bit', '64-bit']],
    ['Allowed values are PutFile, RunScript, GetFile.', []],
    ['The tag name.', []],
  ])('reads %s', (description, values) => {
    expect(enumValuesOf(description)).toEqual(values);
  });
});

describe('schemaOfLearnType', () => {
  it.each([
    ['String', {}, { type: 'string' }],
    ['Int32', {}, { type: 'integer', format: 'int32' }],
    ['Nullable long', {}, { type: 'integer', format: 'int64', nullable: true }],
    ['DateTimeOffset', {}, { type: 'string', format: 'date-time' }],
    ['Nullable representation Guid', {}, { type: 'string', format: 'uuid', nullable: true }],
    ['Numeric', {}, { type: 'number' }],
    ['String[]', {}, { type: 'array', items: { type: 'string' } }],
    ['List of strings', {}, { type: 'array', items: { type: 'string' } }],
    ['List *String*', {}, { type: 'array', items: { type: 'string' } }],
    ['array[string]', {}, { type: 'array', items: { type: 'string' } }],
    ['Array', {}, { type: 'array', items: {} }],
    ['IpAddress collection', {}, { type: 'array', items: {} }],
    ['Enum', {}, {}],
    ['Class', {}, { type: 'object' }],
    [
      'List&lt;[Indicator](ti-indicator)&gt;',
      {},
      { type: 'array', items: { $ref: '#/components/schemas/Indicator' } },
    ],
  ])('maps %s', (type, _, schema) => {
    expect(schemaOfLearnType(type, '', context)).toEqual(schema);
  });

  it('makes a string or an Enum an enum of the values its description lists', () => {
    expect(schemaOfLearnType('Enum', 'Possible values are: `Low` and `High`.', context)).toEqual({
      type: 'string',
      enum: ['Low', 'High'],
    });
    expect(schemaOfLearnType('String collection', 'Possible values are: **A**.', context)).toEqual({
      type: 'array',
      items: { type: 'string' },
    });
  });
});

describe('readJsonExample', () => {
  it('skips the status line and headers of an http block', () => {
    expect(
      readJsonExample(['HTTP/1.1 200 OK', 'Content-type: application/json', '{ "id": "1" }'])
    ).toEqual({ id: '1' });
  });

  it('drops elisions and the trailing comma they leave', () => {
    expect(readJsonExample(['{ "value": [', '  { "id": 1 },', '  ...', '] }'])).toEqual({
      value: [{ id: 1 }],
    });
  });

  it('drops Markdown escapes and joins a string that wraps', () => {
    expect(
      readJsonExample(['{', '"\\@odata.context": "https://x.com', '/api/\\$metadata\\#Files"', '}'])
    ).toEqual({ '@odata.context': 'https://x.com/api/$metadata#Files' });
  });

  it('keeps JSON escapes', () => {
    expect(readJsonExample(['{ "path": "C:\\\\Temp" }'])).toEqual({ path: 'C:\\Temp' });
  });

  it('gives nothing for an example that is not JSON', () => {
    expect(readJsonExample(['{ "osPlatform": "Windows10" "Windows11" }'])).toBeUndefined();
  });
});
