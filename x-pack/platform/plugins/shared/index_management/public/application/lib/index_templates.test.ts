/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Location } from 'history';

import type { TemplateDeserialized } from '../../../common';
import { getClonedTemplate, getIsLegacyFromQueryParams } from './index_templates';

const makeTemplate = (overrides: Partial<TemplateDeserialized> = {}): TemplateDeserialized => ({
  name: 'my_template',
  indexPatterns: ['index-*'],
  version: 3,
  priority: 10,
  allowAutoCreate: 'NO_OVERWRITE',
  indexMode: 'standard',
  dataStream: {},
  template: { settings: { index: { number_of_shards: 1 } } },
  ignoreMissingComponentTemplates: [],
  composedOf: ['component_a'],
  _kbnMeta: {
    type: 'default',
    hasDatastream: false,
    isLegacy: false,
  },
  ...overrides,
});

describe('getIsLegacyFromQueryParams', () => {
  const makeLocation = (search: string) => ({ search }) as Location;

  it('SHOULD return true WHEN legacy=true', () => {
    expect(getIsLegacyFromQueryParams(makeLocation('?legacy=true'))).toBe(true);
  });

  it('SHOULD return false WHEN legacy is not true', () => {
    expect(getIsLegacyFromQueryParams(makeLocation('?legacy=false'))).toBe(false);
  });

  it('SHOULD return false WHEN legacy is missing', () => {
    expect(getIsLegacyFromQueryParams(makeLocation(''))).toBe(false);
  });
});

describe('getClonedTemplate', () => {
  it('SHOULD set the new name and keep other fields unchanged', () => {
    const template = makeTemplate();

    expect(getClonedTemplate(template, 'my_template-copy')).toEqual({
      ...template,
      name: 'my_template-copy',
    });
  });

  it('SHOULD remove managed and managed_by from _meta and keep other keys', () => {
    const template = makeTemplate({
      _meta: { managed: true, managed_by: 'fleet', package: { name: '1password' } },
    });

    expect(getClonedTemplate(template, 'copy')._meta).toEqual({
      package: { name: '1password' },
    });
  });

  it('SHOULD omit _meta WHEN only managed markers existed', () => {
    const template = makeTemplate({ _meta: { managed: true, managed_by: 'fleet' } });

    expect(getClonedTemplate(template, 'copy')).not.toHaveProperty('_meta');
  });

  it('SHOULD omit _meta WHEN the source has no _meta', () => {
    expect(getClonedTemplate(makeTemplate(), 'copy')).not.toHaveProperty('_meta');
  });

  it('SHOULD reset _kbnMeta.type from managed to default and preserve other _kbnMeta fields', () => {
    const template = makeTemplate({
      _kbnMeta: { type: 'managed', hasDatastream: true, isLegacy: false },
    });

    expect(getClonedTemplate(template, 'copy')._kbnMeta).toEqual({
      type: 'default',
      hasDatastream: true,
      isLegacy: false,
    });
  });

  it.each(['system', 'cloudManaged', 'default'] as const)(
    'SHOULD keep _kbnMeta.type %s',
    (type) => {
      const template = makeTemplate({ _kbnMeta: { type, hasDatastream: false } });

      expect(getClonedTemplate(template, 'copy')._kbnMeta.type).toBe(type);
    }
  );

  it('SHOULD not mutate the source template', () => {
    const template = makeTemplate({
      _meta: { managed: true, managed_by: 'fleet', custom: 'value' },
      _kbnMeta: { type: 'managed', hasDatastream: false },
    });
    const snapshot = JSON.parse(JSON.stringify(template));

    getClonedTemplate(template, 'copy');

    expect(template).toEqual(snapshot);
  });
});
