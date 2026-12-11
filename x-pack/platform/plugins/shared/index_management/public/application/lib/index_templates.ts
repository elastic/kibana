/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import queryString from 'query-string';
import type { Location } from 'history';

import type { TemplateDeserialized } from '../../../common';

export const getIsLegacyFromQueryParams = (location: Location): boolean => {
  const { legacy } = queryString.parse(location.search.substring(1));

  if (!Boolean(legacy) || typeof legacy !== 'string') {
    return false;
  }

  return legacy === 'true';
};

/**
 * Builds the default value for a cloned template, dropping the `managed` and `managed_by`
 * `_meta` markers so the clone is not treated as a managed template.
 */
export const getClonedTemplate = (
  templateToClone: TemplateDeserialized,
  name: string
): TemplateDeserialized => {
  const { _meta, _kbnMeta, ...rest } = templateToClone;
  const { managed: _managed, managed_by: _managedBy, ...remainingMeta } = _meta ?? {};
  const hasRemainingMeta = Object.keys(remainingMeta).length > 0;

  return {
    ...rest,
    name,
    ...(hasRemainingMeta ? { _meta: remainingMeta } : {}),
    _kbnMeta: {
      ..._kbnMeta,
      type: _kbnMeta.type === 'managed' ? 'default' : _kbnMeta.type,
    },
  };
};
