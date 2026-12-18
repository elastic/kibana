/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// Values that the `login_selector` Scout server config set defines.
export const LOGIN_HELP_TEXT = 'Some-login-help.';
export const SAML1_REALM_NAME = 'saml1';
export const ANONYMOUS_USER = { username: 'anonymous_user', password: 'changeme' } as const;

/** Page that every login with a preserved target URL must land on. */
export const USERS_MANAGEMENT_PATH = '/app/management/security/users';

/** Toast title that the login selector shows when a provider cannot log the user in. */
export const LOGIN_FAILED_TOAST_TITLE = 'Could not perform login.';

/** Login can take a while on a cold local stack, because Kibana loads the target app first. */
export const LOGIN_TIMEOUT_MS = 30_000;
