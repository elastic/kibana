/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Revision } from '../content_source';
import type { ReaderPolicy, TagObject } from '../git_reader';
import { GitReaderError, computeObjectId, parseTag, verifySshSignature } from '../git_reader';

export interface PublicationClaims {
  channel: string;
  seq: number;
  expires_at: string;
  /** `bundles.list` URL of the static form of the feed. */
  bundles?: string;
}

export interface VerifiedTag {
  tag: TagObject;
  claims: PublicationClaims;
  /** Id of the tag object itself. */
  tagId: string;
}

/**
 * Checks a raw tag object is signed by one of the keys and names the publication `seq` of
 * `channel`. Returns what the signature vouches for.
 */
export function verifyPublicationTag(
  raw: Buffer,
  options: {
    channel: string;
    seq: number;
    publicKeys: string[];
    policy: ReaderPolicy;
    /** The id the tag is expected to have, when the transport announced one. */
    expectedTagId?: string;
    /** Message to use when `expectedTagId` does not match. */
    mismatchMessage?: string;
  }
): VerifiedTag {
  const { channel, seq, publicKeys, policy, expectedTagId } = options;
  const tagId = computeObjectId(policy.hash, 'tag', raw);

  if (expectedTagId && tagId !== expectedTagId) {
    throw new GitReaderError(
      'checksum_mismatch',
      options.mismatchMessage ?? `Tag for seq ${seq} does not match the announced tag`
    );
  }

  const tag = parseTag(raw);

  if (!tag.signature) {
    throw new GitReaderError('signature_invalid', `Tag for seq ${seq} is not signed`);
  }

  verifySshSignature(tag.signature, tag.signedPayload, publicKeys);

  if (tag.objectType !== 'commit' || tag.name !== `${channel}/${seq}`) {
    throw new GitReaderError('policy_violation', `Tag for seq ${seq} names another ref or type`);
  }

  return { tag, tagId, claims: parseClaims(tag.message, channel, seq) };
}

/** Rejects an expired publication. */
export function assertNotExpired(claims: PublicationClaims, seq: number, now: Date): void {
  if (Date.parse(claims.expires_at) <= now.getTime()) {
    throw new GitReaderError(
      'policy_violation',
      `Publication ${seq} expired at ${claims.expires_at}`
    );
  }
}

/** Rejects a revision that is older than, or a different history than, the one a store is at. */
export function assertFeedAdvances(from: Revision | undefined, to: Revision): void {
  if (!from) {
    return;
  }

  if (to.seq < from.seq) {
    throw new GitReaderError(
      'policy_violation',
      `Feed rolled back from seq ${from.seq} to ${to.seq}`
    );
  }

  if (to.seq === from.seq && to.id !== from.id) {
    throw new GitReaderError(
      'policy_violation',
      `Feed forked at seq ${to.seq}: ${from.id} is now ${to.id}`
    );
  }
}

export function parseSeq(value: string | undefined): number {
  if (!value || !/^[1-9][0-9]*$/.test(value) || !Number.isSafeInteger(Number(value))) {
    throw new GitReaderError('malformed_object', `Invalid seq "${value}"`);
  }

  return Number(value);
}

function parseClaims(message: string, channel: string, seq: number): PublicationClaims {
  let claims: Partial<PublicationClaims>;

  try {
    claims = JSON.parse(message.trim());
  } catch (error) {
    throw new GitReaderError('malformed_object', 'Tag message is not JSON');
  }

  if (
    claims.channel !== channel ||
    claims.seq !== seq ||
    typeof claims.expires_at !== 'string' ||
    Number.isNaN(Date.parse(claims.expires_at))
  ) {
    throw new GitReaderError(
      'policy_violation',
      'Tag message does not match the requested publication'
    );
  }

  if (claims.bundles !== undefined && !isHttpsUrl(claims.bundles)) {
    throw new GitReaderError('policy_violation', 'Tag message "bundles" is not an https URL');
  }

  return claims as PublicationClaims;
}

export function isHttpsUrl(value: unknown): value is string {
  if (typeof value !== 'string') {
    return false;
  }

  try {
    return new URL(value).protocol === 'https:';
  } catch (error) {
    return false;
  }
}

/**
 * The base URL of a static feed (without the channel) from the `bundles.list` URL a signed tag
 * announces. Undefined when the URL does not follow `<base>/<channel>/bundles.list`.
 */
export function getFeedBaseUrl(bundlesUrl: string, channel: string): string | undefined {
  const suffix = `/${encodeURIComponent(channel)}/bundles.list`;

  return bundlesUrl.endsWith(suffix) ? bundlesUrl.slice(0, -suffix.length) : undefined;
}

/** An unsigned repository hint is only followed when it is https and on a host the library allows. */
export function isAllowedRepoUrl(url: string, allowedHosts: string[] | undefined): boolean {
  return isHttpsUrl(url) && (allowedHosts ?? []).includes(new URL(url).hostname);
}
