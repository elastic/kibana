/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

const REDACTED = '[redacted]';

/**
 * Patterns for credentials that can show up in CI logs. Order matters: URL credentials and
 * header values are replaced before the generic long-token rule so their context is kept.
 */
const SECRET_PATTERNS: Array<{ pattern: RegExp; replace: string }> = [
  // https://user:password@host
  { pattern: /(\b[a-z][a-z0-9+.-]*:\/\/)[^\s/:@]+:[^\s/@]+@/gi, replace: `$1${REDACTED}@` },
  // Authorization: Bearer|Basic|ApiKey <value>
  { pattern: /\b(Bearer|Basic|ApiKey)\s+[A-Za-z0-9._~+/=-]{8,}/g, replace: `$1 ${REDACTED}` },
  // key=value / "key": "value" pairs whose key names a secret
  {
    pattern:
      /\b((?:api[_-]?key|apikey|access[_-]?token|secret|password|passwd|token|authorization)["']?\s*[:=]\s*["']?)(?!(?:Bearer|Basic|ApiKey)\b|\[redacted\])[^\s"',}]{4,}/gi,
    replace: `$1${REDACTED}`,
  },
  // Well-known token formats (Buildkite, GitHub, OpenAI-style, AWS access keys)
  {
    pattern:
      /\b(?:bkua_[A-Za-z0-9]+|gh[pousr]_[A-Za-z0-9]{20,}|sk-[A-Za-z0-9_-]{20,}|AKIA[0-9A-Z]{16})\b/g,
    replace: REDACTED,
  },
  // Long opaque base64/hex-like strings (keys, JWTs); 40+ chars without spaces
  { pattern: /\b[A-Za-z0-9+/_-]{40,}={0,2}(?![A-Za-z0-9])/g, replace: REDACTED },
];

/** Removes credentials from text before it is sent to an LLM. */
export const redactSecrets = (text: string): string =>
  SECRET_PATTERNS.reduce((result, { pattern, replace }) => result.replace(pattern, replace), text);

/** Keeps the end of a log, where failures are, within `maxLength` characters. */
export const tail = (text: string, maxLength: number): string =>
  text.length > maxLength ? `…${text.slice(text.length - maxLength)}` : text;
