/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ToolingLog } from '@kbn/tooling-log';
import type { CloudSessionCache } from './cloud_session_cache';

export interface CloudSamlSessionParams {
  hostname: string;
  kbnHost: string;
  kbnVersion: string;
  email: string;
  password: string;
  log: ToolingLog;
  /** Disk cache for the Cloud session, the session is not reused when it is not set. */
  sessionCache?: CloudSessionCache;
  /** Bypass the cached Cloud token to force a fresh Cloud login. */
  forceNewSession?: boolean;
  cloudLoginRetryBudgetMs?: number;
}

export interface LocalSamlSessionParams {
  kbnHost: string;
  email: string;
  username: string;
  fullname: string;
  role: string;
  serverless?: {
    organizationId: string;
    projectType: string;
    uiamEnabled: boolean;
    /** Built-in UIAM organization roles the user holds, such as `billing-admin`. */
    organizationRoleIds?: string[];
    /** Built-in UIAM project roles the user holds, named without the type prefix, such as `admin`. */
    projectRoles?: string[];
  };
  log: ToolingLog;
}

export interface CustomRealmSamlSessionParams {
  providerName: string;
  kbnHost: string;
  kbnVersion: string;
  email: string;
  username: string;
  fullname: string;
  role: string;
  log: ToolingLog;
}

export interface CreateSamlSessionParams {
  hostname: string;
  email: string;
  password: string;
  log: ToolingLog;
  retryBudgetMs?: number;
  /** Time (epoch milliseconds) up to which a rate limited request is repeated, wins over 'retryBudgetMs'. */
  deadline?: number;
}

export interface SAMLResponseValueParams {
  location: string;
  ecSession: string;
  email: string;
  kbnHost: string;
  log: ToolingLog;
  /** Time (epoch milliseconds) up to which a rate limited request is repeated. */
  deadline?: number;
}

export interface SAMLCallbackParams {
  kbnHost: string;
  samlResponse: string;
  sid?: string;
  log: ToolingLog;
  maxRetryCount?: number;
}

export interface User {
  readonly email: string;
  readonly password: string;
}

export type Role = string;

export interface UserProfile {
  username: string;
  roles: string[];
  full_name: string;
  email: string;
  enabled: boolean;
  elastic_cloud_user: boolean;
}

export interface GetSessionByRole {
  role: string;
  forceNewSession: boolean;
  spaceId?: string;
  organizationRoles?: string[];
  projectRoles?: string[];
}
