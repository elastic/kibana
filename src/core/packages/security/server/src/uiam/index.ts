/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

export { hasUiamCredential, isUiamCredential, isUiamBearerCredential } from './utils';
export { isExpiredApiKey, isMissingApiKey, isRevokedApiKey } from './errors';
export { UIAM_ERROR_CODES } from '@kbn/core-security-common';
export {
  UIAM_INTERNAL_CALLER_ATTESTATION_HEADER,
  ES_CLIENT_AUTHENTICATION_HEADER,
  deriveInternalCallerAttestation,
} from './attestation';
export type { UiamProjectType } from './project_type';
export type { CoreUiamAuthorizationService } from './authorization';
export type {
  CoreUiamAuthenticationService,
  UiamInternalCredentialHeaders,
} from './authentication';
export { markExternalUiamCredential, isExternalUiamCredential } from './external_credential';
export { createUiamAssertionSigner } from './assertion_signer';
export type { UiamAssertionSigner, UiamAssertionSignerParams } from './assertion_signer';
export { resolveUiamClientAuthentication } from './client_authentication';
export type { UiamClientAuthenticationParams } from './client_authentication';
