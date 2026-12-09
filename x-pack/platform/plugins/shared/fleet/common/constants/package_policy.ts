/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export const LEGACY_PACKAGE_POLICY_SAVED_OBJECT_TYPE = 'ingest-package-policies';

export const PACKAGE_POLICY_SAVED_OBJECT_TYPE = 'fleet-package-policies';

export const PACKAGE_POLICY_DEFAULT_INDEX_PRIVILEGES = ['auto_configure', 'create_doc'];

export const inputsFormat = {
  Simplified: 'simplified',
  Legacy: 'legacy',
} as const;

export const LICENCE_FOR_MULTIPLE_AGENT_POLICIES = 'enterprise';

export const MAX_REUSABLE_AGENT_POLICIES_PER_PACKAGE_POLICY = 1000;

/** Max entries in a string array variable (e.g. log file `paths`) in the simplified API format. */
export const PACKAGE_POLICY_VARIABLE_STRING_ARRAY_MAX_SIZE = 1000;

/** A valid entry of a package policy's `additional_datastreams_permissions` (reroute processor). */
export const VALIDATE_DATASTREAMS_PERMISSION_REGEX =
  /^(logs|metrics|traces|synthetics|profiles)-(.+)$/;

/** The longest agent condition expression of an integration, input or stream. */
export const PACKAGE_POLICY_CONDITION_MAX_LENGTH = 10000;

export const ACKNOWLEDGE_AGENT_VERSION_INCOMPATIBILITY_DESCRIPTION =
  "When true, create or upgrade the package policy even though some active agents on its agent policies don't satisfy the package's agent version condition. Without it, the request is rejected, because those agents would stop collecting the integration's data. The `force` flag does not bypass this check.";
