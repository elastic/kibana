/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export interface PostFleetSetupResponse {
  isInitialized: boolean;
  nonFatalErrors: Array<{ name: string; message: string }>;
}

export type FleetSetupRunStatus = 'in_progress' | 'completed' | 'failed';

export interface GetFleetStatusResponse {
  isReady: boolean;
  setup?: {
    status: FleetSetupRunStatus;
    non_fatal_errors: Array<{ name: string; message: string }>;
  };
  missing_requirements: Array<
    'security_required' | 'tls_required' | 'api_keys' | 'fleet_admin_user' | 'fleet_server'
  >;
  missing_optional_features: Array<'encrypted_saved_object_encryption_key_required'>;
  package_verification_key_id?: string;
  is_space_awareness_enabled?: boolean;
  is_secrets_storage_enabled?: boolean;
  is_ssl_secrets_storage_enabled?: boolean;
  is_action_secrets_storage_enabled?: boolean;
  is_fips_enabled?: boolean;
}
