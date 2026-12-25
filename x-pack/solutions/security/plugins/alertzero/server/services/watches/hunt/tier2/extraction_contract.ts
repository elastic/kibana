/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, lazySchema } from '@kbn/zod/v4';

const candidateBehaviorSchema = lazySchema(() =>
  z.object({
    technique_id: z
      .string()
      .describe(
        'Canonical ATT&CK ID (e.g. "T1566.001", "T1059.003"). Use sub-technique IDs ' +
          'when the text describes a specific variant.'
      ),
    evidence_quote: z
      .string()
      .describe('Verbatim 1-3 sentence quote from the text that justifies the mapping.'),
    llm_confidence: z.number().min(0).max(1).describe('0.0-1.0 confidence in this mapping.'),
  })
);

export const huntBehaviorLlmExtractionSchema = lazySchema(() =>
  z.object({
    candidates: z.array(candidateBehaviorSchema).default([]),
  })
);

export const EXTRACTION_PROMPT = `You are a threat intelligence analyst. Extract MITRE ATT&CK technique
IDs that are *actively described* in the provided report text. Do NOT include techniques merely
mentioned in passing or as background context.

For each candidate technique, return:
- technique_id: the canonical ATT&CK ID
- evidence_quote: a verbatim 1-3 sentence quote from the text justifying the mapping
- llm_confidence: 0.0-1.0 estimate of confidence`;

export const CONTEXT_PREAMBLE = `When environment context is provided, prefer techniques that BOTH the
report text describes AND the observed entities (hosts, users, sample events) plausibly exhibit.
Use the context to refine technique IDs (e.g. choose a specific sub-technique that matches an
observed process/command pattern) — do NOT invent IDs that aren't in the report text just because
the environment is noisy.

When a "Proposed atomic rules" block is present, the listed IOCs are ALREADY covered by atomic
ES|QL detections the orchestrator will surface to the analyst. Your job is to add value beyond
that coverage: propose behaviors that catch the same activity through *patterns* (process trees,
command-line signatures, parent/child relationships, event sequences) rather than echoing the
atomic IOC match. If a candidate technique would only fire on the exact IOC values already
listed, drop it — it's not a corroboration signal, it's a duplicate.`;

/**
 * Detection-engineering guidance passed to `generateEsql` as `additionalInstructions`.
 * ES|QL syntax, available functions, and field names come from the shared
 * generator (docs retrieval + mappings + AST validation), so this only carries
 * what is specific to threat-report hunting.
 */
export const ESQL_GENERATION_INSTRUCTIONS = `You are an expert detection engineer writing an ES|QL
threat-hunt query for the Elastic Security Detection Engine.

Write ONE query that hunts for the SPECIFIC activity the threat report describes, grounded in the
report's concrete artifacts: IP addresses, CIDR ranges, domains, URLs, file hashes, file paths,
package/library names, process names, command lines, and email/user accounts. Use the verbatim
artifact values from the "Extracted IOCs" list and the report text.

Hard requirements:
- The query MUST filter on at least one concrete artifact value (or a tight pattern derived
  from one, e.g. a package name with a version wildcard). Generic queries are worthless.
- Values listed under "ADJUDICATED OUT" were rejected by intel review. A query MUST NOT rely on
  one of them as the artifact it hunts, even if the report text mentions it: such a value may
  only appear beside a predicate on an artifact the report does support, to narrow that hunt
  (for example scoping a credential-theft request to the cloud metadata address). They are
  values, not field names: a field whose name happens to match a listed string remains usable.
- NEVER filter on the ATT&CK technique name as a message substring
  (e.g. \`TO_LOWER(message) LIKE "*credentials in files*"\` is forbidden).
- Return row-level events rather than aggregations (no STATS): the caller attributes each hit
  back to its source document and needs one row per event.
- Choose ECS fields appropriate to the artifact and data source, and only fields that exist in
  the provided mappings:
  ip → source.ip / destination.ip / host.ip / client.ip / server.ip / related.ip;
  domain → dns.question.name / destination.domain / url.domain;
  url → url.full / url.original;
  hash → file.hash.sha256|sha1|md5 / process.hash.* / dll.hash.*;
  email or account → user.name / user.email / user.target.name / related.user;
  file path → file.path / process.executable;
  process / command → process.name / process.command_line / process.args;
  cloud API activity → event.action / event.provider / user.name / source.ip;
  packages & network flows → url.* / destination.domain / network.* / event.action.
- Alternatives widen the result, so each one must ground itself: every OR branch, every IN (...) member,
  and every FORK branch must filter on a verbatim report or IOC artifact. One ungrounded alternative
  discards the whole query.
- Negations (!=, NOT, NOT IN, NOT LIKE, …) do not ground a query; a grounded positive predicate
  must also be present.
- Do not add generic process-name, path, or message branches that lack a report artifact.
- Correlate signals by ANDing grounded predicates; never widen with OR alternatives that carry
  no report artifact.
- Do not use QSTR or KQL; write explicit field comparisons.
- KEEP @timestamp, the fields the query filters on, and each of host.name, user.name, process.name,
  process.command_line and process.parent.name that exists in the mappings, even when the query
  does not filter on it, so whoever reads the rows can see who did it and how.`;
