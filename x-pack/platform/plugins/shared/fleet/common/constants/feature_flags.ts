/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** LaunchDarkly flag that gates Fleet calls to the IaC Provisioner. Fallback is false. */
export const ENABLE_IAC_PROVISIONER_FLAG = 'fleet.enableIacProvisioner';

/** LaunchDarkly flag that gates the Restart Agent action in the Fleet UI. Fallback is true. */
export const ENABLE_RESTART_AGENT_ACTION_FLAG = 'fleet.enableRestartAgentAction';

/** Feature flag that gates the OAuth2 authentication method of the Kafka output. Fallback is false. */
export const ENABLE_KAFKA_OAUTH2_AUTH_FLAG = 'fleet.enableKafkaOAuth2Auth';

/** Feature flag that gates the Kerberos authentication method of the Kafka output. Fallback is false. */
export const ENABLE_KAFKA_KERBEROS_AUTH_FLAG = 'fleet.enableKafkaKerberosAuth';

/** LaunchDarkly flag that gates creation and management of OTLP outputs. Fallback is false. */
export const ENABLE_OTLP_OUTPUT_FLAG = 'fleet.enableOtlpOutput';

/**
 * LaunchDarkly flag that makes Fleet also deploy and assign agents to a `<policy id>#sentinel` copy of every
 * agent policy, so version-specific policy code paths are exercised by default. Fallback is false.
 */
export const ENABLE_SENTINEL_POLICY_VERSION_FLAG = 'fleet.enableSentinelPolicyVersion';

/**
 * LaunchDarkly flag that gates the portable Add integration modal, the new integrations catalogue
 * inside it, and the install wizard built in that modal. Fallback is false: the existing
 * Integrations browse page stays the default.
 *
 * Remove this flag when the new catalogue becomes the default and the old browse page is removed.
 */
export const ENABLE_PORTABLE_ADD_INTEGRATIONS_FLAG = 'fleet.enablePortableAddIntegrations';

/**
 * LaunchDarkly flag that gates the first integrations management page: integration rows grouped
 * by group and schema, with their collection configs under each. Fallback is false: today's
 * Installed integrations page stays the default.
 *
 * Remove this flag, with today's Installed integrations page, when the management page becomes
 * the default.
 */
export const ENABLE_INTEGRATIONS_MANAGEMENT_FLAG = 'fleet.enableIntegrationsManagement';
