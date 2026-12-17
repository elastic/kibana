/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TemplateDeserialized } from '../../../common';
import { getClonedTemplate } from './index_templates';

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

describe('getClonedTemplate', () => {
  it('SHOULD set the new name and keep other fields unchanged', () => {
    const template = makeTemplate();

    expect(getClonedTemplate(template, 'my_template-copy')).toEqual({
      ...template,
      name: 'my_template-copy',
    });
  });

  it('SHOULD strip managed _meta keys and keep the rest', () => {
    const template = makeTemplate({
      _meta: { managed: true, managed_by: 'fleet', package: { name: '1password' } },
    });

    expect(getClonedTemplate(template, 'copy')._meta).toEqual({
      package: { name: '1password' },
    });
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
});
