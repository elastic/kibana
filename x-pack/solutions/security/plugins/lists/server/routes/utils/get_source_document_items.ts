/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ExceptionAppliesTo } from '@kbn/securitysolution-exceptions-common/esql_output_columns';
import { isEsqlOutputColumnsItem } from '@kbn/securitysolution-exceptions-common/esql_output_columns';

/**
 * Keeps the items that apply to the source documents. An item on the ES|QL output columns names a column that the source documents do not have. A filter on the source documents for it would exclude every event.
 */
export const getSourceDocumentItems = <T extends { applies_to?: ExceptionAppliesTo | null }>(
  items: T[]
): T[] => items.filter((item) => !isEsqlOutputColumnsItem(item));
