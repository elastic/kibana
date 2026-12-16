/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createHash } from 'node:crypto';
import type { Logger } from '@kbn/core/server';
import type { ScopedModel } from '@kbn/agent-builder-server';
import { isContextLengthExceededError } from '@kbn/inference-common';
import { z, lazySchema } from '@kbn/zod/v4';
import {
  ENRICH_REPORT_CORE_MAX_ARTIFACTS,
  ENRICH_REPORT_CORE_MAX_BEHAVIORS,
  DEVICE_TECHNOLOGY_KINDS,
  ENRICH_REPORT_CORE_MAX_TECHNOLOGIES,
  TECHNOLOGIES_MAPPING_VERSION,
  TECHNOLOGY_KINDS,
  type TechnologyKind,
  THREAT_CATEGORIES,
  THREAT_REGIONS,
  type SeverityLevel,
} from '../../../common/threat_intel';
import type { ExtractedIoc } from './extract_iocs';
import {
  boundIocAdjudicationForOverflow,
  boundIocAdjudicationForPayload,
  chunkIocAdjudicationBatches,
  hashIocSet,
  prepareIocAdjudication,
  reconcileIocAdjudication,
  type AdjudicateIocsResult,
  type IocAdjudicationCandidate,
  type PreparedIocAdjudication,
} from './adjudicate_iocs';
import { severityScore } from './severity';
import { logStageUsage } from '../lib/cost_tracker';
import {
  furtherShrinkOverflowArticleContext,
  fullArticleContext,
  selectOverflowRetryArticleContext,
  type ArticleContext,
} from './article_context';
import { requireParsedStructuredOutput } from './structured_output';

const closedSet = <T extends string>(allowed: readonly T[], max: number) =>
  z
    .array(z.string())
    .transform((values) => values.filter((value): value is T => allowed.includes(value as T)))
    .transform((values) => [...new Set(values)].slice(0, max));

// No `.max()` on model-output arrays: as `maxItems` it makes Gemini on Vertex AI answer 400 to
// this schema (as in #297860). `enrichReportCore` caps behaviors/artifacts at the response
// schema's limits, and its `approvedIds` sets keep only ids from the batch that call reviewed,
// so repeats and out-of-batch ids are dropped.

const ATTACK_TECHNIQUE_ID_PATTERN = /^T\d{4}(?:\.\d{3})?$/;

const normalizeAttackTechniqueId = (value: string): string => {
  const normalized = value
    .trim()
    .toUpperCase()
    .replace(/^(T\d{4})\/(\d{3})$/, '$1.$2');
  return ATTACK_TECHNIQUE_ID_PATTERN.test(normalized) ? normalized : '';
};

const behaviorSchema = lazySchema(() =>
  z.object({
    technique_id: z.string().transform(normalizeAttackTechniqueId),
    description: z.string().transform((value) => value.slice(0, 2_000)),
    telemetry_targets: z
      .array(z.string())
      .transform((values) => [...new Set(values.map((value) => value.slice(0, 256)))].slice(0, 20)),
    confidence: z.number().min(0).max(1),
  })
);

const ARTIFACT_TYPES = [
  'campaign_id',
  'mutex',
  'user_agent',
  'registry_key',
  'file_path',
  'filename',
  'service_name',
  'scheduled_task',
  'named_pipe',
  'process_name',
  'command_line',
  'ja3',
  'ja3s',
  'jarm',
  'ja4',
  'imphash',
  'pdb_path',
  'certificate_serial',
  'yara_rule',
  'hosting_platform',
  'other',
] as const;

const artifactSchema = lazySchema(() =>
  z.object({
    type: z.enum(ARTIFACT_TYPES),
    value: z.string().transform((value) => value.slice(0, 2_048)),
    context: z.string().transform((value) => value.slice(0, 1_000)),
  })
);

// An unknown or oddly cased kind becomes host_software, the answer that can never lead to a skip,
// so one slip does not fail the whole enrichment.
const normalizeTechnologyKind = (value: string): TechnologyKind => {
  const kind = value.trim().toLowerCase();
  return TECHNOLOGY_KINDS.find((known) => known === kind) ?? 'host_software';
};

const technologySchema = lazySchema(() =>
  z.object({
    // Every field is tolerant: the prompt tells the model not to infer a vendor, so a null or
    // missing value must not fail the whole core call.
    vendor: z
      .string()
      .nullish()
      .transform((value) => (value ?? '').trim().slice(0, 2_048)),
    product: z
      .string()
      .nullish()
      .transform((value) => (value ?? '').trim().slice(0, 2_048)),
    kind: z
      .string()
      .nullish()
      .transform((value) => normalizeTechnologyKind(value ?? '')),
    platforms: z
      .array(z.string())
      .nullish()
      .transform((values) =>
        [
          ...new Set((values ?? []).map((value) => value.slice(0, 64).trim()).filter(Boolean)),
        ].slice(0, 10)
      ),
    evidence_quote: z
      .string()
      .nullish()
      .transform((value) => (value ?? '').slice(0, 1_000)),
  })
);

export const reportCoreModelOutputSchema = lazySchema(() =>
  z.object({
    categories: closedSet(THREAT_CATEGORIES, THREAT_CATEGORIES.length),
    regions: closedSet(THREAT_REGIONS, THREAT_REGIONS.length),
    relevance: z.number().min(0).max(1),
    diamond_suitable: z.boolean(),
    severity: z.object({
      level: z.enum(['low', 'medium', 'high', 'critical']),
      rationale: z
        .string()
        .transform((value) => value.slice(0, 2_000))
        .optional(),
    }),
    approved_ioc_candidate_ids: z.array(z.number().int().min(0).max(4_999)),
    behaviors: z.array(behaviorSchema),
    artifacts: z.array(artifactSchema),
    // Nullish so a model that leaves it out or returns null reads as not assessed, not as a failed parse.
    technologies: z.array(technologySchema).nullish(),
  })
);

export const iocAdjudicationOnlySchema = lazySchema(() =>
  z.object({
    approved_ioc_candidate_ids: z.array(z.number().int().min(0).max(4_999)),
  })
);

const comparableText = (value: string): string =>
  value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

const MIN_EVIDENCE_QUOTE_LENGTH = 6;
const MIN_PRODUCT_LENGTH = 3;

const wordsOf = (value: string): string =>
  (value.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).join(' ');

// A product made only of these words names no product, so it cannot back a skip.
const GENERIC_DEVICE_WORDS = new Set([
  'plc',
  'rtu',
  'hmi',
  'scada',
  'ics',
  'ot',
  'iot',
  'router',
  'firewall',
  'switch',
  'gateway',
  'vpn',
  'appliance',
  'controller',
  'device',
  'server',
  'sensor',
  'camera',
  'modem',
  'access',
  'point',
  'wireless',
  'industrial',
  'network',
  'remote',
  'terminal',
  'unit',
  'edge',
  'smart',
  'programmable',
  'logic',
  'security',
]);

const isGenericDeviceName = (productWords: string): boolean =>
  productWords.split(' ').every((word) => GENERIC_DEVICE_WORDS.has(word));

const isDeviceKind = (kind: TechnologyKind): boolean =>
  DEVICE_TECHNOLOGY_KINDS.some((deviceKind) => deviceKind === kind);

type ReportTechnologies = NonNullable<ReportCoreModelOutput['technologies']>;

/**
 * Only a device entry can make Hunt skip a report, so a device entry must be backed by the report:
 * the quote appears in it and names the product as whole words, and the product is more than a
 * vendor name or category words. A device entry that fails is demoted to `host_software`, not
 * removed: it stays in the list as something that can only block a skip, so a wrong label can
 * never leave a list of devices behind. Repeated vendor and product pairs are kept once,
 * preferring a non-device label. A non-device entry the model leaves out is not caught here:
 * a reader that skips on "devices only" has to cover that itself.
 */
const checkTechnologies = (
  technologies: ReportTechnologies,
  { title, text }: { title?: string; text: string },
  logger: Logger
): ReportTechnologies => {
  const source = comparableText(`${title ?? ''} ${text}`);
  const isSupportedDevice = ({
    vendor,
    product,
    evidence_quote: quote,
  }: ReportTechnologies[number]) => {
    const productWords = wordsOf(product);
    const vendorWords = new Set(wordsOf(vendor).split(' '));
    const ownWords = productWords.split(' ').filter((word) => !vendorWords.has(word));
    const comparableQuote = comparableText(quote);
    return (
      productWords !== '' &&
      ownWords.length > 0 &&
      !isGenericDeviceName(ownWords.join(' ')) &&
      comparableText(product).length >= MIN_PRODUCT_LENGTH &&
      comparableQuote.length >= MIN_EVIDENCE_QUOTE_LENGTH &&
      source.includes(comparableQuote) &&
      ` ${wordsOf(quote)} `.includes(` ${productWords} `)
    );
  };
  let demoted = 0;
  const checked = technologies.map((technology) => {
    if (!isDeviceKind(technology.kind) || isSupportedDevice(technology)) {
      return technology;
    }
    demoted += 1;
    return { ...technology, kind: 'host_software' as const };
  });
  if (demoted > 0) {
    logger.warn(
      `enrich_report_core demoted ${demoted} device technologies the report does not support to host_software`
    );
  }
  // When entries for the same pair disagree the non-device one wins, because that is the label
  // that can never lead to a skip.
  const kept: ReportTechnologies = [];
  const positions = new Map<string, number>();
  for (const technology of checked) {
    const pair = `${wordsOf(technology.vendor)}|${wordsOf(technology.product)}`;
    const position = positions.get(pair);
    if (position === undefined) {
      positions.set(pair, kept.length);
      kept.push(technology);
    } else if (isDeviceKind(kept[position].kind) && !isDeviceKind(technology.kind)) {
      kept[position] = technology;
    }
  }
  return kept;
};

/** Over the cap, non-device entries go first: dropping a device is always the safe direction. */
const nonDevicesFirst = (technologies: ReportTechnologies): ReportTechnologies =>
  technologies.length <= ENRICH_REPORT_CORE_MAX_TECHNOLOGIES
    ? technologies
    : [
        ...technologies.filter(({ kind }) => !isDeviceKind(kind)),
        ...technologies.filter(({ kind }) => isDeviceKind(kind)),
      ];

const capWithWarning = <T>(values: T[], max: number, field: string, logger: Logger): T[] => {
  if (values.length <= max) {
    return values;
  }
  logger.warn(`enrich_report_core returned ${values.length} ${field}; keeping the first ${max}`);
  return values.slice(0, max);
};

export type ReportCoreModelOutput = z.infer<typeof reportCoreModelOutputSchema>;

export interface EnrichReportCoreParams {
  text: string;
  iocs: ExtractedIoc[];
  /** When set, preferred over recomputing from the (possibly capped) IOC array. */
  ioc_set_hash?: string | null;
  title?: string;
  article_url?: string;
  report_id?: string;
  truncated?: boolean;
}

export interface ReportBehavior extends z.infer<typeof behaviorSchema> {
  id: string;
  llm_confidence: number;
}

export interface EnrichReportCoreResult
  extends
    Omit<
      ReportCoreModelOutput,
      'approved_ioc_candidate_ids' | 'severity' | 'behaviors' | 'technologies'
    >,
    AdjudicateIocsResult {
  severity: {
    level: SeverityLevel;
    score: number;
    rationale?: string;
  };
  behaviors: ReportBehavior[];
  technologies?: ReportTechnologies | null;
  technologies_version?: number | null;
  context: Omit<ArticleContext, 'text'>;
  model_id: string;
}

const behaviorId = (behavior: z.infer<typeof behaviorSchema>): string =>
  createHash('sha256').update(`${behavior.technique_id}\n${behavior.description}`).digest('hex');

const candidatePayload = (candidates: IocAdjudicationCandidate[]) =>
  candidates.map(({ id, ioc, context }) => ({
    id,
    type: ioc.type,
    value: ioc.value,
    context,
  }));

const iocCandidateInstructions = `IOC candidates were extracted deterministically from the complete source. Return IDs only for
URLs, domains, file hashes, or email addresses the source explicitly attributes to
attacker-controlled infrastructure, a malware sample, or attacker tooling. Approve an email
address only when the source says the attacker used or controls it, for example a phishing or
spoofed sender (including one shown in a quoted message header), a ransom or extortion contact,
a registrant, or an attacker-created account. Never approve citations,
vendor/documentation links, researcher PoCs, navigation, shared-platform roots, examples,
same-origin article links, git commit or object SHAs, certificate or key fingerprints,
package or patch checksums, or hashes of legitimate or vendor-signed binaries. Never approve
contact, reporting, support, or press addresses of the publisher, a vendor, or an agency;
researcher addresses; victim or recipient addresses; or addresses used only to illustrate a
format or a proof of concept. Candidate IDs preserve exact values; do not rewrite an IOC.`;

const buildPrompt = (
  params: EnrichReportCoreParams,
  text: string,
  candidates: IocAdjudicationCandidate[]
): string => `You are a precision-first threat-intelligence extraction engine.

Return one strict structured result covering taxonomy, intrinsic severity, attacker behaviors,
forensic artifacts, affected technologies, Diamond suitability, and IOC verdicts. Use only facts explicitly present in
the source. Do not invent attribution, indicators, urgency, or ATT&CK mappings.

Taxonomy:
- categories: values only from ${JSON.stringify(THREAT_CATEGORIES)}
- regions: values only from ${JSON.stringify(THREAT_REGIONS)}
- relevance: 0 means commentary/PR; 0.5 means IOC-only; 0.75 means described TTPs; 1 means
  concrete commands, registry keys, process patterns, or similarly durable detection behavior.
- diamond_suitable: true only for specific technical actor, campaign, capability,
  infrastructure, or victim evidence suitable for Diamond summarization.

Severity is intrinsic impact if the described attack succeeds:
- critical: unauthenticated RCE, mass supply-chain compromise, full domain/tenant takeover,
  destructive operations, or material business halt.
- high: privilege escalation to admin/root, widespread credential theft, or significant intrusion.
- medium: limited exposure, denial of service, user-interaction exploitation, or ordinary campaign.
- low: background research or low-impact activity. Do not invent urgency.

Behaviors:
- one item per concrete attacker behavior;
- technique_id is an explicitly cited or clearly supported ATT&CK id, otherwise "";
- description must stand alone and name the concrete mechanism;
- telemetry_targets are observable data sources or artifact classes;
- confidence is 0..1 based only on source support.

Artifacts are literal host or campaign evidence that is not already an IOC. Supported artifact
types: ${JSON.stringify(ARTIFACT_TYPES)}.

Technologies are the products the source says are attacked, exploited, abused, or affected.
One item per vendor and product pair, at most the products the source names:
- vendor and product are the names exactly as the source gives them; do not infer a vendor
  the source does not state, and do not list products only mentioned as context, examples,
  or unrelated mitigations;
- kind is one of ${JSON.stringify(TECHNOLOGY_KINDS)}:
  - os: an operating system;
  - host_software: an application, agent, server, or management software that installs and
    runs on a host an endpoint agent could monitor, including OT engineering and
    management software that runs on Windows or Linux;
  - network_appliance: a firewall, router, VPN gateway, load balancer, or similar device
    with no endpoint agent;
  - ot_ics_device: a PLC, RTU, HMI panel, drive, gateway, or other industrial or IoT device
    that runs its own firmware;
  - cloud_service: an infrastructure or platform service run by a cloud provider;
  - saas: a hosted application the victim uses as a customer;
  - library: a package or framework linked into other software;
- if unsure between a device and host software, choose host_software;
- platforms are operating systems or environments the source names for that product, else [];
- evidence_quote is a short verbatim quote from the source that names the product.
Return an empty list when the source names no affected product. Do not guess one.

${iocCandidateInstructions}

Report id: ${params.report_id ?? ''}
Report title: ${params.title ?? ''}
Report URL: ${params.article_url ?? ''}

IOC candidates:
${JSON.stringify(candidatePayload(candidates))}

Source:
${text}`;

/**
 * Follow-up adjudication uses per-candidate context windows only. Resending the
 * full article on every batch would multiply source tokens by batch count.
 */
const buildAdjudicationOnlyPrompt = (
  params: EnrichReportCoreParams,
  candidates: IocAdjudicationCandidate[]
): string => `You are adjudicating threat-intelligence IOC candidates.

${iocCandidateInstructions}

Each candidate includes a short local context window from the source. Judge from that
window and the candidate value alone; do not assume facts that are not present there.

Report id: ${params.report_id ?? ''}
Report title: ${params.title ?? ''}
Report URL: ${params.article_url ?? ''}

IOC candidates:
${JSON.stringify(candidatePayload(candidates))}`;

const withBatchPrepared = (
  base: PreparedIocAdjudication,
  reviewable: IocAdjudicationCandidate[]
): PreparedIocAdjudication => ({
  ...base,
  reviewable,
});

/**
 * Invoke a structured model call with two overflow retries. Candidate bounding is
 * prompt-local: skipped IOCs keep heuristic tiers and are not treated as rejections.
 */
const invokeWithOverflowBounds = async <TParsed>({
  invoke,
  build,
  articleText,
  prepared,
}: {
  invoke: (prompt: string) => Promise<{
    raw: { response_metadata: Record<string, unknown> };
    parsed: TParsed;
  }>;
  build: (text: string, candidates: IocAdjudicationCandidate[]) => string;
  articleText: string;
  prepared: PreparedIocAdjudication;
}): Promise<{
  result: {
    raw: { response_metadata: Record<string, unknown> };
    parsed: TParsed;
  };
  context: ArticleContext;
  reviewed: PreparedIocAdjudication;
}> => {
  let context = fullArticleContext(articleText);
  let reviewed = prepared;
  try {
    const result = await invoke(build(context.text, reviewed.reviewable));
    return { result, context, reviewed };
  } catch (error) {
    if (!isContextLengthExceededError(error as Error)) throw error;
    context = selectOverflowRetryArticleContext(articleText);
    reviewed = boundIocAdjudicationForOverflow(prepared);
    try {
      const result = await invoke(build(context.text, reviewed.reviewable));
      return { result, context, reviewed };
    } catch (retryError) {
      if (!isContextLengthExceededError(retryError as Error)) throw retryError;
      context = furtherShrinkOverflowArticleContext(context);
      reviewed = boundIocAdjudicationForPayload(reviewed);
      const result = await invoke(build(context.text, reviewed.reviewable));
      return { result, context, reviewed };
    }
  }
};

/**
 * Adjudication-only batches omit the article body, so overflow retries only bound
 * the candidate payload (not article windows).
 */
const invokeAdjudicationBatch = async ({
  invoke,
  build,
  prepared,
}: {
  invoke: (prompt: string) => Promise<{
    raw: { response_metadata: Record<string, unknown> };
    parsed: z.infer<typeof iocAdjudicationOnlySchema>;
  }>;
  build: (candidates: IocAdjudicationCandidate[]) => string;
  prepared: PreparedIocAdjudication;
}): Promise<{
  result: {
    raw: { response_metadata: Record<string, unknown> };
    parsed: z.infer<typeof iocAdjudicationOnlySchema>;
  };
  reviewed: PreparedIocAdjudication;
}> => {
  let reviewed = prepared;
  try {
    const result = await invoke(build(reviewed.reviewable));
    return { result, reviewed };
  } catch (error) {
    if (!isContextLengthExceededError(error as Error)) throw error;
    reviewed = boundIocAdjudicationForOverflow(prepared);
    try {
      const result = await invoke(build(reviewed.reviewable));
      return { result, reviewed };
    } catch (retryError) {
      if (!isContextLengthExceededError(retryError as Error)) throw retryError;
      reviewed = boundIocAdjudicationForPayload(reviewed);
      const result = await invoke(build(reviewed.reviewable));
      return { result, reviewed };
    }
  }
};

export const enrichReportCore = async (
  model: ScopedModel,
  logger: Logger,
  params: EnrichReportCoreParams
): Promise<EnrichReportCoreResult> => {
  // Prefer extract_iocs' fingerprint: it hashes before the response cap, so a
  // truncated report keeps the same correlation key the workflow persists.
  const correlationHash =
    params.ioc_set_hash !== undefined ? params.ioc_set_hash : hashIocSet(params.iocs);
  const prepared = prepareIocAdjudication(params);
  const { batches } = chunkIocAdjudicationBatches(prepared.reviewable);
  const [firstBatch = [], ...queuedBatches] = batches;

  const coreStructured = model.chatModel.withStructuredOutput(reportCoreModelOutputSchema, {
    includeRaw: true,
  });
  const adjudicationStructured = model.chatModel.withStructuredOutput(iocAdjudicationOnlySchema, {
    includeRaw: true,
  });

  const coreStartedAt = Date.now();
  const coreCall = await invokeWithOverflowBounds({
    invoke: async (prompt) => {
      const invoked = (await coreStructured.invoke(prompt)) as {
        raw: { response_metadata: Record<string, unknown> };
        parsed: ReportCoreModelOutput | null;
      };
      return requireParsedStructuredOutput(invoked, 'enrich_report_core');
    },
    build: (text, candidates) => buildPrompt(params, text, candidates),
    articleText: params.text,
    prepared: withBatchPrepared(prepared, firstBatch),
  });
  const coreWallMs = Date.now() - coreStartedAt;

  const approvedIds = new Set(
    coreCall.result.parsed.approved_ioc_candidate_ids.filter((id) =>
      coreCall.reviewed.reviewable.some((candidate) => candidate.id === id)
    )
  );
  const reviewedCandidates = [...coreCall.reviewed.reviewable];
  const reviewedIds = new Set(reviewedCandidates.map((candidate) => candidate.id));

  // Overflow may shrink the first batch. Re-queue anything not yet reviewed so it
  // still gets a later adjudication pass instead of a silent heuristic leave-behind.
  const skippedFromFirst = firstBatch.filter((candidate) => !reviewedIds.has(candidate.id));
  const pendingBatches = [
    ...chunkIocAdjudicationBatches([...skippedFromFirst, ...queuedBatches.flat()]).batches,
  ];

  for (const batch of pendingBatches.filter((entry) => entry.length > 0)) {
    const batchStartedAt = Date.now();
    try {
      const batchCall = await invokeAdjudicationBatch({
        invoke: async (prompt) => {
          const invoked = (await adjudicationStructured.invoke(prompt)) as {
            raw: { response_metadata: Record<string, unknown> };
            parsed: z.infer<typeof iocAdjudicationOnlySchema> | null;
          };
          return requireParsedStructuredOutput(invoked, 'enrich_report_core_ioc_batch');
        },
        build: (candidates) => buildAdjudicationOnlyPrompt(params, candidates),
        prepared: withBatchPrepared(prepared, batch),
      });
      const batchWallMs = Date.now() - batchStartedAt;
      for (const id of batchCall.result.parsed.approved_ioc_candidate_ids) {
        if (batchCall.reviewed.reviewable.some((candidate) => candidate.id === id)) {
          approvedIds.add(id);
        }
      }
      for (const candidate of batchCall.reviewed.reviewable) {
        if (!reviewedIds.has(candidate.id)) {
          reviewedCandidates.push(candidate);
          reviewedIds.add(candidate.id);
        }
      }
      logStageUsage(
        logger,
        'enrich_report_core_ioc_batch',
        model.connector.connectorId,
        batchCall.result.raw.response_metadata ?? {},
        batchWallMs
      );
    } catch (error) {
      // A follow-up batch is optional: the already-computed core result (taxonomy,
      // severity, first-batch verdicts) must not be thrown away because one later
      // batch could not produce valid structured output. Leave its candidates out
      // of reviewedIds so they fall into deferredUnreviewed below, same as any
      // other batch-budget deferral.
      logger.warn(
        `enrich_report_core_ioc_batch failed, deferring its ${batch.length} candidates: ` +
          `${(error as Error).message}`
      );
    }
  }

  logStageUsage(
    logger,
    'enrich_report_core',
    model.connector.connectorId,
    coreCall.result.raw.response_metadata ?? {},
    coreWallMs
  );

  // Anything still unreviewed after overflow-bounded follow-ups keeps its heuristic
  // tier (deferred), rather than being labeled a model rejection.
  const deferredUnreviewed =
    prepared.deferredUnreviewed +
    prepared.reviewable.filter((candidate) => !reviewedIds.has(candidate.id)).length;

  const reviewedPrepared: PreparedIocAdjudication = {
    output: prepared.output,
    reviewable: reviewedCandidates,
    deterministicReferences: prepared.deterministicReferences,
    deferredUnreviewed,
  };
  const adjudicated = reconcileIocAdjudication(reviewedPrepared, approvedIds, {
    truncated: params.truncated,
    correlationHash,
  });
  const { text: _text, ...contextMetadata } = coreCall.context;
  const parsed = coreCall.result.parsed;
  // `null` means not assessed, and it is written explicitly because the workflow persists with a
  // merge-patch: an absent key would leave an older list on the document. The model read only
  // part of the article when the context is degraded, so it cannot say "none named".
  const checked =
    parsed.technologies && contextMetadata.mode === 'full'
      ? checkTechnologies(parsed.technologies, params, logger)
      : undefined;
  const technologies = checked
    ? capWithWarning(
        nonDevicesFirst(checked),
        ENRICH_REPORT_CORE_MAX_TECHNOLOGIES,
        'technologies',
        logger
      )
    : null;

  return {
    categories: parsed.categories,
    regions: parsed.regions,
    relevance: parsed.relevance,
    diamond_suitable: parsed.diamond_suitable,
    severity: {
      level: parsed.severity.level,
      score: severityScore(parsed.severity.level),
      ...(parsed.severity.rationale ? { rationale: parsed.severity.rationale } : {}),
    },
    behaviors: capWithWarning(
      parsed.behaviors,
      ENRICH_REPORT_CORE_MAX_BEHAVIORS,
      'behaviors',
      logger
    ).map((behavior) => ({
      ...behavior,
      id: behaviorId(behavior),
      llm_confidence: behavior.confidence,
    })),
    artifacts: capWithWarning(
      parsed.artifacts,
      ENRICH_REPORT_CORE_MAX_ARTIFACTS,
      'artifacts',
      logger
    ),
    technologies,
    // Set only with a list, so a report that was not assessed has null for both.
    technologies_version: technologies ? TECHNOLOGIES_MAPPING_VERSION : null,
    ...adjudicated,
    context: contextMetadata,
    model_id: model.connector.connectorId,
  };
};
