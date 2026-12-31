/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { parse as parseUuid, stringify as stringifyUuid } from 'uuid';

/** A form reference: the workflow, its space, and the form trigger `id`. */
export interface WorkflowFormRef {
  workflowId: string;
  spaceId: string;
  formId: string;
}

/** A form saved object in a space: what a form link id names. */
export interface WorkflowFormObjectRef {
  spaceId: string;
  formObjectId: string;
}

/** The longest secret a form URL may carry. Real secrets have 43 characters. */
export const FORM_SECRET_MAX_LENGTH = 64;

/** Makes a new secret: 256 random bits as 43 base64url characters. */
export const generateFormSecret = (): string => randomBytes(32).toString('base64url');

/**
 * Makes the hash that the public route compares against.
 * The HMAC binds the secret to one form, so a stored hash never matches another form.
 */
export const computeFormSecretHash = (ref: WorkflowFormRef, secret: string): string =>
  createHmac('sha256', secret)
    .update(`${ref.spaceId}|${ref.workflowId}|${ref.formId}`)
    .digest('hex');

/** Compares a presented secret with the stored hash in constant time. */
export const isFormSecretValid = (
  ref: WorkflowFormRef,
  secret: string,
  secretHash: string
): boolean => {
  if (secret.length > FORM_SECRET_MAX_LENGTH) return false;
  const expected = Buffer.from(computeFormSecretHash(ref, secret), 'hex');
  const stored = Buffer.from(secretHash, 'hex');
  return expected.length === stored.length && timingSafeEqual(expected, stored);
};

const FORM_OBJECT_ID_BYTES = 16;
// The 16 id bytes and 32 secret bytes are exactly 64 base64url characters, without padding.
const FORM_LINK_ID_PATTERN = /^[A-Za-z0-9_-]{64}$/;

/** What a form link id names: the form saved object and the secret that opens it. */
export interface WorkflowFormLink {
  formObjectId: string;
  secret: string;
}

/**
 * Builds the form link id of the form URL: the form saved object id and the secret as one
 * base64url value. The saved object id is a UUIDv5, so the link id shows no workflow or form id.
 */
export const encodeFormLinkId = ({ formObjectId, secret }: WorkflowFormLink): string =>
  Buffer.concat([parseUuid(formObjectId), Buffer.from(secret, 'base64url')]).toString('base64url');

/** Reads a form link id. Returns `undefined` when it is not one. */
export const decodeFormLinkId = (formLinkId: string): WorkflowFormLink | undefined => {
  // `Buffer.from` skips characters outside base64url, so check the exact form first.
  if (!FORM_LINK_ID_PATTERN.test(formLinkId)) {
    return undefined;
  }
  const bytes = Buffer.from(formLinkId, 'base64url');
  try {
    return {
      formObjectId: stringifyUuid(bytes.subarray(0, FORM_OBJECT_ID_BYTES)),
      secret: bytes.subarray(FORM_OBJECT_ID_BYTES).toString('base64url'),
    };
  } catch {
    // The first 16 bytes are not a UUID.
    return undefined;
  }
};
