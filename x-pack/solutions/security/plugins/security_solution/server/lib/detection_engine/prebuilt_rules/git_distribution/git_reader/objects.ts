/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { GitReaderError } from './errors';
import type { ReaderPolicy } from './policy';
import { hashLength } from './policy';

export interface TreeEntry {
  mode: string;
  name: string;
  id: string;
  isTree: boolean;
}

export interface CommitObject {
  tree: string;
  parents: string[];
}

export interface TagObject {
  object: string;
  objectType: string;
  name: string;
  /** Message without the trailing signature block. */
  message: string;
  /** The bytes a signature covers: the tag object up to the signature block. */
  signedPayload: Buffer;
  /** Armored signature block, if the tag carries one. */
  signature?: string;
}

const SSH_SIGNATURE_BEGIN = '-----BEGIN SSH SIGNATURE-----';
const FORBIDDEN_NAMES = new Set(['', '.', '..', '.git']);

export function parseTree(body: Buffer, policy: ReaderPolicy): TreeEntry[] {
  const idLength = hashLength(policy.hash);
  const entries: TreeEntry[] = [];
  let offset = 0;

  while (offset < body.length) {
    const space = body.indexOf(0x20, offset);
    const nul = space < 0 ? -1 : body.indexOf(0x00, space);

    if (space < 0 || nul < 0 || nul + 1 + idLength > body.length) {
      throw new GitReaderError('malformed_object', 'Malformed tree entry');
    }

    const mode = body.toString('ascii', offset, space);
    const name = body.toString('utf8', space + 1, nul);

    if (!policy.allowedModes.has(mode)) {
      throw new GitReaderError('policy_violation', `Tree entry mode ${mode} is not allowed`);
    }

    if (FORBIDDEN_NAMES.has(name) || name.includes('/')) {
      throw new GitReaderError('policy_violation', `Tree entry name "${name}" is not allowed`);
    }

    entries.push({
      mode,
      name,
      id: body.toString('hex', nul + 1, nul + 1 + idLength),
      isTree: mode === '40000',
    });
    offset = nul + 1 + idLength;
  }

  return entries;
}

/**
 * Extracts the root tree id and parent commit ids from a raw commit object body.
 *
 * @throws GitReaderError `malformed_object` when the commit has no `tree` header.
 *
 * @example
 * // "tree 4b825d...\nparent a1b2c3...\nauthor A <a@b.c> 1700000000 +0000\n\nInitial commit\n"
 * parseCommit(body); // { tree: '4b825d...', parents: ['a1b2c3...'] }
 *
 * @example
 * // Root commit (no parent headers) and merge commit (several parent headers)
 * // "tree 4b825d...\n\nRoot\n"                          -> { tree: '4b825d...', parents: [] }
 * // "tree 4b825d...\nparent a1...\nparent b2...\n\nMerge\n" -> { tree: '4b825d...', parents: ['a1...', 'b2...'] }
 */
export function parseCommit(body: Buffer): CommitObject {
  const headers = readHeaders(body).headers;
  const tree = headers.find(([key]) => key === 'tree')?.[1];

  if (!tree) {
    throw new GitReaderError('malformed_object', 'Commit without a tree');
  }

  return { tree, parents: headers.filter(([key]) => key === 'parent').map(([, value]) => value) };
}

/**
 * Parses a raw annotated tag object body and splits an optional SSH signature off the message.
 *
 * When a signature is present, `signedPayload` is the body up to (excluding) the signature block,
 * which is the exact byte range the signature covers.
 *
 * @throws GitReaderError `malformed_object` when the `object`, `type` or `tag` header is missing.
 *
 * @example
 * // Unsigned tag
 * // "object a1b2c3...\ntype commit\ntag v1.0.0\ntagger A <a@b.c> 1700000000 +0000\n\nRelease 1.0.0\n"
 * parseTag(body);
 * // {
 * //   object: 'a1b2c3...',
 * //   objectType: 'commit',
 * //   name: 'v1.0.0',
 * //   message: 'Release 1.0.0\n',
 * //   signedPayload: body, // the whole body
 * // }
 *
 * @example
 * // Signed tag
 * // "object a1b2c3...\ntype commit\ntag v1.0.0\n\nRelease 1.0.0\n-----BEGIN SSH SIGNATURE-----\n...\n-----END SSH SIGNATURE-----\n"
 * parseTag(body);
 * // {
 * //   object: 'a1b2c3...',
 * //   objectType: 'commit',
 * //   name: 'v1.0.0',
 * //   message: 'Release 1.0.0\n',
 * //   signedPayload: body up to and including "Release 1.0.0\n",
 * //   signature: '-----BEGIN SSH SIGNATURE-----\n...\n-----END SSH SIGNATURE-----\n',
 * // }
 */
export function parseTag(body: Buffer): TagObject {
  const { headers, messageOffset } = readHeaders(body);
  const get = (key: string) => headers.find(([name]) => name === key)?.[1];
  const object = get('object');
  const objectType = get('type');
  const name = get('tag');

  if (!object || !objectType || !name) {
    throw new GitReaderError('malformed_object', 'Tag is missing object, type or tag header');
  }

  const rest = body.toString('utf8', messageOffset);
  const signatureStart = rest.indexOf(SSH_SIGNATURE_BEGIN);

  if (signatureStart < 0) {
    return { object, objectType, name, message: rest, signedPayload: body };
  }

  const signedBytes = messageOffset + Buffer.byteLength(rest.slice(0, signatureStart));

  return {
    object,
    objectType,
    name,
    message: rest.slice(0, signatureStart),
    signedPayload: body.subarray(0, signedBytes),
    signature: rest.slice(signatureStart),
  };
}

/**
 * Parses the header block of a raw commit or tag object body.
 *
 * Each header line is split at its first space into a `[key, value]` pair. A blank line ends the
 * headers, and `messageOffset` points to the first byte after it. Lines without a key (including
 * the continuation lines of multi-line headers such as `gpgsig`, which start with a space) are skipped.
 *
 * @example
 * // Commit body
 * // "tree 4b825d...\nparent a1b2c3...\nauthor A <a@b.c> 1700000000 +0000\n\nInitial commit\n"
 * readHeaders(body);
 * // {
 * //   headers: [
 * //     ['tree', '4b825d...'],
 * //     ['parent', 'a1b2c3...'],
 * //     ['author', 'A <a@b.c> 1700000000 +0000'],
 * //   ],
 * //   messageOffset: <offset of "Initial commit\n">,
 * // }
 *
 * @example
 * // Tag body
 * // "object a1b2c3...\ntype commit\ntag v1.0.0\n\nRelease 1.0.0\n"
 * readHeaders(body);
 * // {
 * //   headers: [['object', 'a1b2c3...'], ['type', 'commit'], ['tag', 'v1.0.0']],
 * //   messageOffset: <offset of "Release 1.0.0\n">,
 * // }
 *
 * @example
 * // No blank line: everything is treated as headers and the message is empty
 * // "tree 4b825d...\n"  ->  { headers: [['tree', '4b825d...']], messageOffset: body.length }
 */
function readHeaders(body: Buffer): { headers: Array<[string, string]>; messageOffset: number } {
  const headers: Array<[string, string]> = [];
  let offset = 0;

  while (offset < body.length) {
    const end = body.indexOf(0x0a, offset);

    if (end < 0) {
      break;
    }

    if (end === offset) {
      return { headers, messageOffset: end + 1 };
    }

    const line = body.toString('utf8', offset, end);
    const space = line.indexOf(' ');

    if (space > 0) {
      headers.push([line.slice(0, space), line.slice(space + 1)]);
    }

    offset = end + 1;
  }

  return { headers, messageOffset: body.length };
}
