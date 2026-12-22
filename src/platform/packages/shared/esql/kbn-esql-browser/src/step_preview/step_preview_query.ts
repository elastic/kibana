/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { appendLimitToQuery, type QueryStep } from '@kbn/esql-utils';

/** How many rows a preview shows. */
export const STEP_PREVIEW_ROWS = 10;

/** The query of a preview. It asks for one row more than is shown, to tell whether there are more. */
export const getStepPreviewQuery = ({ query }: Pick<QueryStep, 'query'>): string =>
  appendLimitToQuery(query, STEP_PREVIEW_ROWS + 1);

/** Every step has a preview. That of the last one shows the first rows of the whole query. */
export const canPreviewStep = (steps: readonly QueryStep[], index: number): boolean =>
  index >= 0 && index < steps.length;
