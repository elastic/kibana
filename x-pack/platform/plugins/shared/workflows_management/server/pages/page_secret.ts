/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { parse as parseUuid, stringify as stringifyUuid } from 'uuid';

/** A page reference: the workflow, its space, and the page trigger `id`. */
export interface WorkflowPageRef {
  workflowId: string;
  spaceId: string;
  pageId: string;
}

/** A page saved object in a space: what a page link id names. */
export interface WorkflowPageObjectRef {
  spaceId: string;
  pageObjectId: string;
}

/** The longest secret a page URL may carry. Real secrets have 43 characters. */
export const PAGE_SECRET_MAX_LENGTH = 64;

/** Makes a new secret: 256 random bits as 43 base64url characters. */
export const generatePageSecret = (): string => randomBytes(32).toString('base64url');

/**
 * Makes the hash that the public route compares against.
 * The HMAC binds the secret to one page, so a stored hash never matches another page.
 */
export const computePageSecretHash = (ref: WorkflowPageRef, secret: string): string =>
  createHmac('sha256', secret)
    .update(`${ref.spaceId}|${ref.workflowId}|${ref.pageId}`)
    .digest('hex');

/** Compares a presented secret with the stored hash in constant time. */
export const isPageSecretValid = (
  ref: WorkflowPageRef,
  secret: string,
  secretHash: string
): boolean => {
  if (secret.length > PAGE_SECRET_MAX_LENGTH) return false;
  const expected = Buffer.from(computePageSecretHash(ref, secret), 'hex');
  const stored = Buffer.from(secretHash, 'hex');
  return expected.length === stored.length && timingSafeEqual(expected, stored);
};

const PAGE_OBJECT_ID_BYTES = 16;
// The 16 id bytes and 32 secret bytes are exactly 64 base64url characters, without padding.
const PAGE_LINK_ID_PATTERN = /^[A-Za-z0-9_-]{64}$/;

/** What a page link id names: the page saved object and the secret that opens it. */
export interface WorkflowPageLink {
  pageObjectId: string;
  secret: string;
}

/**
 * Builds the page link id of the page URL: the page saved object id and the secret as one
 * base64url value. The saved object id is a UUIDv5, so the link id shows no workflow or page id.
 */
export const encodePageLinkId = ({ pageObjectId, secret }: WorkflowPageLink): string =>
  Buffer.concat([parseUuid(pageObjectId), Buffer.from(secret, 'base64url')]).toString('base64url');

/** Reads a page link id. Returns `undefined` when it is not one. */
export const decodePageLinkId = (pageLinkId: string): WorkflowPageLink | undefined => {
  // `Buffer.from` skips characters outside base64url, so check the exact form first.
  if (!PAGE_LINK_ID_PATTERN.test(pageLinkId)) {
    return undefined;
  }
  const bytes = Buffer.from(pageLinkId, 'base64url');
  try {
    return {
      pageObjectId: stringifyUuid(bytes.subarray(0, PAGE_OBJECT_ID_BYTES)),
      secret: bytes.subarray(PAGE_OBJECT_ID_BYTES).toString('base64url'),
    };
  } catch {
    // The first 16 bytes are not a UUID.
    return undefined;
  }
};
