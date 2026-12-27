/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EsqlResponse } from './factory';

export const rootCount = 'root_count = COUNT(*) WHERE parent_span_id IS NULL';

export const hasRootSpan = ({ columns, values }: EsqlResponse): boolean =>
  values[0][columns.findIndex(({ name }) => name === 'root_count')] > 0;
