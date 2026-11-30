/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  LEGACY_PACKAGE_POLICY_SAVED_OBJECT_TYPE,
  PACKAGE_POLICY_SAVED_OBJECT_TYPE,
  AGENT_POLICY_SAVED_OBJECT_TYPE,
  LEGACY_AGENT_POLICY_SAVED_OBJECT_TYPE,
} from '../common/constants';

import {
  ASSETS_SAVED_OBJECT_TYPE,
  DOWNLOAD_SOURCE_SAVED_OBJECT_TYPE,
  FLEET_SERVER_HOST_SAVED_OBJECT_TYPE,
  OUTPUT_SAVED_OBJECT_TYPE,
  PACKAGES_SAVED_OBJECT_TYPE,
  PRECONFIGURATION_DELETION_RECORD_SAVED_OBJECT_TYPE,
  FLEET_PROXY_SAVED_OBJECT_TYPE,
  SPACE_SETTINGS_SAVED_OBJECT_TYPE,
  CLOUD_CONNECTOR_SAVED_OBJECT_TYPE,
} from './constants';

// Saved object types that back Fleet features. Used as the broad `read` grant on every
// sub-feature privilege (Fleet routes read cross-type for policy compilation) and as the
// `all`/`read` grant on the top-level Fleet-All privilege, which owns everything.
export const allSavedObjectTypes = [
  OUTPUT_SAVED_OBJECT_TYPE,
  LEGACY_AGENT_POLICY_SAVED_OBJECT_TYPE,
  AGENT_POLICY_SAVED_OBJECT_TYPE,
  LEGACY_PACKAGE_POLICY_SAVED_OBJECT_TYPE,
  PACKAGE_POLICY_SAVED_OBJECT_TYPE,
  PACKAGES_SAVED_OBJECT_TYPE,
  ASSETS_SAVED_OBJECT_TYPE,
  PRECONFIGURATION_DELETION_RECORD_SAVED_OBJECT_TYPE,
  DOWNLOAD_SOURCE_SAVED_OBJECT_TYPE,
  FLEET_SERVER_HOST_SAVED_OBJECT_TYPE,
  FLEET_PROXY_SAVED_OBJECT_TYPE,
  SPACE_SETTINGS_SAVED_OBJECT_TYPE,
  CLOUD_CONNECTOR_SAVED_OBJECT_TYPE,
];

// Per-sub-feature WRITE (`savedObject.all`) sets. The generic `/api/saved_objects` routes are
// authorized against these lists, so granting a sub-feature write on a type it does not own lets a
// role raw-write that type and bypass Fleet's route checks (security#16356). Each sub-feature gets
// write only on the types its own routes write through the request-scoped client; cross-type writes
// that Fleet performs through the internal (security-bypassing) client do not need a grant here.
// `read` stays broad (`allSavedObjectTypes`) for now: Fleet routes read cross-type for compilation,
// and the read-exposure is addressed separately by hiding these types from the generic HTTP API.

// Agent policies own agent-policy and package-policy writes (policy create, copy and delete-cascade
// write package policies through the request-scoped client).
export const agentPoliciesAllSavedObjectTypes = [
  LEGACY_AGENT_POLICY_SAVED_OBJECT_TYPE,
  AGENT_POLICY_SAVED_OBJECT_TYPE,
  LEGACY_PACKAGE_POLICY_SAVED_OBJECT_TYPE,
  PACKAGE_POLICY_SAVED_OBJECT_TYPE,
];

// Settings own the global output/host/proxy/download-source objects and the per-space settings.
export const settingsAllSavedObjectTypes = [
  OUTPUT_SAVED_OBJECT_TYPE,
  DOWNLOAD_SOURCE_SAVED_OBJECT_TYPE,
  FLEET_SERVER_HOST_SAVED_OBJECT_TYPE,
  FLEET_PROXY_SAVED_OBJECT_TYPE,
  SPACE_SETTINGS_SAVED_OBJECT_TYPE,
];

// Integrations (top-level Fleet/Integrations privilege) own package installation and package
// policies, and the cloud-connector objects created alongside integration policies.
export const integrationsAllSavedObjectTypes = [
  LEGACY_PACKAGE_POLICY_SAVED_OBJECT_TYPE,
  PACKAGE_POLICY_SAVED_OBJECT_TYPE,
  PACKAGES_SAVED_OBJECT_TYPE,
  ASSETS_SAVED_OBJECT_TYPE,
  PRECONFIGURATION_DELETION_RECORD_SAVED_OBJECT_TYPE,
  CLOUD_CONNECTOR_SAVED_OBJECT_TYPE,
];

// Agents routes act on Elasticsearch-backed agents, not Fleet saved objects; they only read
// policies, so their `savedObject.all` set is empty.
