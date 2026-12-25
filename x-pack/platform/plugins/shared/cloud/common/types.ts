/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export interface ElasticsearchConfigType {
  elasticsearch_url?: string;
}

export type SolutionType = 'search' | 'elasticsearch' | 'observability' | 'security';
export interface CloudDataAttributes {
  onboardingData: {
    solutionType?: SolutionType;
    token: string;
    security?: CloudSecurityAnswer;
  };
  resourceData?: ResourceData;
}

export interface ResourceData {
  project?: {
    search?: {
      type: 'general' | 'vector' | 'timeseries';
    };
  };
  deployment?: {
    id?: string;
    name?: string;
  };
}
export interface CloudSecurityAnswer {
  useCase: 'siem' | 'cloud' | 'edr' | 'other';
  migration?: {
    value: boolean;
    type?: 'splunk' | 'other';
  };
}

/**
 * What UIAM grants the current user in the Cloud organization.
 */
export interface CloudOrganizationAccess {
  canViewBillingDetails: boolean;
  canInviteOrganizationMembers: boolean;
}

export interface CloudOrganizationAccessResponse {
  /** `null` when Kibana isn't configured to use UIAM. */
  access: CloudOrganizationAccess | null;
}

/**
 * Why the projects route did not call the Cloud projects API.
 */
export type CloudProjectsSkipReason =
  | 'disabled'
  | 'not_serverless'
  | 'uiam_disabled'
  | 'not_uiam_credential'
  | 'api_url_missing';

/**
 * Outcome of one call to the Cloud projects API. It never carries credentials, headers or the response body.
 */
export interface CloudProjectsProbe {
  /**
   * HTTP status of the call that ended the probe: the Cloud API's, or UIAM's when `error` is
   * `token_exchange`. `null` when no response arrived.
   */
  statusCode: number | null;
  /** Number of projects in a successful response, `null` otherwise. */
  itemCount: number | null;
  latencyMs: number;
  /** Set when UIAM did not issue an ephemeral token, or no response arrived from the Cloud API. */
  error: 'token_exchange' | 'timeout' | 'network' | null;
}

export type CloudProjectsResponse =
  | { probe: CloudProjectsProbe; skipped?: never }
  | { probe: null; skipped: CloudProjectsSkipReason };
