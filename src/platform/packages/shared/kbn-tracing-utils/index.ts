/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

export { withActiveSpan, type WithActiveSpanOptions } from './src/with_active_span';
export { createWithActiveSpan } from './src/create_with_active_span';
export { isEntrySpan } from './src/is_entry_span';
export {
  withPropagatedSpanAttributes,
  getPropagatedSpanAttributes,
  type PropagatedSpanAttributesOptions,
} from './src/propagated_span_attributes';
