/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ExportReferencedObjectsResponse } from '@kbn/saved-objects-management-plugin/common';

/** A type's label from a referenced-objects response, or the raw type when the response has none. */
export const getTypeLabel = (
  typeLabels: ExportReferencedObjectsResponse['type_labels'],
  type: string,
  form: 'singular' | 'plural' = 'singular'
): string => typeLabels[type]?.[form] ?? type;
