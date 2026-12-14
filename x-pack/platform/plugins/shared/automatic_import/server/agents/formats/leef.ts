/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import { TEMP_FIELD } from '../tools/pipeline_constants';

/** Share of samples that must contain a LEEF header before the pipeline is seeded. */
const LEEF_MIN_MATCH_RATIO = 0.8;

const LEEF_HEADER_FIELD = '(?:[^|\\\\]|\\\\.)*';
const LEEF_HEADER_REGEX = new RegExp(
  `LEEF:(\\d+(?:\\.\\d+)?)\\|(?:${LEEF_HEADER_FIELD}\\|){4}(.*)$`,
  's'
);
// LEEF 2.0 may carry a delimiter field after the event ID: a single char or a hex code (x5E, 0x5E).
const LEEF_2_DELIMITER_FIELD_REGEX = /^(0?x[0-9a-f]{2,4}|[^=])?\|/i;
const LEEF_HEX_DELIMITER_REGEX = /^0?x([0-9a-f]{2,4})$/i;
// The character right before each `key=` after the first attribute.
const ATTRIBUTE_SEPARATOR_REGEX = /([^\w.\-=])[\w.\-]+=/g;
const JSON_START_REGEX = /^\s*[{[]/;

export interface LeefDetection {
  versions: string[];
  /** Attribute delimiter shared by all LEEF samples; undefined when they disagree or it can't be told. */
  delimiter?: string;
  /** Whether any header field contains a backslash escape such as `\\|`. */
  hasEscapedHeader: boolean;
  matchedSamples: number;
  totalSamples: number;
}

/** Resolves a LEEF 2.0 delimiter field (a single character or a hex code) to the character it names. */
export const resolveLeefDelimiter = (raw: string | undefined): string | undefined => {
  if (raw == null || raw === '') return undefined;
  const hex = LEEF_HEX_DELIMITER_REGEX.exec(raw);
  if (hex) return String.fromCharCode(parseInt(hex[1], 16));
  return raw.length === 1 ? raw : undefined;
};

// Tie-break order when several separators are equally common.
const SEPARATOR_PREFERENCE = ['\t', ' ', '^', '|'];
const separatorRank = (separator: string): number => {
  const rank = SEPARATOR_PREFERENCE.indexOf(separator);
  return rank === -1 ? SEPARATOR_PREFERENCE.length : rank;
};

/** A sample whose keys follow only separators outside {@link SEPARATOR_PREFERENCE}. */
const UNKNOWN_SEPARATOR = Symbol('unknown separator');

/**
 * Infers one sample's attribute separator. Only common LEEF separators count, because other
 * characters before a `key=` (such as `?` or `&` in a URL, or `,` in an LDAP DN) are usually
 * inside a value. When keys follow only other characters (e.g. `src=1;dst=2`), the separator
 * can't be told from a value, so the sample reports it as unknown.
 */
const inferAttributeSeparator = (
  payload: string
): string | typeof UNKNOWN_SEPARATOR | undefined => {
  const separators = [...payload.matchAll(ATTRIBUTE_SEPARATOR_REGEX)].map(
    ([, separator]) => separator
  );
  const counts = new Map<string, number>();
  for (const separator of separators) {
    if (SEPARATOR_PREFERENCE.includes(separator)) {
      counts.set(separator, (counts.get(separator) ?? 0) + 1);
    }
  }
  if (counts.size === 0) return separators.length > 0 ? UNKNOWN_SEPARATOR : undefined;
  // LEEF's default tab rarely appears inside values, so any tab before a key decides it.
  if (counts.has('\t')) return '\t';
  const [mostCommon] = [...counts.entries()].sort(
    ([aSep, aCount], [bSep, bCount]) => bCount - aCount || separatorRank(aSep) - separatorRank(bSep)
  );
  return mostCommon?.[0];
};

interface ParsedLeefSample {
  version: string;
  payload: string;
  declaredDelimiter?: string;
  hasEscapedHeader: boolean;
}

const parseLeefSample = (sample: string): ParsedLeefSample | undefined => {
  // LEEF wrapped in JSON (e.g. a `message` field) needs JSON parsing first; leave it to the agent.
  if (JSON_START_REGEX.test(sample)) return undefined;
  const match = LEEF_HEADER_REGEX.exec(sample);
  if (!match) return undefined;
  const [fullMatch, version, rest] = match;
  const hasEscapedHeader = fullMatch.slice(0, fullMatch.length - rest.length).includes('\\');

  if (version.startsWith('2')) {
    const delimiterField = LEEF_2_DELIMITER_FIELD_REGEX.exec(rest);
    if (delimiterField) {
      return {
        version,
        payload: rest.slice(delimiterField[0].length),
        declaredDelimiter: resolveLeefDelimiter(delimiterField[1]),
        hasEscapedHeader,
      };
    }
  }
  return { version, payload: rest, hasEscapedHeader };
};

/** Detects whether the samples are LEEF and which attribute delimiter they use. */
export const detectLeef = (samples: readonly string[]): LeefDetection | undefined => {
  const parsed = samples.map(parseLeefSample).filter((p) => p != null);
  if (parsed.length === 0 || parsed.length / samples.length < LEEF_MIN_MATCH_RATIO) {
    return undefined;
  }

  const versions = [...new Set(parsed.map((p) => p.version))].sort();
  // Each sample votes with its declared or inferred delimiter; samples with none don't vote.
  const delimiters = new Set(
    parsed.flatMap((p) => {
      const delimiter = p.declaredDelimiter ?? inferAttributeSeparator(p.payload);
      return delimiter ? [delimiter] : [];
    })
  );
  // Single-attribute events have no separator to observe; LEEF's default is tab.
  const [onlyDelimiter] = delimiters;
  const delimiter =
    delimiters.size === 0
      ? '\t'
      : delimiters.size === 1 && typeof onlyDelimiter === 'string'
        ? onlyDelimiter
        : undefined;

  return {
    versions,
    ...(delimiter ? { delimiter } : {}),
    hasEscapedHeader: parsed.some((p) => p.hasEscapedHeader),
    matchedSamples: parsed.length,
    totalSamples: samples.length,
  };
};

const toFieldSplitRegex = (delimiter: string): string => {
  const escaped = delimiter === '\t' ? '\\t' : delimiter.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // Split only where the next token is a key, so values containing the delimiter stay whole.
  return `${escaped}(?=[\\w.\\-]+=)`;
};

const LEEF_TMP = `${TEMP_FIELD}.leef`;
const HEADER_FIELDS = ['observer.vendor', 'observer.product', 'observer.version', 'event.code'];

/** Builds the processors that parse the LEEF header into ECS and the attributes into `_tmp.leef.attributes`. */
export const buildLeefProcessors = (
  detection: LeefDetection
): estypes.IngestProcessorContainer[] => {
  const syslogPrefix = `^(?:%{LEEF_SYSLOG_PREFIX:${LEEF_TMP}.syslog_header}\\s*)?`;
  const header = (versionPattern: string) =>
    `LEEF:%{${versionPattern}:${LEEF_TMP}.version}\\|%{LEEF_FIELD:observer.vendor}\\|%{LEEF_FIELD:observer.product}\\|%{LEEF_FIELD:observer.version}\\|%{LEEF_FIELD:event.code}\\|`;
  const payload = `\\s*%{GREEDYDATA:${LEEF_TMP}.payload}`;

  const processors: estypes.IngestProcessorContainer[] = [
    {
      grok: {
        tag: 'leef_parse_header',
        description: 'Parse the optional syslog prefix and the LEEF header',
        field: 'event.original',
        patterns: [
          // LEEF 2.x may declare its attribute delimiter after the event ID.
          `${syslogPrefix}${header(
            'LEEF_V2'
          )}(?:%{LEEF_DELIMITER:${LEEF_TMP}.delimiter}?\\|)?${payload}`,
          `${syslogPrefix}${header('LEEF_VERSION')}${payload}`,
        ],
        pattern_definitions: {
          LEEF_SYSLOG_PREFIX: '.*?\\S',
          LEEF_V2: '2(?:\\.\\d+)?',
          LEEF_VERSION: '\\d+(?:\\.\\d+)?',
          LEEF_FIELD: LEEF_HEADER_FIELD,
          LEEF_DELIMITER: '(?:0?[xX][0-9a-fA-F]{2,4}|[^=])',
        },
        if: "ctx.event?.original != null && ctx.event.original.contains('LEEF:')",
      },
    },
  ];

  if (detection.hasEscapedHeader) {
    for (const field of HEADER_FIELDS) {
      processors.push({
        gsub: {
          tag: `leef_unescape_${field.replace('.', '_')}`,
          description: 'Unescape backslash escapes (e.g. \\|) in the LEEF header',
          field,
          pattern: '\\\\(.)',
          replacement: '$1',
          ignore_missing: true,
        },
      });
    }
  }

  if (detection.delimiter) {
    processors.push({
      kv: {
        tag: 'leef_parse_attributes',
        description: 'Split LEEF event attributes into key/value pairs',
        field: `${LEEF_TMP}.payload`,
        target_field: `${LEEF_TMP}.attributes`,
        field_split: toFieldSplitRegex(detection.delimiter),
        value_split: '=',
        trim_value: ' \t\r',
        // Free-text payloads with no key=value pair would make kv fail the whole document.
        if: `ctx.${TEMP_FIELD}?.leef?.payload != null && ctx.${TEMP_FIELD}.leef.payload.contains('=')`,
      },
    });
  }

  return processors;
};

const describeDelimiter = (delimiter: string): string =>
  delimiter === '\t' ? 'tab' : delimiter === ' ' ? 'space' : `"${delimiter}"`;

/** Describes the detected LEEF format and the seeded processors for the sub-agents. */
export const formatLeefHint = (detection: LeefDetection): string => {
  const { versions, delimiter, matchedSamples, totalSamples } = detection;
  const attributesLine = delimiter
    ? `- leef_parse_attributes (kv, split on ${describeDelimiter(
        delimiter
      )}) splits ${LEEF_TMP}.payload into ${LEEF_TMP}.attributes.<key>.`
    : `- No single attribute delimiter could be determined from the samples, so no kv processor was seeded. Add attribute parsing for ${LEEF_TMP}.payload yourself, writing into ${LEEF_TMP}.attributes.`;
  const unmatched = totalSamples - matchedSamples;
  const unmatchedLine =
    unmatched > 0
      ? [
          `${unmatched} of ${totalSamples} samples didn't match the LEEF header. Any of them that contain "LEEF:" will fail leef_parse_header; handle those samples separately (for example with a condition) instead of removing the processor.`,
        ]
      : [];

  return [
    '<detected_format>',
    `LEEF (versions: ${versions.join(
      ', '
    )}) detected in ${matchedSamples} of ${totalSamples} samples.`,
    'LEEF parsing processors were seeded right after the boilerplate:',
    `- leef_parse_header (grok on event.original) sets observer.vendor, observer.product, observer.version and event.code, plus ${LEEF_TMP}.version, ${LEEF_TMP}.syslog_header (only when a syslog prefix exists) and ${LEEF_TMP}.payload.`,
    attributesLine,
    ...unmatchedLine,
    `Keep them unless validation shows they mis-parse samples. Parse ${LEEF_TMP}.syslog_header if present, map ${LEEF_TMP}.attributes.* to ECS, and put vendor-specific attributes under the integration namespace.`,
    '</detected_format>',
  ].join('\n');
};
