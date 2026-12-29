/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export { parseDeclarativeConnectorSpec } from './parse_declarative_connector_spec';
export { materializeDeclarativeConnectorSpec } from './materialize_declarative_connector_spec';
export { executeDeclarativeRequest } from './execute_declarative_request';
export {
  CONDITIONAL_VALUES_FEATURE,
  CONDITIONAL_VALUES_MIN_SCHEMA_VERSION,
  usesConditionalValues,
} from './conditional_values';
export { TemplateRenderError } from './render_template';
export { TEMPLATE_FILTERS_FEATURE, usesTemplateFilters } from './template_filters';
export { DeclarativeConnectorSpecError } from './types';
export type {
  DeclarativeAction,
  DeclarativeConnectorSpec,
  DeclarativeRequest,
  DeclarativeRequestVariant,
  DeclarativeRequestWhen,
} from './types';
export {
  SCHEMA_VERSION_FEATURES,
  SUPPORTED_SCHEMA_VERSION,
  getSchemaVersionFeatureError,
} from './schema_version';
export type { DeclarativeFormatFeature } from './schema_version';
export {
  REQUEST_VARIANTS_FEATURE_KEY,
  selectRequestVariant,
  usesRequestVariants,
} from './request_variants';
