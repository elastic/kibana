/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ComponentTemplateDeserialized } from '../../../common';
import { stripManagedMeta } from './strip_managed_meta';

/**
 * Builds the default value for a cloned component template, dropping the `managed` and
 * `managed_by` `_meta` markers so the clone is not treated as a managed component template.
 */
export const getClonedComponentTemplate = (
  componentTemplateToClone: ComponentTemplateDeserialized,
  name: string
): ComponentTemplateDeserialized => {
  const { _meta, _kbnMeta, ...rest } = componentTemplateToClone;
  const remainingMeta = stripManagedMeta(_meta);

  return {
    ...rest,
    name,
    ...(remainingMeta ? { _meta: remainingMeta } : {}),
    _kbnMeta: {
      ..._kbnMeta,
      usedBy: [],
      isManaged: false,
    },
  };
};
