/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ComponentTemplateDeserialized } from '../../../common';
import { getClonedComponentTemplate } from './component_templates';

const makeComponentTemplate = (
  overrides: Partial<ComponentTemplateDeserialized> = {}
): ComponentTemplateDeserialized => ({
  name: 'my_component',
  version: 2,
  template: { settings: { index: { number_of_shards: 1 } } },
  _kbnMeta: { usedBy: ['index_template_a'], isManaged: false },
  ...overrides,
});

describe('getClonedComponentTemplate', () => {
  it('SHOULD set the new name and keep other fields unchanged', () => {
    const componentTemplate = makeComponentTemplate({
      _kbnMeta: { usedBy: [], isManaged: false },
    });

    expect(getClonedComponentTemplate(componentTemplate, 'my_component-copy')).toEqual({
      ...componentTemplate,
      name: 'my_component-copy',
    });
  });

  it('SHOULD strip managed _meta keys and keep the rest', () => {
    const componentTemplate = makeComponentTemplate({
      _meta: { managed: true, managed_by: 'fleet', package: { name: '1password' } },
      _kbnMeta: { usedBy: [], isManaged: true },
    });

    expect(getClonedComponentTemplate(componentTemplate, 'copy')._meta).toEqual({
      package: { name: '1password' },
    });
  });

  it('SHOULD reset _kbnMeta.isManaged to false and usedBy to empty', () => {
    const componentTemplate = makeComponentTemplate({
      _meta: { managed: true },
      _kbnMeta: { usedBy: ['index_template_a'], isManaged: true },
    });

    expect(getClonedComponentTemplate(componentTemplate, 'copy')._kbnMeta).toEqual({
      usedBy: [],
      isManaged: false,
    });
  });
});
