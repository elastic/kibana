/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ESQLDataGridAttrs } from './helpers';

let rememberedPreview: ESQLDataGridAttrs | undefined;

export const rememberEsqlPreview = (attrs: ESQLDataGridAttrs): void => {
  rememberedPreview = attrs;
};

export const getRememberedEsqlPreview = (): ESQLDataGridAttrs | undefined => rememberedPreview;
