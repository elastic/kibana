/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { LOCAL_INDICES } from '../../../common/indices';
import {
  attributeSessionsColumn,
  attributeSessionsQuery,
  attributeValuesQuery,
  esqlFieldName,
} from './attribute_queries';

const params = { serviceName: 'shop', indices: LOCAL_INDICES };

describe('esqlFieldName', () => {
  it('quotes a name so that a dash or a dot does not end it, and doubles a backtick', () => {
    expect(esqlFieldName('attributes.elastic.attributes.brand-name')).toBe(
      '`attributes.elastic.attributes.brand-name`'
    );
    expect(esqlFieldName('a`b')).toBe('`a``b`');
  });
});

describe('attributeSessionsQuery', () => {
  const fields = ['attributes.elastic.attributes.brand', 'attributes.elastic.user.attributes.plan'];

  it('counts the sessions that have each field in one row, in the application only', () => {
    const { query } = attributeSessionsQuery({ ...params, fields }).toRequest();

    expect(query).toContain('"shop"');
    expect(query).toContain('attributes.session.id IS NOT NULL');
    expect(query).toContain(
      `${attributeSessionsColumn(0)} = COUNT_DISTINCT(attributes.session.id) WHERE \`attributes.elastic.attributes.brand\` IS NOT NULL`
    );
    expect(query).toContain(
      `${attributeSessionsColumn(1)} = COUNT_DISTINCT(attributes.session.id) WHERE \`attributes.elastic.user.attributes.plan\` IS NOT NULL`
    );
  });

  it('reads a field that an index does not map as no value', () => {
    expect(attributeSessionsQuery({ ...params, fields }).toRequest().query).toContain(
      'SET unmapped_fields = "nullify"'
    );
  });

  it('keeps the environment and the Overview filters', () => {
    const { query } = attributeSessionsQuery({
      ...params,
      environment: 'production',
      filters: { browser: [{ value: 'Chrome', exclude: false }] },
      fields,
    }).toRequest();

    expect(query).toContain('production');
    expect(query).toContain('Chrome');
  });
});

describe('attributeValuesQuery', () => {
  const field = 'attributes.elastic.attributes.brand';

  it('ranks the values of the field by sessions, those that have it only', () => {
    const { query } = attributeValuesQuery({ ...params, field, limit: 7 }).toRequest();

    expect(query).toContain(`\`${field}\` IS NOT NULL`);
    expect(query).toContain(
      `STATS sessions = COUNT_DISTINCT(attributes.session.id) BY value = TO_STRING(\`${field}\`)`
    );
    expect(query).toContain('SORT sessions DESC, value ASC');
    expect(query).toContain('LIMIT 7');
  });
});
