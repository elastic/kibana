/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createHash } from 'node:crypto';
import { MAX_IOC_TIER_BASIS_LENGTH } from '../../../common/threat_intel/contracts/enrichment';
import type { IocType } from '../../../common/threat_intel';
import type { ExtractedIoc, ExtractIocsResult, IocTier } from './extract_iocs';

const SEMANTIC_INDICATOR_PREFIX = 'semantic_indicator:';

/** Prefix an approved candidate's basis without exceeding response schema bounds. */
const semanticIndicatorBasis = (basis: string): string =>
  `${SEMANTIC_INDICATOR_PREFIX}${basis}`.slice(0, MAX_IOC_TIER_BASIS_LENGTH);

/** Candidates per model call; also bounds how many distinct approved ids one call can contribute. */
export const MAX_SEMANTIC_CANDIDATES_PER_BATCH = 300;
/**
 * Hard cap on adjudication *batches* (candidate groups of MAX_SEMANTIC_CANDIDATES_PER_BATCH),
 * not on model calls. `enrichReportCore` folds the first batch into the core
 * extraction call, then re-chunks whatever is left over into up to this many more
 * follow-up calls — so an IOC-rich report can reach 1 + MAX_SEMANTIC_REVIEW_BATCHES
 * model calls in total, not MAX_SEMANTIC_REVIEW_BATCHES.
 */
export const MAX_SEMANTIC_REVIEW_BATCHES = 3;
/** Cap for the first context-overflow retry so candidate JSON cannot re-overflow. */
export const OVERFLOW_MAX_SEMANTIC_CANDIDATES = 50;
/**
 * Second overflow retry: count alone is not enough when values are near the URL
 * length bound. Keep a small set and truncate value/context by payload budget.
 */
export const OVERFLOW_RETRY2_MAX_SEMANTIC_CANDIDATES = 15;
export const OVERFLOW_RETRY2_MAX_PAYLOAD_CHARS = 12_000;
export const OVERFLOW_RETRY2_MAX_VALUE_CHARS = 256;
const OVERFLOW_CONTEXT_CHARS = 120;
const OVERFLOW_RETRY2_CONTEXT_CHARS = 40;
const PROMOTABLE_TIERS: ReadonlySet<IocTier> = new Set([
  'discriminating',
  'contextual',
  'uncertain',
]);

export interface AdjudicateIocsParams {
  text: string;
  iocs: ExtractedIoc[];
  title?: string;
  article_url?: string;
  truncated?: boolean;
}

export interface AdjudicateIocsResult extends ExtractIocsResult {
  anchor_iocs: ExtractedIoc[];
  promotable_count: number;
  adjudication: {
    provider: 'semantic_model';
    reviewed: number;
    approved: number;
    downgraded: number;
    deterministic_references: number;
    /** Candidates held at heuristic tier because batch capacity was exhausted. */
    deferred_unreviewed: number;
  };
}

export interface IocAdjudicationCandidate {
  id: number;
  originalIndex: number;
  ioc: ExtractedIoc;
  context: string;
  /**
   * Set when this candidate's value/context were truncated by the second
   * context-overflow retry (`boundIocAdjudicationForPayload`). A rejection
   * verdict on degraded evidence gets a distinct `tier_basis` so it is not
   * indistinguishable from a full-evidence `semantic_reference` rejection.
   */
  degraded?: boolean;
}

export interface PreparedIocAdjudication {
  output: ExtractedIoc[];
  reviewable: IocAdjudicationCandidate[];
  deterministicReferences: number;
  deferredUnreviewed: number;
}

/**
 * Deterministic correlation fingerprint matching `extract_iocs`: every
 * non-reference/non-denied value, independent of model adjudication or deferral.
 */
export const hashIocSet = (iocs: readonly ExtractedIoc[]): string | null => {
  const eligible = iocs.filter((ioc) => ioc.tier !== 'reference' && ioc.tier !== 'denied');
  if (eligible.length === 0) return null;
  return createHash('sha256')
    .update(
      eligible
        .map((ioc) => ioc.value.toLowerCase())
        .sort()
        .join('\n')
    )
    .digest('hex');
};

const originFor = (value: string): string | undefined => {
  try {
    return new URL(value).origin.toLowerCase();
  } catch {
    return undefined;
  }
};

const hostnameFor = (value: string): string | undefined => {
  try {
    return new URL(value).hostname.toLowerCase();
  } catch {
    return undefined;
  }
};

const isSameOrigin = (ioc: ExtractedIoc, articleUrl?: string): boolean => {
  if (!articleUrl) return false;
  if (ioc.type === 'url') {
    const articleOrigin = originFor(articleUrl);
    const iocOrigin = originFor(ioc.value);
    return Boolean(articleOrigin && iocOrigin && articleOrigin === iocOrigin);
  }
  const articleHost = hostnameFor(articleUrl);
  if (!articleHost) return false;
  return ioc.type === 'domain' && ioc.value.toLowerCase() === articleHost;
};

const SEMANTIC_CANDIDATE_TYPES: ReadonlySet<IocType> = new Set([
  'url',
  'domain',
  'hash',
  'email',
  'ip',
  'cidr',
]);
const isSemanticCandidateType = (type: IocType): boolean => SEMANTIC_CANDIDATE_TYPES.has(type);

/**
 * Hash tier bases the extractor assigns from prose alone. A hash under an IOC heading
 * (`ioc_section`) or written defanged (`defanged_source`) is attributed by its placement and
 * stays deterministic: the model would judge it from a window holding only neighbouring hashes,
 * and a rejection is stored as `reference` with nothing to re-review it. Only a bare high-entropy
 * hash in prose, the commit-SHA case, goes to review.
 */
const PROSE_HASH_BASES: ReadonlySet<string> = new Set(['hash_high_entropy']);

/**
 * Email tier bases the extractor assigns from prose alone. A placeholder host
 * (`placeholder_email`), an email written defanged (`defanged_source`) and one under an IOC
 * heading (`ioc_section`) are decided by the value or its placement and keep their tier. Only a
 * plain-prose address on a real domain goes to review: the same address is a phishing sender in
 * one paragraph and a publisher's contact line in another, and only the text around it says which.
 */
const PROSE_EMAIL_BASES: ReadonlySet<string> = new Set(['uncertain_default']);

const isIpLike = (ioc: ExtractedIoc): boolean => ioc.type === 'ip' || ioc.type === 'cidr';

/** Only ip and cidr values flagged `version_wording` are reviewed; the rest keep their tier. */
const isVersionSuspect = (ioc: ExtractedIoc): boolean =>
  isIpLike(ioc) && ioc.tier_basis === 'version_wording';

/** Whether this IOC, at its extract-time tier and basis, is one the model pass judges. */
const isSemanticCandidate = (ioc: ExtractedIoc): boolean =>
  isSemanticCandidateType(ioc.type) &&
  PROMOTABLE_TIERS.has(ioc.tier) &&
  (ioc.type !== 'hash' || PROSE_HASH_BASES.has(ioc.tier_basis)) &&
  (ioc.type !== 'email' || PROSE_EMAIL_BASES.has(ioc.tier_basis)) &&
  (!isIpLike(ioc) || isVersionSuspect(ioc));

const tierPriority = (tier: IocTier): number => {
  if (tier === 'discriminating') return 0;
  if (tier === 'contextual') return 1;
  return 2;
};

/**
 * Within a tier, emails go after urls, domains and hashes. extract_iocs emits emails first, so
 * ordering by index alone would let a long address list (a recipient list, a breach notice) fill
 * the full-source first batch and the batch budget ahead of every url, domain and hash.
 */
const typePriority = (type: IocType): number => (type === 'email' ? 1 : 0);

/**
 * Flagged IPs that always sort ahead of the other candidates. The rest sort last, so a list of
 * versions cannot crowd out urls, domains and hashes, and the first few can never be the ones a
 * batch budget or an overflow retry cuts.
 */
export const RESERVED_SUSPECT_SLOTS = 10;

const downgrade = (ioc: ExtractedIoc, basis: string): ExtractedIoc => ({
  ...ioc,
  tier: 'reference',
  tier_basis: basis,
});

export const chunkIocAdjudicationBatches = (
  reviewable: IocAdjudicationCandidate[],
  batchSize: number = MAX_SEMANTIC_CANDIDATES_PER_BATCH,
  maxBatches: number = MAX_SEMANTIC_REVIEW_BATCHES
): { batches: IocAdjudicationCandidate[][]; deferred: IocAdjudicationCandidate[] } => {
  const capacity = batchSize * maxBatches;
  const inBudget = reviewable.slice(0, capacity);
  const deferred = reviewable.slice(capacity);
  const batches: IocAdjudicationCandidate[][] = [];
  for (let index = 0; index < inBudget.length; index += batchSize) {
    batches.push(inBudget.slice(index, index + batchSize));
  }
  return { batches, deferred };
};

export const prepareIocAdjudication = (
  params: Pick<AdjudicateIocsParams, 'iocs' | 'article_url'>
): PreparedIocAdjudication => {
  const output = [...params.iocs];
  let deterministicReferences = 0;

  const ordered = params.iocs
    .map((ioc, originalIndex) => ({ ioc, originalIndex }))
    .filter(({ ioc }) => isSemanticCandidate(ioc))
    .filter(({ ioc, originalIndex }) => {
      // Same-origin article links are citations. Markdown link destinations are
      // not: rendered pages also use `[label](url)` for payload URLs, so leave those for
      // semantic review instead of discarding them before the model sees them.
      if (isSameOrigin(ioc, params.article_url)) {
        output[originalIndex] = downgrade(ioc, 'semantic_reference_deterministic');
        deterministicReferences += 1;
        return false;
      }
      return true;
    })
    .sort(
      (left, right) =>
        tierPriority(left.ioc.tier) - tierPriority(right.ioc.tier) ||
        typePriority(left.ioc.type) - typePriority(right.ioc.type) ||
        left.originalIndex - right.originalIndex
    );
  const suspects = ordered.filter(({ ioc }) => isVersionSuspect(ioc));
  const candidates = [
    ...suspects.slice(0, RESERVED_SUSPECT_SLOTS),
    ...ordered.filter(({ ioc }) => !isVersionSuspect(ioc)),
    ...suspects.slice(RESERVED_SUSPECT_SLOTS),
  ];

  // Apply the call budget before batching: an IOC-rich report cannot spend an
  // unbounded number of model calls.
  const capacity = MAX_SEMANTIC_CANDIDATES_PER_BATCH * MAX_SEMANTIC_REVIEW_BATCHES;
  const deferredCount = Math.max(0, candidates.length - capacity);
  const inBudget = candidates.slice(0, capacity);

  const withContext = inBudget.map((candidate) => ({
    ...candidate,
    id: candidate.originalIndex,
    // extract_iocs already located the best occurrence and sliced this window;
    // adjudication no longer re-finds the (already-normalized) value in the article.
    context: candidate.ioc.context ?? '',
  }));

  // A candidate extract_iocs never located in the article cannot be judged.
  // Sending it anyway produces a predictable model rejection that is stored as
  // `semantic_reference`, indistinguishable from a real one, so defer it instead.
  const reviewable = withContext.filter((candidate) => candidate.context.length > 0);
  const unmatchedCount = withContext.length - reviewable.length;

  const { batches } = chunkIocAdjudicationBatches(reviewable);
  // Deferred candidates keep their heuristic tier. They are not a negative
  // model verdict, just past the batch budget for this enrichment run (or, for
  // unmatchedCount, never had a context window to send).

  return {
    output,
    reviewable: batches.flat(),
    deterministicReferences,
    deferredUnreviewed: deferredCount + unmatchedCount,
  };
};

/**
 * First index of `value` in `context`. A dotted number must not match inside a longer one
 * (`5.9.148.21` in `145.9.148.211`); when only embedded matches exist, the first one is used.
 */
const indexOfValue = (context: string, value: string): number => {
  const first = context.indexOf(value);
  if (first < 0 || !/^\d[\d./]*$/.test(value)) return first;
  for (let index = first; index >= 0; index = context.indexOf(value, index + 1)) {
    const embedded =
      /\d\.?$/.test(context.slice(0, index)) || /^\.?\d/.test(context.slice(index + value.length));
    if (!embedded) return index;
  }
  return first;
};

/** Non-embedded indexes of an IP-shaped `value` in `context`, in order. */
const ipMentionIndexes = (context: string, value: string): number[] => {
  if (!/^\d[\d./]*$/.test(value)) return [];
  const indexes: number[] = [];
  for (let index = context.indexOf(value); index >= 0; index = context.indexOf(value, index + 1)) {
    const embedded =
      /\d\.?$/.test(context.slice(0, index)) || /^\.?\d/.test(context.slice(index + value.length));
    if (!embedded) indexes.push(index);
  }
  return indexes;
};

const TWO_MENTION_JOINER = '\n…\n';
// Characters kept after a mention in each half of a two-mention window. Cues usually precede
// the value, so the rest of the half goes before it.
const TWO_MENTION_TRAILING_CHARS = 8;
// Least prose, besides the value itself, a half must hold to be worth keeping.
const TWO_MENTION_MIN_PROSE_CHARS = 24;

/**
 * An IP-shaped value mentioned more than once: one window over the span from the first to the
 * last mention when that leaves room for prose before the first, else the first and the last
 * mention, each with its own share. Null when there is one mention or a share would be too
 * small to hold any prose.
 */
const shrinkAroundFirstAndLastMention = (
  context: string,
  value: string,
  maxChars: number
): string | null => {
  const indexes = ipMentionIndexes(context, value);
  if (indexes.length < 2) return null;
  const first = indexes[0];
  const last = indexes[indexes.length - 1];
  const half = Math.floor((maxChars - TWO_MENTION_JOINER.length) / 2);
  const span = last + value.length - first;
  const slack = maxChars - span - TWO_MENTION_TRAILING_CHARS;
  if (slack >= TWO_MENTION_MIN_PROSE_CHARS) {
    const start = Math.max(0, Math.min(first - slack, context.length - maxChars));
    return context.slice(start, start + maxChars);
  }
  if (half < value.length + TWO_MENTION_MIN_PROSE_CHARS) return null;
  const around = (index: number): string => {
    const start = Math.max(0, index - (half - value.length - TWO_MENTION_TRAILING_CHARS));
    return context.slice(start, start + half);
  };
  return `${around(first)}${TWO_MENTION_JOINER}${around(last)}`;
};

/**
 * Keep a maxChars window centered on the IOC mention. A leading prefix slice
 * would drop the URL/domain when `contextFor` already spent its budget on
 * preceding prose.
 */
const shrinkContextAroundIoc = (context: string, value: string, maxChars: number): string => {
  if (context.length <= maxChars) return context;
  const bothMentions = shrinkAroundFirstAndLastMention(context, value, maxChars);
  if (bothMentions !== null) return bothMentions;
  // Prefer an exact match so case-sensitive URL paths stay centered correctly.
  let index = indexOfValue(context, value);
  if (index < 0) {
    index = indexOfValue(context.toLowerCase(), value.toLowerCase());
  }
  if (index < 0) {
    const start = Math.max(0, Math.floor((context.length - maxChars) / 2));
    return context.slice(start, start + maxChars);
  }
  // When the value alone would fill the window, still keep attribution prose.
  // Prefer characters before the IOC (cues usually precede the value); when the
  // mention is near the start, the remainder of the window covers trailing prose.
  if (value.length >= maxChars) {
    const proseBudget = Math.max(24, Math.floor(maxChars / 3));
    const before = Math.min(index, proseBudget);
    const start = Math.max(0, index - before);
    return context.slice(start, start + maxChars);
  }
  const before = Math.floor((maxChars - value.length) / 2);
  const start = Math.max(0, Math.min(index - before, context.length - maxChars));
  return context.slice(start, start + maxChars);
};

export const candidatePayloadChars = (candidates: IocAdjudicationCandidate[]): number =>
  JSON.stringify(
    candidates.map(({ id, ioc, context }) => ({
      id,
      type: ioc.type,
      value: ioc.value,
      context,
    }))
  ).length;

/**
 * Shrink the candidate set and per-candidate context for a confirmed context
 * overflow retry. Skipped candidates are omitted from `reviewable` only; their
 * heuristic tiers stay intact so they are not treated as model rejections.
 */
export const boundIocAdjudicationForOverflow = (
  prepared: PreparedIocAdjudication,
  maxCandidates: number = OVERFLOW_MAX_SEMANTIC_CANDIDATES,
  maxContextChars: number = OVERFLOW_CONTEXT_CHARS
): PreparedIocAdjudication => {
  const kept = prepared.reviewable.slice(0, maxCandidates).map((candidate) => ({
    ...candidate,
    context: shrinkContextAroundIoc(candidate.context, candidate.ioc.value, maxContextChars),
  }));
  const skipped = prepared.reviewable.length - kept.length;
  return {
    output: prepared.output,
    reviewable: kept,
    deterministicReferences: prepared.deterministicReferences,
    deferredUnreviewed: prepared.deferredUnreviewed + skipped,
  };
};

/**
 * Truncate a long IOC value for an overflow prompt while keeping both ends so
 * path suffixes remain distinguishable (`…` marks the omitted middle).
 */
export const truncateValuePreservingEnds = (value: string, maxChars: number): string => {
  if (value.length <= maxChars) return value;
  const ellipsis = '…';
  if (maxChars <= ellipsis.length + 2) return value.slice(0, maxChars);
  const budget = maxChars - ellipsis.length;
  const head = Math.ceil(budget / 2);
  const tail = Math.floor(budget / 2);
  return `${value.slice(0, head)}${ellipsis}${value.slice(-tail)}`;
};

const promptIdentity = (type: string, value: string): string => `${type}:${value}`;

/**
 * Further shrink an already overflow-bounded candidate set by truncating values
 * and dropping candidates until the JSON payload fits a small reasoning window.
 * Truncation keeps path suffixes; any remaining identical prompt copies are
 * deferred rather than sent as ambiguous duplicates.
 */
export const boundIocAdjudicationForPayload = (
  prepared: PreparedIocAdjudication,
  maxPayloadChars: number = OVERFLOW_RETRY2_MAX_PAYLOAD_CHARS,
  maxCandidates: number = OVERFLOW_RETRY2_MAX_SEMANTIC_CANDIDATES,
  maxValueChars: number = OVERFLOW_RETRY2_MAX_VALUE_CHARS,
  maxContextChars: number = OVERFLOW_RETRY2_CONTEXT_CHARS
): PreparedIocAdjudication => {
  const truncated = prepared.reviewable.slice(0, maxCandidates).map((candidate) => {
    const originalValue = candidate.ioc.value;
    return {
      ...candidate,
      ioc: {
        ...candidate.ioc,
        value: truncateValuePreservingEnds(originalValue, maxValueChars),
        defanged: candidate.ioc.defanged
          ? truncateValuePreservingEnds(candidate.ioc.defanged, maxValueChars)
          : undefined,
      },
      // Center on the original value before truncating the prompt copy.
      context: shrinkContextAroundIoc(candidate.context, originalValue, maxContextChars),
      degraded: true,
    };
  });

  // If two long URLs still collide after end-preserving truncation, defer the
  // duplicates so a single ambiguous prompt cannot verdict the wrong original.
  const seenPromptIds = new Set<string>();
  const unique: IocAdjudicationCandidate[] = [];
  for (const candidate of truncated) {
    const key = promptIdentity(candidate.ioc.type, candidate.ioc.value);
    if (!seenPromptIds.has(key)) {
      seenPromptIds.add(key);
      unique.push(candidate);
    }
  }

  let kept = unique;
  while (kept.length > 1 && candidatePayloadChars(kept) > maxPayloadChars) {
    kept = kept.slice(0, Math.max(1, Math.floor(kept.length / 2)));
  }
  if (candidatePayloadChars(kept) > maxPayloadChars && kept.length === 1) {
    const [only] = kept;
    const room = Math.max(32, maxPayloadChars - 80);
    kept = [
      {
        ...only,
        ioc: {
          ...only.ioc,
          value: truncateValuePreservingEnds(only.ioc.value, room),
          defanged: only.ioc.defanged
            ? truncateValuePreservingEnds(only.ioc.defanged, room)
            : undefined,
        },
        context: '',
      },
    ];
  }

  const skipped = prepared.reviewable.length - kept.length;
  return {
    output: prepared.output,
    reviewable: kept,
    deterministicReferences: prepared.deterministicReferences,
    deferredUnreviewed: prepared.deferredUnreviewed + Math.max(0, skipped),
  };
};

export const reconcileIocAdjudication = (
  prepared: PreparedIocAdjudication,
  approvedIds: ReadonlySet<number>,
  options?: {
    truncated?: boolean;
    /** Pre-adjudication extract fingerprint; must not depend on model verdicts. */
    correlationHash?: string | null;
  }
): AdjudicateIocsResult => {
  const output = [...prepared.output];
  const reviewedIndexes = new Set(prepared.reviewable.map((candidate) => candidate.originalIndex));
  for (const candidate of prepared.reviewable) {
    // Truncated overflow values are prompt-only; approve/reject against the
    // original IOC stored at originalIndex.
    const original = prepared.output[candidate.originalIndex] ?? candidate.ioc;
    output[candidate.originalIndex] = approvedIds.has(candidate.id)
      ? { ...original, tier_basis: semanticIndicatorBasis(original.tier_basis) }
      : downgrade(
          original,
          candidate.degraded ? 'semantic_reference_degraded' : 'semantic_reference'
        );
  }

  // Deferred URL/domain/prose-hash/prose-email/version-flagged ip and cidr candidates keep
  // heuristic tiers in `iocs`, but stay out of anchors / promotion until a model pass reviews
  // them. Candidacy is read off the pre-verdict output, since a verdict rewrites the basis.
  // Correlation hash is separate.
  const candidateIndexes = new Set(
    prepared.output.flatMap((ioc, index) => (isSemanticCandidate(ioc) ? [index] : []))
  );
  for (let index = 0; index < output.length; index++) {
    const ioc = output[index];
    if (
      candidateIndexes.has(index) &&
      PROMOTABLE_TIERS.has(ioc.tier) &&
      !reviewedIndexes.has(index)
    ) {
      output[index] = { ...ioc, deferred_unreviewed: true };
    }
  }

  // `context` is prompt-only (extract_iocs sets it for the model to judge
  // against); `extracted.iocs` is a dynamic: strict nested mapping that does
  // not declare it, so it must never reach the result persist_extractions writes.
  const strippedOutput = output.map(({ context, ...rest }) => rest);

  const anchorIocs = strippedOutput.filter((ioc, index) => {
    if (!PROMOTABLE_TIERS.has(ioc.tier)) return false;
    if (candidateIndexes.has(index) && !reviewedIndexes.has(index)) {
      return false;
    }
    return true;
  });
  return {
    count: strippedOutput.length,
    iocs: strippedOutput,
    // Prefer the extract-time fingerprint. Fallback hashes prepared.output (pre-verdict).
    ioc_set_hash:
      options?.correlationHash !== undefined
        ? options.correlationHash
        : hashIocSet(prepared.output),
    anchor_iocs: anchorIocs,
    promotable_count: anchorIocs.length,
    ...(options?.truncated ? { truncated: true as const } : {}),
    adjudication: {
      provider: 'semantic_model',
      reviewed: prepared.reviewable.length,
      approved: prepared.reviewable.filter((candidate) => approvedIds.has(candidate.id)).length,
      downgraded: prepared.reviewable.filter((candidate) => !approvedIds.has(candidate.id)).length,
      deterministic_references: prepared.deterministicReferences,
      deferred_unreviewed: prepared.deferredUnreviewed,
    },
  };
};
