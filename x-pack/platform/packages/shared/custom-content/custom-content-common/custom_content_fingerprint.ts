/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import objectHash from 'object-hash';
import type { CustomContentState } from './schema';

/** A short hash of a panel's template and queries, which changes whenever either of them does. */
export const getCustomContentFingerprint = ({
  template = '',
  esql_query: esqlQuery = [],
}: CustomContentState): string => objectHash({ template, esqlQuery });
