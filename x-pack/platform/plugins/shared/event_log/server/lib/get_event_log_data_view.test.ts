/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { fromKueryExpression, toElasticsearchQuery } from '@kbn/es-query';
import { getEventLogDataView } from './get_event_log_data_view';

const findField = (name: string) =>
  getEventLogDataView().fields.find((field) => field.name === name);

describe('getEventLogDataView', () => {
  test('returns the same data view on every call', () => {
    expect(getEventLogDataView()).toBe(getEventLogDataView());
  });

  test('maps keyword, text, date and number fields', () => {
    expect(findField('rule.name')).toEqual({
      name: 'rule.name',
      type: 'string',
      esTypes: ['keyword'],
      scripted: false,
    });
    expect(findField('message')).toEqual({
      name: 'message',
      type: 'string',
      esTypes: ['text'],
      scripted: false,
    });
    expect(findField('@timestamp')).toEqual({
      name: '@timestamp',
      type: 'date',
      esTypes: ['date'],
      scripted: false,
    });
    expect(findField('event.duration')).toEqual({
      name: 'event.duration',
      type: 'number',
      esTypes: ['long'],
      scripted: false,
    });
  });

  test('does not list object and nested containers as fields', () => {
    expect(findField('event')).toBeUndefined();
    expect(findField('kibana.saved_objects')).toBeUndefined();
  });

  test('marks the children of a nested object with the nested path', () => {
    expect(findField('kibana.saved_objects.id')).toEqual({
      name: 'kibana.saved_objects.id',
      type: 'string',
      esTypes: ['keyword'],
      scripted: false,
      subType: { nested: { path: 'kibana.saved_objects' } },
    });
  });

  test('includes multi-fields with their parent', () => {
    expect(findField('user.name.text')).toEqual({
      name: 'user.name.text',
      type: 'string',
      esTypes: ['text'],
      scripted: false,
      subType: { multi: { parent: 'user.name' } },
    });
  });

  test('converts a wildcard value containing a space on a keyword field to a wildcard query', () => {
    expect(
      toElasticsearchQuery(fromKueryExpression('rule.name: foo bar*'), getEventLogDataView())
    ).toEqual({
      bool: {
        minimum_should_match: 1,
        should: [{ wildcard: { 'rule.name': { value: 'foo bar*' } } }],
      },
    });
  });

  test('converts a nested group on the saved objects field', () => {
    expect(
      toElasticsearchQuery(
        fromKueryExpression('kibana.saved_objects:{ id: foo bar* }'),
        getEventLogDataView()
      )
    ).toEqual({
      nested: {
        path: 'kibana.saved_objects',
        query: {
          bool: {
            minimum_should_match: 1,
            should: [{ wildcard: { 'kibana.saved_objects.id': { value: 'foo bar*' } } }],
          },
        },
        score_mode: 'none',
      },
    });
  });
});
