/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z, lazySchema } from '@kbn/zod/v4';

/**
 * Largest page a list action asks for. OpenCTI serves up to 5,000 items a page; 50 keeps a
 * page small enough for an agent to read. An indicator's pattern can be a detection rule of
 * tens of kilobytes, so getIndicators can leave patterns out (includePattern).
 */
const MAX_PAGE_SIZE = 50;
const DEFAULT_PAGE_SIZE = 25;

const UUID = '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}';

/** An OpenCTI internal id (a UUID) or a STIX id such as `indicator--<uuid>`. */
const OBJECT_ID_PATTERN = new RegExp(`^(?:[a-z][a-z0-9-]{0,62}--)?${UUID}$`);
/** A label's internal id or its STIX id `label--<uuid>`; a label value is not an id. */
const LABEL_ID_PATTERN = new RegExp(`^(?:label--)?${UUID}$`);
/** A marking definition's internal id or its STIX id `marking-definition--<uuid>`. */
const MARKING_ID_PATTERN = new RegExp(`^(?:marking-definition--)?${UUID}$`);

/** The pattern types of OpenCTI's built-in pattern_type vocabulary. */
const PATTERN_TYPES = [
  'stix',
  'pcre',
  'sigma',
  'snort',
  'suricata',
  'yara',
  'tanium-signal',
  'spl',
  'eql',
  'shodan',
  'nova',
] as const;

/** Observable types the connector creates and filters on. */
const OBSERVABLE_TYPES = [
  'IPv4-Addr',
  'IPv6-Addr',
  'Domain-Name',
  'Url',
  'Email-Addr',
  'StixFile',
] as const;
export type ObservableType = (typeof OBSERVABLE_TYPES)[number];

/** Hash algorithm names exactly as OpenCTI takes them, with the hex length of each. */
export const HASH_LENGTHS = { MD5: 32, 'SHA-1': 40, 'SHA-256': 64, 'SHA-512': 128 } as const;
export type HashAlgorithm = keyof typeof HASH_LENGTHS;
const HASH_ALGORITHMS = Object.keys(HASH_LENGTHS) as [HashAlgorithm, ...HashAlgorithm[]];

const objectId = (description: string) =>
  z
    .string()
    .max(128)
    .regex(OBJECT_ID_PATTERN, 'Give an OpenCTI id: a UUID or a STIX id such as indicator--<uuid>')
    .describe(description);

const labelIds = () =>
  z
    .array(
      z
        .string()
        .max(64)
        .regex(LABEL_ID_PATTERN, 'Give a label id from listLabels, not the label text')
    )
    .max(50)
    .optional()
    .describe(
      'Ids of labels to attach, from listLabels (a UUID or label--<uuid>). Label text is refused: OpenCTI drops a label given by text without an error unless the account may create labels. At most 50.'
    );

const markingIds = () =>
  z
    .array(
      z
        .string()
        .max(64)
        .regex(MARKING_ID_PATTERN, 'Give a marking definition id from listMarkingDefinitions')
    )
    .max(20)
    .optional()
    .describe(
      'Ids of marking definitions such as TLP:GREEN, from listMarkingDefinitions. The account can only apply markings it is allowed to share. At most 20.'
    );

const createdBy = () =>
  objectId(
    'Id of the identity (organization or individual) to record as the author. Optional.'
  ).optional();

const score = (description: string) =>
  z.number().int().min(0).max(100).optional().describe(description);

const dateTime = (description: string) =>
  z.string().max(64).datetime({ offset: true }).optional().describe(description);

const first = () =>
  z
    .number()
    .int()
    .min(1)
    .max(MAX_PAGE_SIZE)
    .default(DEFAULT_PAGE_SIZE)
    .describe(`Page size, 1 to ${MAX_PAGE_SIZE}. Defaults to ${DEFAULT_PAGE_SIZE}.`);

const after = () =>
  z
    .string()
    .max(512)
    .optional()
    .describe(
      'The nextCursor of the previous page, to fetch the next one. Send the same filters again.'
    );

const orderMode = () => z.enum(['asc', 'desc']).optional().describe('Sort direction: asc or desc.');

const labelFilter = () =>
  z
    .array(z.string().max(256))
    .max(20)
    .optional()
    .describe(
      'Only items carrying at least one of these labels, given by id or by text, for example ["kibana-test"]. At most 20.'
    );

const atLeastOne =
  (fields: readonly string[]) =>
  (input: Record<string, unknown>): boolean =>
    fields.some((field) => input[field] !== undefined);

// ---------------------------------------------------------------------------
// Indicators
// ---------------------------------------------------------------------------

export const CreateIndicatorInputSchema = lazySchema(() =>
  z.object({
    name: z
      .string()
      .trim()
      .min(2)
      .max(512)
      .describe(
        'Indicator name shown in OpenCTI, at least 2 characters, for example the observed value "203.0.113.7" or "Suspicious PowerShell download".'
      ),
    pattern: z
      .string()
      .min(1)
      // No vendor limit; sized for long YARA and Sigma rules.
      .max(65536)
      .describe(
        "The detection pattern in the language named by patternType, for example the STIX pattern [ipv4-addr:value = '203.0.113.7']. OpenCTI checks stix, yara, sigma, snort, suricata and eql patterns and refuses one that does not parse."
      ),
    patternType: z
      .enum(PATTERN_TYPES)
      .describe(
        'Language of the pattern: stix for STIX patterns, or sigma, yara, snort, and so on.'
      ),
    mainObservableType: z
      .string()
      .max(64)
      .optional()
      .describe(
        'Observable type the pattern detects, as OpenCTI names it, for example IPv4-Addr, Domain-Name, Url, Email-Addr or StixFile. OpenCTI refuses a type it does not know.'
      ),
    description: z
      .string()
      .max(20000)
      .optional()
      .describe('Free-text description, Markdown allowed.'),
    // Required: OpenCTI sets a score left out to 50, also when the call updates an existing indicator.
    score: z
      .number()
      .int()
      .min(0)
      .max(100)
      .describe(
        'Threat score from 0 (benign) to 100 (certainly malicious). Required: when the pattern already exists, this score replaces the stored one.'
      ),
    confidence: score(
      'Confidence from 0 to 100. OpenCTI caps it at the confidence level of the connector account.'
    ),
    validFrom: dateTime(
      'Start of validity as an ISO 8601 date-time with a time zone, for example 2026-12-16T10:00:00Z. OpenCTI defaults it to now, also when the call updates an existing indicator. OpenCTI computes the end of validity from its decay rules.'
    ),
    indicatorTypes: z
      .array(z.string().max(64))
      .max(20)
      .optional()
      .describe(
        'Indicator types from the indicator_type vocabulary, for example ["malicious-activity"]. Default values: anomalous-activity, anonymization, attribution, benign, compromised, malicious-activity, unknown. At most 20.'
      ),
    labelIds: labelIds(),
    markingIds: markingIds(),
    createdBy: createdBy(),
  })
);
export type CreateIndicatorInput = z.infer<typeof CreateIndicatorInputSchema>;

export const GetIndicatorsInputSchema = lazySchema(() =>
  z.object({
    search: z
      .string()
      .max(512)
      .optional()
      .describe(
        'Fuzzy full-text search over name, description and pattern, for example "203.0.113.7". It can match many loosely related indicators; for an exact match use name or pattern.'
      ),
    ids: z
      .array(objectId('An indicator id (UUID or indicator--<uuid>).'))
      .max(MAX_PAGE_SIZE)
      .optional()
      .describe(`Only these indicators, by id. At most ${MAX_PAGE_SIZE}.`),
    name: z
      .string()
      .max(512)
      .optional()
      .describe(
        'Only indicators with exactly this name. Indicators made from an observable are named after its value, for example "203.0.113.7".'
      ),
    pattern: z
      .string()
      .max(65536)
      .optional()
      .describe(
        "Only indicators with exactly this pattern, for example [ipv4-addr:value = '203.0.113.7']."
      ),
    patternType: z.enum(PATTERN_TYPES).optional().describe('Only indicators of this pattern type.'),
    mainObservableType: z
      .string()
      .max(64)
      .optional()
      .describe('Only indicators for this observable type, for example IPv4-Addr or Domain-Name.'),
    minScore: score('Only indicators with a score of at least this value (0 to 100).'),
    maxScore: score('Only indicators with a score of at most this value (0 to 100).'),
    revoked: z
      .boolean()
      .optional()
      .describe(
        'true for revoked indicators only, false for active ones only. Leave out for both.'
      ),
    labels: labelFilter(),
    createdAfter: dateTime(
      'Only indicators created in OpenCTI at or after this ISO 8601 date-time, for example 2026-12-01T00:00:00Z.'
    ),
    orderBy: z
      .enum(['created_at', 'updated_at', 'valid_until', 'x_opencti_score', 'confidence', 'name'])
      .optional()
      .describe(
        'Field to sort by. OpenCTI sorts by relevance when search is set, otherwise by its default.'
      ),
    orderMode: orderMode(),
    includePattern: z
      .boolean()
      .default(true)
      .describe(
        'false to leave the pattern out of each indicator. Sigma, YARA and Snort patterns can be whole detection rules, so set false when listing many indicators and read one pattern by id or name afterwards. Defaults to true.'
      ),
    first: first(),
    after: after(),
  })
);
export type GetIndicatorsInput = z.infer<typeof GetIndicatorsInputSchema>;

const INDICATOR_UPDATE_FIELDS = ['score', 'confidence', 'description', 'revoked'] as const;

export const UpdateIndicatorInputSchema = lazySchema(() =>
  z
    .object({
      id: objectId('Id of the indicator to change, from getIndicators or createIndicator.'),
      score: score(
        'New threat score from 0 to 100. OpenCTI then computes the end of validity again from its decay rules.'
      ),
      confidence: score(
        'New confidence from 0 to 100, at most the confidence level of the connector account.'
      ),
      description: z
        .string()
        .max(20000)
        .optional()
        .describe('New description; replaces the old one.'),
      revoked: z
        .boolean()
        .optional()
        .describe('true to revoke the indicator, false to restore it.'),
    })
    .refine(atLeastOne(INDICATOR_UPDATE_FIELDS), {
      message: `Set at least one of ${INDICATOR_UPDATE_FIELDS.join(', ')}`,
    })
);
export type UpdateIndicatorInput = z.infer<typeof UpdateIndicatorInputSchema>;

// ---------------------------------------------------------------------------
// Observables
// ---------------------------------------------------------------------------

const HashSchema = lazySchema(() =>
  z
    .object({
      algorithm: z
        .enum(HASH_ALGORITHMS)
        .describe('Hash algorithm, spelled exactly: MD5, SHA-1, SHA-256 or SHA-512.'),
      hash: z
        .string()
        .max(128)
        .regex(/^[0-9a-fA-F]+$/, 'A hash is hexadecimal')
        .describe('The hash in hexadecimal.'),
    })
    .refine(({ algorithm, hash }) => hash.length === HASH_LENGTHS[algorithm], {
      message:
        'The hash length does not match the algorithm (MD5 32, SHA-1 40, SHA-256 64, SHA-512 128)',
      path: ['hash'],
    })
);

export const CreateObservableInputSchema = lazySchema(() =>
  z
    .object({
      type: z
        .enum(OBSERVABLE_TYPES)
        .describe(
          'Observable type: IPv4-Addr, IPv6-Addr, Domain-Name, Url, Email-Addr, or StixFile for a file known by its hashes.'
        ),
      value: z
        .string()
        .min(1)
        .max(2048)
        .optional()
        .describe(
          'The observed value, for example 203.0.113.7, bad.example.com, https://bad.example.com/x or user@example.com. Required for every type except StixFile, which takes hashes instead.'
        ),
      hashes: z
        .array(HashSchema)
        .min(1)
        .max(4)
        .optional()
        .describe(
          'File hashes, one per algorithm, for example [{"algorithm":"SHA-256","hash":"<64 hex characters>"}]. Required for StixFile, not allowed for other types. At most 4.'
        ),
      score: score('Threat score from 0 to 100, for example taken from the alert.'),
      description: z.string().max(20000).optional().describe('Free-text description.'),
      labelIds: labelIds(),
      markingIds: markingIds(),
      createdBy: createdBy(),
    })
    .superRefine((input, ctx) => {
      if (input.type === 'StixFile') {
        if (!input.hashes) {
          ctx.addIssue({ code: 'custom', path: ['hashes'], message: 'StixFile needs hashes' });
        }
        if (input.value !== undefined) {
          ctx.addIssue({
            code: 'custom',
            path: ['value'],
            message: 'StixFile takes hashes, not value',
          });
        }
        if (
          input.hashes &&
          new Set(input.hashes.map(({ algorithm }) => algorithm)).size !== input.hashes.length
        ) {
          ctx.addIssue({ code: 'custom', path: ['hashes'], message: 'Give each algorithm once' });
        }
        return;
      }
      if (input.value === undefined) {
        ctx.addIssue({ code: 'custom', path: ['value'], message: `${input.type} needs a value` });
      }
      if (input.hashes !== undefined) {
        ctx.addIssue({ code: 'custom', path: ['hashes'], message: 'Only StixFile takes hashes' });
      }
    })
);
export type CreateObservableInput = z.infer<typeof CreateObservableInputSchema>;

export const GetObservablesInputSchema = lazySchema(() =>
  z.object({
    types: z
      .array(z.enum(OBSERVABLE_TYPES))
      .max(OBSERVABLE_TYPES.length)
      .optional()
      .describe('Only observables of these types, for example ["IPv4-Addr", "Domain-Name"].'),
    value: z
      .string()
      .max(2048)
      .optional()
      .describe(
        'Only observables with exactly this value, for example 203.0.113.7. It does not match file hashes; use hash for those.'
      ),
    hash: z
      .string()
      .max(128)
      .regex(/^[0-9a-fA-F]+$/, 'A hash is hexadecimal')
      .optional()
      .describe('Only files with this MD5, SHA-1, SHA-256 or SHA-512 hash, in hexadecimal.'),
    search: z
      .string()
      .max(512)
      .optional()
      .describe(
        'Fuzzy full-text search over values and descriptions. For an exact value use value or hash.'
      ),
    ids: z
      .array(objectId('An observable id (UUID or a STIX id such as ipv4-addr--<uuid>).'))
      .max(MAX_PAGE_SIZE)
      .optional()
      .describe(`Only these observables, by id. At most ${MAX_PAGE_SIZE}.`),
    minScore: score('Only observables with a score of at least this value (0 to 100).'),
    labels: labelFilter(),
    orderBy: z
      .enum(['created_at', 'updated_at', 'observable_value'])
      .optional()
      .describe('Field to sort by.'),
    orderMode: orderMode(),
    first: first(),
    after: after(),
  })
);
export type GetObservablesInput = z.infer<typeof GetObservablesInputSchema>;

const OBSERVABLE_UPDATE_FIELDS = ['score', 'description'] as const;

export const UpdateObservableInputSchema = lazySchema(() =>
  z
    .object({
      id: objectId('Id of the observable to change, from getObservables or createObservable.'),
      score: score('New threat score from 0 to 100.'),
      description: z
        .string()
        .max(20000)
        .optional()
        .describe('New description; replaces the old one.'),
    })
    .refine(atLeastOne(OBSERVABLE_UPDATE_FIELDS), {
      message: `Set at least one of ${OBSERVABLE_UPDATE_FIELDS.join(', ')}`,
    })
);
export type UpdateObservableInput = z.infer<typeof UpdateObservableInputSchema>;

// ---------------------------------------------------------------------------
// Labels, markings and deletes
// ---------------------------------------------------------------------------

export const ListLabelsInputSchema = lazySchema(() =>
  z.object({
    search: z
      .string()
      .max(256)
      .optional()
      .describe('Text to look for in label values, for example "phishing".'),
    first: first(),
    after: after(),
  })
);
export type ListLabelsInput = z.infer<typeof ListLabelsInputSchema>;

export const ListMarkingDefinitionsInputSchema = lazySchema(() =>
  z.object({
    search: z
      .string()
      .max(256)
      .optional()
      .describe('Text to look for in marking names, for example "TLP:GREEN".'),
    definitionType: z
      .string()
      .max(64)
      .optional()
      .describe('Only markings of this kind, for example TLP or PAP.'),
    first: first(),
    after: after(),
  })
);
export type ListMarkingDefinitionsInput = z.infer<typeof ListMarkingDefinitionsInputSchema>;

export const LabelChangeInputSchema = lazySchema(() =>
  z.object({
    entityId: objectId(
      'Id of the indicator, observable or other object to change (UUID or STIX id).'
    ),
    labelId: z
      .string()
      .max(64)
      .regex(LABEL_ID_PATTERN, 'Give a label id from listLabels, not the label text')
      .describe('Id of the label, from listLabels (a UUID or label--<uuid>), not its text.'),
  })
);
export type LabelChangeInput = z.infer<typeof LabelChangeInputSchema>;

/** STIX id prefixes of things that are not STIX core objects, which deleteObject cannot delete. */
const NOT_DELETABLE_PREFIX = /^(?:relationship|label|marking-definition|external-reference)--/;

export const DeleteObjectInputSchema = lazySchema(() =>
  z.object({
    id: z
      .string()
      .max(128)
      .regex(OBJECT_ID_PATTERN, 'Give an OpenCTI id: a UUID or a STIX id such as indicator--<uuid>')
      .refine((value) => !NOT_DELETABLE_PREFIX.test(value), {
        message:
          'deleteObject deletes indicators, observables and other objects, not relationships, labels, marking definitions or external references',
      })
      .describe(
        'Id of the indicator, observable or other object to delete (UUID or STIX id). Ids of relationships, labels, marking definitions and external references are refused.'
      ),
  })
);
export type DeleteObjectInput = z.infer<typeof DeleteObjectInputSchema>;
