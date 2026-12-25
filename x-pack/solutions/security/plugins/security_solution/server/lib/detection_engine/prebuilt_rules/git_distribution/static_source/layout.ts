/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createHash } from 'crypto';
import { GitReaderError } from '../git_reader';
import type { ContentChange } from '../content_source';

export type LayoutEntry =
  | { kind: 'current'; ruleId: string }
  | { kind: 'history'; ruleId: string; version: number }
  | { kind: 'ignored' };

const RULE_ID_PATTERN = /^[A-Za-z0-9._-]+$/;
const VERSION_BUCKET_SIZE = 100;

/**
 * The strict layout of the Elastic feed:
 *
 *   channel.json
 *   current/<h0h1>/<h2>/<rule_id>.json
 *   history/<h0h1>/<h2>/<rule_id>/<version // 100>/<version>.json
 *   history/<h0h1>/<h2>/<rule_id>/<version // 100>/<version>.meta.json
 *
 * where `<h0h1><h2>` are the first three hex digits of `sha256(rule_id)`. Anything else is
 * rejected. A different layout is a different module.
 */
export function parseLayoutPath(path: string): LayoutEntry {
  const parts = path.split('/');

  if (path === 'channel.json') {
    return { kind: 'ignored' };
  }

  if (parts[0] === 'current' && parts.length === 4) {
    const ruleId = stripSuffix(parts[3], '.json');

    if (ruleId !== undefined && isValidRuleId(ruleId) && hasShard(ruleId, parts[1], parts[2])) {
      return { kind: 'current', ruleId };
    }
  }

  if (parts[0] === 'history' && parts.length === 6) {
    const ruleId = parts[3];
    const file = parts[5];
    const metaVersion = stripSuffix(file, '.meta.json');
    const bodyVersion = metaVersion === undefined ? stripSuffix(file, '.json') : undefined;
    const rawVersion = metaVersion ?? bodyVersion;

    if (
      rawVersion !== undefined &&
      /^(0|[1-9][0-9]*)$/.test(rawVersion) &&
      isValidRuleId(ruleId) &&
      hasShard(ruleId, parts[1], parts[2])
    ) {
      const version = Number(rawVersion);

      if (
        Number.isSafeInteger(version) &&
        parts[4] === String(Math.floor(version / VERSION_BUCKET_SIZE))
      ) {
        return metaVersion !== undefined
          ? { kind: 'ignored' }
          : { kind: 'history', ruleId, version };
      }
    }
  }

  throw new GitReaderError('policy_violation', `Path "${path}" is outside of the feed layout`);
}

/**
 * Maps the content of a blob found at a layout path to a change. Returns undefined for files that
 * do not carry rule content in this POC.
 */
export function blobToChange(entry: LayoutEntry, content: Buffer): ContentChange | undefined {
  if (entry.kind === 'ignored') {
    return undefined;
  }

  const document = parseJsonObject(content);

  if (entry.kind === 'current' && isRecord(document.tombstone)) {
    const { rule_id: ruleId, version } = document.tombstone;

    if (ruleId !== entry.ruleId || typeof version !== 'number') {
      throw new GitReaderError('malformed_object', `Malformed tombstone for "${entry.ruleId}"`);
    }

    return { type: 'revoke', ruleId, version };
  }

  const body = document.attributes;

  if (!isRecord(body)) {
    throw new GitReaderError(
      'malformed_object',
      `Rule file for "${entry.ruleId}" has no attributes`
    );
  }

  if (body.rule_id !== entry.ruleId || typeof body.version !== 'number') {
    throw new GitReaderError(
      'malformed_object',
      `Rule file for "${entry.ruleId}" carries a different rule_id or no version`
    );
  }

  if (entry.kind === 'history' && body.version !== entry.version) {
    throw new GitReaderError(
      'malformed_object',
      `Rule file at version ${entry.version} of "${entry.ruleId}" carries version ${body.version}`
    );
  }

  return {
    type: 'upsert',
    ruleId: entry.ruleId,
    version: body.version,
    current: entry.kind === 'current',
    body,
  };
}

function parseJsonObject(content: Buffer): Record<string, unknown> {
  let parsed: unknown;

  try {
    parsed = JSON.parse(content.toString('utf8'));
  } catch (error) {
    throw new GitReaderError('malformed_object', `Invalid JSON in feed file: ${error.message}`);
  }

  if (!isRecord(parsed)) {
    throw new GitReaderError('malformed_object', 'Feed file is not a JSON object');
  }

  return parsed;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isValidRuleId(ruleId: string): boolean {
  return RULE_ID_PATTERN.test(ruleId) && ruleId !== '.' && ruleId !== '..';
}

function hasShard(ruleId: string, first: string, second: string): boolean {
  const digest = createHash('sha256').update(ruleId).digest('hex');

  return first === digest.slice(0, 2) && second === digest[2];
}

function stripSuffix(value: string, suffix: string): string | undefined {
  return value.endsWith(suffix) ? value.slice(0, -suffix.length) : undefined;
}
