/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { MAX_IOC_TIER_BASIS_LENGTH } from '../../../common/threat_intel/contracts/enrichment';
import type { ExtractedIoc } from './extract_iocs';
import {
  boundIocAdjudicationForOverflow,
  boundIocAdjudicationForPayload,
  chunkIocAdjudicationBatches,
  MAX_SEMANTIC_CANDIDATES_PER_BATCH,
  MAX_SEMANTIC_REVIEW_BATCHES,
  OVERFLOW_MAX_SEMANTIC_CANDIDATES,
  RESERVED_SUSPECT_SLOTS,
  OVERFLOW_RETRY2_MAX_PAYLOAD_CHARS,
  OVERFLOW_RETRY2_MAX_SEMANTIC_CANDIDATES,
  OVERFLOW_RETRY2_MAX_VALUE_CHARS,
  hashIocSet,
  prepareIocAdjudication,
  reconcileIocAdjudication,
  truncateValuePreservingEnds,
} from './adjudicate_iocs';

// extract_iocs now locates the source span and builds `context` at extraction
// time (it already has the offset of every occurrence), so adjudication only
// ever consumes a candidate's own `context` — it never re-finds a value in the
// article. Fixtures below set `context` directly rather than deriving it from
// article text.
const candidate = (value: string, overrides: Partial<ExtractedIoc> = {}): ExtractedIoc => ({
  type: 'url',
  value,
  defanged: value,
  tier: 'uncertain',
  tier_heuristic: 'uncertain',
  tier_basis: 'uncertain_default',
  context: `The attacker downloaded ${value} during the campaign.`,
  ...overrides,
});

describe('prepareIocAdjudication and reconcileIocAdjudication', () => {
  it('downgrades same-origin article links without semantic review', () => {
    const prepared = prepareIocAdjudication({
      article_url: 'https://research.example/current-post',
      iocs: [candidate('https://research.example/another-post')],
    });
    const result = reconcileIocAdjudication(prepared, new Set());

    expect(result.iocs[0].tier).toBe('reference');
    expect(result.adjudication.deterministic_references).toBe(1);
    expect(prepared.reviewable).toHaveLength(0);
  });

  it('sends non-origin URL candidates to semantic review and applies verdicts by candidate id', () => {
    const malicious = candidate('https://evil.example/payload');
    const documentation = candidate('https://docs.example/product');
    const prepared = prepareIocAdjudication({ iocs: [malicious, documentation] });
    const result = reconcileIocAdjudication(prepared, new Set([0]));

    expect(prepared.reviewable).toHaveLength(2);
    expect(result.iocs[0]).toEqual(
      expect.objectContaining({
        tier: 'uncertain',
        tier_basis: 'semantic_indicator:uncertain_default',
      })
    );
    expect(result.iocs[1]).toEqual(
      expect.objectContaining({ tier: 'reference', tier_basis: 'semantic_reference' })
    );
    expect(result.anchor_iocs).toHaveLength(1);
    expect(result.promotable_count).toBe(1);
    expect(result.ioc_set_hash).toMatch(/^[a-f0-9]{64}$/);
  });

  it('preserves deterministic non-candidate indicators without semantic review', () => {
    const prepared = prepareIocAdjudication({
      iocs: [
        candidate('203.0.113.5', {
          type: 'ip',
          tier: 'discriminating',
          tier_heuristic: 'discriminating',
          tier_basis: 'defanged_source',
          context: undefined,
        }),
      ],
    });
    const result = reconcileIocAdjudication(prepared, new Set());

    expect(result.iocs[0].tier).toBe('discriminating');
    expect(result.promotable_count).toBe(1);
    expect(prepared.reviewable).toHaveLength(0);
  });

  it.each(['ioc_section', 'defanged_source'])(
    'keeps a %s hash deterministic: never reviewed, never deferred, still an anchor',
    (basis) => {
      const hash = 'b'.repeat(64);
      const prepared = prepareIocAdjudication({
        iocs: [
          candidate(hash, {
            type: 'hash',
            tier: 'discriminating',
            tier_heuristic: 'discriminating',
            tier_basis: basis,
            context: `${hash} listed under Indicators.`,
          }),
        ],
      });
      const result = reconcileIocAdjudication(prepared, new Set());

      expect(prepared.reviewable).toHaveLength(0);
      expect(prepared.deferredUnreviewed).toBe(0);
      expect(result.iocs[0]).toEqual(
        expect.objectContaining({ tier: 'discriminating', tier_basis: basis })
      );
      expect(result.iocs[0].deferred_unreviewed).toBeUndefined();
      expect(result.anchor_iocs.some((ioc) => ioc.value === hash)).toBe(true);
      expect(result.promotable_count).toBe(1);
    }
  );

  it('includes a hash with non-empty context in reviewable candidates', () => {
    const hash = 'a'.repeat(64);
    const prepared = prepareIocAdjudication({
      iocs: [
        candidate(hash, {
          type: 'hash',
          tier: 'discriminating',
          tier_heuristic: 'discriminating',
          tier_basis: 'hash_high_entropy',
          context: `Payload hash ${hash}.`,
        }),
      ],
    });

    expect(prepared.reviewable).toHaveLength(1);
    expect(prepared.reviewable[0].ioc.type).toBe('hash');
  });

  it('downgrades an unapproved hash to reference and excludes it from anchors', () => {
    const hash = 'a'.repeat(64);
    const prepared = prepareIocAdjudication({
      iocs: [
        candidate(hash, {
          type: 'hash',
          tier: 'discriminating',
          tier_heuristic: 'discriminating',
          tier_basis: 'hash_high_entropy',
          context: `Payload hash ${hash}.`,
        }),
      ],
    });
    const result = reconcileIocAdjudication(prepared, new Set());

    expect(result.iocs[0].tier).toBe('reference');
    expect(result.iocs[0].tier_basis).toBe('semantic_reference');
    expect(result.anchor_iocs.some((ioc) => ioc.value === hash)).toBe(false);
  });

  it('keeps an approved hash discriminating and includes it in anchors', () => {
    const hash = 'a'.repeat(64);
    const prepared = prepareIocAdjudication({
      iocs: [
        candidate(hash, {
          type: 'hash',
          tier: 'discriminating',
          tier_heuristic: 'discriminating',
          tier_basis: 'hash_high_entropy',
          context: `Payload hash ${hash}.`,
        }),
      ],
    });
    const result = reconcileIocAdjudication(prepared, new Set([0]));

    expect(result.iocs[0].tier).toBe('discriminating');
    expect(result.iocs[0].tier_basis).toBe('semantic_indicator:hash_high_entropy');
    expect(result.anchor_iocs.some((ioc) => ioc.value === hash)).toBe(true);
  });

  it('defers a hash with empty context and excludes it from anchors', () => {
    const hash = 'a'.repeat(64);
    const prepared = prepareIocAdjudication({
      iocs: [
        candidate(hash, {
          type: 'hash',
          tier: 'discriminating',
          tier_heuristic: 'discriminating',
          tier_basis: 'hash_high_entropy',
          context: '',
        }),
      ],
    });
    const result = reconcileIocAdjudication(prepared, new Set());

    expect(prepared.reviewable).toHaveLength(0);
    expect(result.iocs[0].deferred_unreviewed).toBe(true);
    expect(result.anchor_iocs.some((ioc) => ioc.value === hash)).toBe(false);
  });

  it('downgrades an unapproved SHA-1 commit hash the same way as a SHA-256 sample', () => {
    const hash = '31c0ea7d7ff1d1fccb6492e52dab544011628065';
    const prepared = prepareIocAdjudication({
      iocs: [
        candidate(hash, {
          type: 'hash',
          tier: 'discriminating',
          tier_heuristic: 'discriminating',
          tier_basis: 'hash_high_entropy',
          context: `The commit that patched the vulnerabilities is ${hash}.`,
        }),
      ],
    });
    const result = reconcileIocAdjudication(prepared, new Set());

    expect(result.iocs[0].tier).toBe('reference');
    expect(result.iocs[0].tier_basis).toBe('semantic_reference');
    expect(result.anchor_iocs.some((ioc) => ioc.value === hash)).toBe(false);
  });

  it('defers a candidate with an empty context instead of sending it', () => {
    // extract_iocs never located this value's occurrence in the article
    // (context stays '') — sending it anyway would produce a predictable model
    // rejection indistinguishable from a real semantic_reference verdict.
    const prepared = prepareIocAdjudication({
      iocs: [
        candidate('https://evil.example/', {
          tier: 'discriminating',
          tier_heuristic: 'discriminating',
          tier_basis: 'url_path_entropy',
          context: '',
        }),
      ],
    });

    expect(prepared.reviewable).toHaveLength(0);
    expect(prepared.deferredUnreviewed).toBe(1);

    const adjudicated = reconcileIocAdjudication(prepared, new Set());
    expect(adjudicated.iocs[0].tier).toBe('discriminating');
    expect(adjudicated.iocs[0].deferred_unreviewed).toBe(true);
    expect(adjudicated.anchor_iocs).toHaveLength(0);
    expect(adjudicated.adjudication.deferred_unreviewed).toBe(1);
  });

  it('strips context from every output IOC, not just reviewed ones', () => {
    // extracted.iocs is a dynamic: strict nested mapping that does not declare
    // `context`; persist_extractions would fail if it leaked through.
    const reviewed = candidate('https://evil.example/payload');
    const deterministic = candidate('https://research.example/another-post');
    const hash = candidate('a'.repeat(64), {
      type: 'hash',
      tier: 'discriminating',
      tier_heuristic: 'discriminating',
      tier_basis: 'hash_high_entropy',
    });
    const prepared = prepareIocAdjudication({
      article_url: 'https://research.example/current-post',
      iocs: [reviewed, deterministic, hash],
    });
    const result = reconcileIocAdjudication(prepared, new Set([0]));

    for (const ioc of result.iocs) {
      expect(ioc).not.toHaveProperty('context');
    }
  });

  it('keeps an approved tier_basis within the response schema bound', () => {
    const longBasis = 'b'.repeat(MAX_IOC_TIER_BASIS_LENGTH);
    const prepared = prepareIocAdjudication({
      iocs: [candidate('https://evil.example/payload', { tier_basis: longBasis })],
    });
    const result = reconcileIocAdjudication(prepared, new Set([0]));

    expect(result.iocs[0].tier_basis.startsWith('semantic_indicator:')).toBe(true);
    expect(result.iocs[0].tier_basis.length).toBe(MAX_IOC_TIER_BASIS_LENGTH);
  });

  it('bounds candidate count and context for overflow retry without rejecting skipped IOCs', () => {
    const iocs = Array.from({ length: OVERFLOW_MAX_SEMANTIC_CANDIDATES + 10 }, (_, index) =>
      candidate(`https://evil.example/payload-${index}`, {
        tier: 'discriminating',
        tier_heuristic: 'discriminating',
        tier_basis: 'url_path_entropy',
      })
    );
    const prepared = prepareIocAdjudication({ iocs });
    const bounded = boundIocAdjudicationForOverflow(prepared);
    const result = reconcileIocAdjudication(bounded, new Set([0]));

    expect(bounded.reviewable).toHaveLength(OVERFLOW_MAX_SEMANTIC_CANDIDATES);
    expect(bounded.deferredUnreviewed).toBe(10);
    expect(bounded.reviewable.every((entry) => entry.context.length <= 120)).toBe(true);
    // Skipped candidates keep their heuristic tier; only reviewed IDs are verdicted.
    expect(result.iocs[OVERFLOW_MAX_SEMANTIC_CANDIDATES].tier).toBe('discriminating');
    expect(result.adjudication.deferred_unreviewed).toBe(10);
    // Deferred URL/domain IOCs stay out of anchors until reviewed.
    expect(
      result.anchor_iocs.some((ioc) => ioc.value === iocs[OVERFLOW_MAX_SEMANTIC_CANDIDATES].value)
    ).toBe(false);
  });

  it('centers overflow context on the IOC instead of taking a leading prefix', () => {
    const url = 'https://evil.example/payload';
    const context = `${'leading attribution prose '.repeat(20)}${url} trailing notes`;
    const prepared = prepareIocAdjudication({ iocs: [candidate(url, { context })] });
    expect(prepared.reviewable[0].context.length).toBeGreaterThan(120);

    const bounded = boundIocAdjudicationForOverflow(prepared);

    expect(bounded.reviewable[0].context.length).toBeLessThanOrEqual(120);
    expect(bounded.reviewable[0].context).toContain(url);
  });

  it('keeps attribution prose when an overflow window is shorter than the URL', () => {
    const url = `https://evil.example/${'a'.repeat(200)}`;
    const context = `The attacker downloaded ${url} during exfiltration.`;
    const prepared = prepareIocAdjudication({ iocs: [candidate(url, { context })] });
    const bounded = boundIocAdjudicationForOverflow(prepared, 1, 80);

    expect(bounded.reviewable[0].context.length).toBeLessThanOrEqual(80);
    expect(bounded.reviewable[0].context).toContain('attacker downloaded');
    expect(bounded.reviewable[0].context).toContain('https://evil.example/');
  });

  it('reviews candidates in bounded batches instead of discarding overflow as reference', () => {
    const total =
      MAX_SEMANTIC_CANDIDATES_PER_BATCH * MAX_SEMANTIC_REVIEW_BATCHES +
      MAX_SEMANTIC_CANDIDATES_PER_BATCH;
    const iocs = Array.from({ length: total }, (_, index) =>
      candidate(`https://evil.example/payload-${index}`, {
        tier: 'discriminating',
        tier_heuristic: 'discriminating',
        tier_basis: 'url_path_entropy',
      })
    );
    const prepared = prepareIocAdjudication({ iocs });
    const { batches, deferred } = chunkIocAdjudicationBatches(prepared.reviewable);

    expect(batches).toHaveLength(MAX_SEMANTIC_REVIEW_BATCHES);
    expect(batches.every((batch) => batch.length <= MAX_SEMANTIC_CANDIDATES_PER_BATCH)).toBe(true);
    expect(prepared.deferredUnreviewed).toBe(MAX_SEMANTIC_CANDIDATES_PER_BATCH);
    expect(deferred).toHaveLength(0);
    expect(prepared.reviewable).toHaveLength(
      MAX_SEMANTIC_CANDIDATES_PER_BATCH * MAX_SEMANTIC_REVIEW_BATCHES
    );
    // Capacity leftovers keep heuristic tiers rather than becoming reference.
    expect(iocs[prepared.reviewable.length].tier).toBe('discriminating');
    expect(prepared.output[prepared.reviewable.length].tier).toBe('discriminating');
  });

  it('does not treat a different port as the same origin citation', () => {
    const prepared = prepareIocAdjudication({
      article_url: 'https://blog.example/article',
      iocs: [candidate('https://blog.example:8443/payload')],
    });

    expect(prepared.reviewable).toHaveLength(1);
    expect(prepared.deterministicReferences).toBe(0);
  });

  it('does not treat http and https as the same origin citation', () => {
    const prepared = prepareIocAdjudication({
      article_url: 'https://blog.example/article',
      iocs: [candidate('http://blog.example/payload')],
    });

    expect(prepared.reviewable).toHaveLength(1);
    expect(prepared.deterministicReferences).toBe(0);
  });

  it('applies the semantic review budget before batching', () => {
    const capacity = MAX_SEMANTIC_CANDIDATES_PER_BATCH * MAX_SEMANTIC_REVIEW_BATCHES;
    const total = capacity + 25;
    const iocs = Array.from({ length: total }, (_, index) =>
      candidate(`https://evil.example/payload-${index}`, {
        tier: 'discriminating',
        tier_heuristic: 'discriminating',
        tier_basis: 'url_path_entropy',
      })
    );
    const prepared = prepareIocAdjudication({ iocs });

    expect(prepared.reviewable).toHaveLength(capacity);
    expect(prepared.deferredUnreviewed).toBe(25);
    // Deferred IOCs stay on the heuristic tier and are absent from reviewable.
    expect(prepared.output[capacity].tier).toBe('discriminating');
    expect(prepared.reviewable.some((entry) => entry.id === capacity)).toBe(false);
  });

  it('shrinks candidate payload by size on a second overflow retry', () => {
    const iocs = Array.from({ length: OVERFLOW_MAX_SEMANTIC_CANDIDATES }, (_, index) =>
      candidate(`https://evil.example/${'a'.repeat(1_800)}-${index}`)
    );
    const prepared = prepareIocAdjudication({ iocs });
    const first = boundIocAdjudicationForOverflow(prepared);
    const second = boundIocAdjudicationForPayload(first);

    expect(first.reviewable).toHaveLength(OVERFLOW_MAX_SEMANTIC_CANDIDATES);
    expect(second.reviewable.length).toBeGreaterThan(0);
    expect(second.reviewable.length).toBeLessThanOrEqual(OVERFLOW_RETRY2_MAX_SEMANTIC_CANDIDATES);
    expect(
      JSON.stringify(
        second.reviewable.map(({ id, ioc, context }) => ({
          id,
          type: ioc.type,
          value: ioc.value,
          context,
        }))
      ).length
    ).toBeLessThanOrEqual(OVERFLOW_RETRY2_MAX_PAYLOAD_CHARS);
  });

  it('marks a retry-2 rejection with a degraded tier_basis, not semantic_reference', () => {
    const iocs = Array.from({ length: OVERFLOW_MAX_SEMANTIC_CANDIDATES }, (_, index) =>
      candidate(`https://evil.example/${'a'.repeat(1_800)}-${index}`)
    );
    const prepared = prepareIocAdjudication({ iocs });
    const second = boundIocAdjudicationForPayload(boundIocAdjudicationForOverflow(prepared));

    expect(second.reviewable.every((candidateEntry) => candidateEntry.degraded)).toBe(true);

    const adjudicated = reconcileIocAdjudication(second, new Set());
    const rejected = second.reviewable.map((candidateEntry) => candidateEntry.originalIndex);
    for (const index of rejected) {
      expect(adjudicated.iocs[index].tier_basis).toBe('semantic_reference_degraded');
    }
  });

  it('keeps long URL suffixes distinguishable after payload truncation', () => {
    const prefix = `https://evil.example/${'a'.repeat(1_800)}`;
    const left = `${prefix}-LEFT_UNIQUE`;
    const right = `${prefix}-RIGHT_UNIQUE`;
    const iocs = [candidate(left), candidate(right)];
    const prepared = prepareIocAdjudication({ iocs });
    const second = boundIocAdjudicationForPayload(boundIocAdjudicationForOverflow(prepared));

    expect(second.reviewable).toHaveLength(2);
    expect(second.reviewable[0].ioc.value).not.toBe(second.reviewable[1].ioc.value);
    expect(second.reviewable[0].ioc.value).toContain('LEFT_UNIQUE');
    expect(second.reviewable[1].ioc.value).toContain('RIGHT_UNIQUE');
    expect(second.reviewable[0].ioc.value.length).toBeLessThanOrEqual(
      OVERFLOW_RETRY2_MAX_VALUE_CHARS
    );
  });

  it('defers remaining prompt collisions instead of sending identical copies', () => {
    // Differ only in the omitted middle so end-preserving truncation collides.
    const head = 'H'.repeat(128);
    const midA = 'A'.repeat(800);
    const midB = 'B'.repeat(800);
    const tail = 'T'.repeat(127);
    const left = `${head}${midA}${tail}`;
    const right = `${head}${midB}${tail}`;
    const truncatedLeft = truncateValuePreservingEnds(left, OVERFLOW_RETRY2_MAX_VALUE_CHARS);
    const truncatedRight = truncateValuePreservingEnds(right, OVERFLOW_RETRY2_MAX_VALUE_CHARS);
    expect(truncatedLeft).toBe(truncatedRight);

    const iocs = [
      candidate(`https://evil.example/${left}`),
      candidate(`https://evil.example/${right}`),
    ];
    // Re-check with the scheme prefix included in the truncated form.
    const withSchemeLeft = truncateValuePreservingEnds(
      iocs[0].value,
      OVERFLOW_RETRY2_MAX_VALUE_CHARS
    );
    const withSchemeRight = truncateValuePreservingEnds(
      iocs[1].value,
      OVERFLOW_RETRY2_MAX_VALUE_CHARS
    );
    expect(withSchemeLeft).toBe(withSchemeRight);

    const prepared = prepareIocAdjudication({ iocs });
    const second = boundIocAdjudicationForPayload(boundIocAdjudicationForOverflow(prepared));

    expect(second.reviewable).toHaveLength(1);
    expect(second.deferredUnreviewed).toBeGreaterThanOrEqual(1);
  });

  it('excludes deferred URL candidates from anchors until reviewed', () => {
    const capacity = MAX_SEMANTIC_CANDIDATES_PER_BATCH * MAX_SEMANTIC_REVIEW_BATCHES;
    const iocs = Array.from({ length: capacity + 5 }, (_, index) =>
      candidate(`https://evil.example/payload-${index}`, {
        tier: 'discriminating',
        tier_heuristic: 'discriminating',
        tier_basis: 'url_path_entropy',
      })
    );
    const hash = candidate('a'.repeat(64), {
      type: 'hash',
      tier: 'discriminating',
      tier_heuristic: 'discriminating',
      tier_basis: 'hash_high_entropy',
      context: `Payload hash ${'a'.repeat(64)}.`,
    });
    // Hash first so it sits inside capacity and is reviewed while 6 URLs overflow.
    const all = [hash, ...iocs];
    const prepared = prepareIocAdjudication({ iocs: all });
    const approved = new Set(prepared.reviewable.map((entry) => entry.id));
    const result = reconcileIocAdjudication(prepared, approved);

    expect(prepared.deferredUnreviewed).toBe(6);
    expect(result.iocs[capacity + 1].deferred_unreviewed).toBe(true);
    expect(result.anchor_iocs.some((ioc) => ioc.type === 'hash')).toBe(true);
    expect(result.promotable_count).toBe(capacity);
  });

  it('keeps ioc_set_hash independent of deferred anchors', () => {
    const capacity = MAX_SEMANTIC_CANDIDATES_PER_BATCH * MAX_SEMANTIC_REVIEW_BATCHES;
    const iocs = Array.from({ length: capacity + 5 }, (_, index) =>
      candidate(`https://evil.example/payload-${index}`, {
        tier: 'discriminating',
        tier_heuristic: 'discriminating',
        tier_basis: 'url_path_entropy',
      })
    );
    const prepared = prepareIocAdjudication({ iocs });
    const approved = new Set(prepared.reviewable.map((entry) => entry.id));
    const result = reconcileIocAdjudication(prepared, approved, {
      correlationHash: hashIocSet(iocs),
    });

    expect(result.ioc_set_hash).toBe(hashIocSet(iocs));
    expect(result.adjudication.deferred_unreviewed).toBe(5);
    expect(result.anchor_iocs).toHaveLength(capacity);
  });
});

describe('prose email candidates', () => {
  const email = (value: string, overrides: Partial<ExtractedIoc> = {}): ExtractedIoc =>
    candidate(value, {
      type: 'email',
      context: `The phishing sender was ${value} in this campaign.`,
      ...overrides,
    });

  it('sends a prose email with context to review', () => {
    const prepared = prepareIocAdjudication({ iocs: [email('actor@evil-corp.com')] });

    expect(prepared.reviewable).toHaveLength(1);
    expect(prepared.reviewable[0].ioc.type).toBe('email');
  });

  it.each([
    ['defanged_source', 'discriminating'],
    ['ioc_section', 'discriminating'],
  ] as const)('keeps a %s email out of review and at its tier', (basis, tier) => {
    const prepared = prepareIocAdjudication({
      iocs: [email('actor@evil-corp.com', { tier, tier_heuristic: tier, tier_basis: basis })],
    });
    const result = reconcileIocAdjudication(prepared, new Set());

    expect(prepared.reviewable).toHaveLength(0);
    expect(prepared.deferredUnreviewed).toBe(0);
    expect(result.iocs[0]).toEqual(expect.objectContaining({ tier, tier_basis: basis }));
    expect(result.iocs[0].deferred_unreviewed).toBeUndefined();
  });

  it('keeps a placeholder email out of review at reference', () => {
    const prepared = prepareIocAdjudication({
      iocs: [
        email('test@test.com', {
          tier: 'reference',
          tier_heuristic: 'reference',
          tier_basis: 'placeholder_email',
        }),
      ],
    });
    const result = reconcileIocAdjudication(prepared, new Set());

    expect(prepared.reviewable).toHaveLength(0);
    expect(result.iocs[0]).toEqual(
      expect.objectContaining({ tier: 'reference', tier_basis: 'placeholder_email' })
    );
  });

  it('keeps an approved email uncertain with the prefixed basis and anchors it', () => {
    const prepared = prepareIocAdjudication({ iocs: [email('actor@evil-corp.com')] });
    const result = reconcileIocAdjudication(prepared, new Set([0]));

    expect(result.iocs[0].tier).toBe('uncertain');
    expect(result.iocs[0].tier_basis).toBe('semantic_indicator:uncertain_default');
    expect(result.anchor_iocs.some((ioc) => ioc.value === 'actor@evil-corp.com')).toBe(true);
  });

  it('downgrades a rejected email to reference / semantic_reference and drops it from anchors', () => {
    const prepared = prepareIocAdjudication({ iocs: [email('contact@cisa.dhs.gov')] });
    const result = reconcileIocAdjudication(prepared, new Set());

    expect(result.iocs[0].tier).toBe('reference');
    expect(result.iocs[0].tier_basis).toBe('semantic_reference');
    expect(result.anchor_iocs.some((ioc) => ioc.value === 'contact@cisa.dhs.gov')).toBe(false);
  });

  it('marks a degraded overflow rejection semantic_reference_degraded', () => {
    const iocs = Array.from({ length: OVERFLOW_MAX_SEMANTIC_CANDIDATES }, (_, index) =>
      email(`actor${index}@evil-corp.com`)
    );
    const second = boundIocAdjudicationForPayload(
      boundIocAdjudicationForOverflow(prepareIocAdjudication({ iocs }))
    );
    const adjudicated = reconcileIocAdjudication(second, new Set());

    expect(second.reviewable.length).toBeGreaterThan(0);
    for (const entry of second.reviewable) {
      expect(adjudicated.iocs[entry.originalIndex].tier_basis).toBe('semantic_reference_degraded');
    }
  });

  it('reviews urls before emails of the same tier, whatever their extract order', () => {
    const capacity = MAX_SEMANTIC_CANDIDATES_PER_BATCH * MAX_SEMANTIC_REVIEW_BATCHES;
    const emails = Array.from({ length: capacity }, (_, index) =>
      email(`victim${index}@riverton-hospital.org`)
    );
    const url = candidate('https://evil-corp.com/payload.bin');
    const prepared = prepareIocAdjudication({ iocs: [...emails, url] });
    const result = reconcileIocAdjudication(prepared, new Set());

    expect(prepared.reviewable[0].ioc.value).toBe(url.value);
    expect(prepared.deferredUnreviewed).toBe(1);
    expect(result.iocs[capacity].deferred_unreviewed).toBeUndefined();
    expect(result.iocs[capacity - 1].deferred_unreviewed).toBe(true);
  });

  it('keeps urls in the first overflow retry ahead of emails', () => {
    const emails = Array.from({ length: OVERFLOW_MAX_SEMANTIC_CANDIDATES }, (_, index) =>
      email(`victim${index}@riverton-hospital.org`)
    );
    const url = candidate('https://evil-corp.com/payload.bin');
    const bounded = boundIocAdjudicationForOverflow(
      prepareIocAdjudication({ iocs: [...emails, url] })
    );

    expect(bounded.reviewable).toHaveLength(OVERFLOW_MAX_SEMANTIC_CANDIDATES);
    expect(bounded.reviewable[0].ioc.value).toBe(url.value);
  });

  it('keeps tier ahead of type when ordering candidates', () => {
    const prepared = prepareIocAdjudication({
      iocs: [
        candidate('https://evil-corp.com/a', { tier: 'contextual', tier_heuristic: 'contextual' }),
        email('actor@evil-corp.com', {
          tier: 'discriminating',
          tier_heuristic: 'discriminating',
        }),
      ],
    });

    expect(prepared.reviewable.map((entry) => entry.ioc.type)).toEqual(['email', 'url']);
  });

  it('defers an email past the batch budget and keeps it out of anchors', () => {
    const capacity = MAX_SEMANTIC_CANDIDATES_PER_BATCH * MAX_SEMANTIC_REVIEW_BATCHES;
    const iocs = Array.from({ length: capacity + 1 }, (_, index) =>
      email(`actor${index}@evil-corp.com`)
    );
    const prepared = prepareIocAdjudication({ iocs });
    const result = reconcileIocAdjudication(prepared, new Set());
    const last = `actor${capacity}@evil-corp.com`;

    expect(prepared.deferredUnreviewed).toBe(1);
    expect(result.iocs[capacity].deferred_unreviewed).toBe(true);
    expect(result.anchor_iocs.some((ioc) => ioc.value === last)).toBe(false);
  });
});

describe('version-flagged ip and cidr candidates', () => {
  const IP = '185.220.101.4';
  const ipCandidate = (value: string, overrides: Partial<ExtractedIoc> = {}): ExtractedIoc => {
    const { tier = 'uncertain' } = overrides;
    return candidate(value, {
      type: value.includes('/') ? 'cidr' : 'ip',
      tier,
      tier_heuristic: tier,
      tier_basis: 'version_wording',
      context: `Affected versions include ${value} of the firmware.`,
      ...overrides,
    });
  };
  const ips = (count: number, overrides: Partial<ExtractedIoc> = {}): ExtractedIoc[] =>
    Array.from({ length: count }, (_, index) =>
      ipCandidate(`20.1.${index % 250}.${Math.floor(index / 250) + 1}`, overrides)
    );
  const url = candidate('https://evil-corp.com/payload.bin');
  const email = candidate('actor@evil-corp.com', { type: 'email' });

  it('centers an overflow window on the address and not on a longer one that contains it', () => {
    const value = '5.9.148.21';
    const context = `${'The scanner 145.9.148.211 probed the host. '.repeat(6)}${'x'.repeat(60)} the C2 server is ${value} for payloads.`;
    const prepared = prepareIocAdjudication({ iocs: [ipCandidate(value, { context })] });

    const [{ context: kept }] = boundIocAdjudicationForOverflow(prepared, 1, 90).reviewable;

    expect(kept.length).toBeLessThanOrEqual(90);
    expect(kept).toContain('the C2 server is 5.9.148.21');
  });

  it.each(['ip', 'cidr'] as const)('sends a version_wording %s to review', (type) => {
    const prepared = prepareIocAdjudication({
      iocs: [ipCandidate(type === 'ip' ? IP : `${IP}/24`)],
    });

    expect(prepared.reviewable.map((entry) => entry.ioc.type)).toEqual([type]);
  });

  it.each([
    ['uncertain_default', 'uncertain'],
    ['ioc_section', 'discriminating'],
    ['defanged_source', 'discriminating'],
    ['cidr_broad', 'contextual'],
    ['private_ip', 'reference'],
  ] as const)('keeps a %s ip out of review and out of the deferred set', (basis, tier) => {
    const prepared = prepareIocAdjudication({
      iocs: [ipCandidate(IP, { tier, tier_basis: basis, context: undefined })],
    });
    const [ioc] = reconcileIocAdjudication(prepared, new Set()).iocs;

    expect(prepared.reviewable).toHaveLength(0);
    expect(prepared.deferredUnreviewed).toBe(0);
    expect(ioc).toEqual(expect.objectContaining({ tier, tier_basis: basis }));
    expect(ioc.deferred_unreviewed).toBeUndefined();
  });

  it.each([
    ['approved', [0], 'discriminating', 'semantic_indicator:version_wording', [IP]],
    ['rejected', [], 'reference', 'semantic_reference', []],
  ] as const)(
    '%s suspect gets its verdict tier and anchors',
    (_, approved, tier, basis, anchors) => {
      const prepared = prepareIocAdjudication({
        iocs: [ipCandidate(IP, { tier: 'discriminating' })],
      });
      const result = reconcileIocAdjudication(prepared, new Set(approved));

      expect(result.iocs[0]).toEqual(expect.objectContaining({ tier, tier_basis: basis }));
      expect(result.anchor_iocs.map((ioc) => ioc.value)).toEqual(anchors);
    }
  );

  it('marks a degraded overflow rejection of a suspect semantic_reference_degraded', () => {
    const second = boundIocAdjudicationForPayload(
      boundIocAdjudicationForOverflow(
        prepareIocAdjudication({ iocs: ips(OVERFLOW_MAX_SEMANTIC_CANDIDATES) })
      )
    );
    const adjudicated = reconcileIocAdjudication(second, new Set());

    expect(second.reviewable.length).toBeGreaterThan(0);
    for (const entry of second.reviewable) {
      expect(adjudicated.iocs[entry.originalIndex].tier_basis).toBe('semantic_reference_degraded');
    }
  });

  it('defers a suspect with an empty context and keeps it out of anchors', () => {
    const prepared = prepareIocAdjudication({
      iocs: [ipCandidate(IP, { tier: 'discriminating', context: '' })],
    });
    const result = reconcileIocAdjudication(prepared, new Set());

    expect(prepared.reviewable).toHaveLength(0);
    expect(prepared.deferredUnreviewed).toBe(1);
    expect(result.iocs[0]).toEqual(
      expect.objectContaining({ tier: 'discriminating', deferred_unreviewed: true })
    );
    expect(result.anchor_iocs).toEqual([]);
  });

  it('sorts a discriminating suspect ahead of an uncertain url and an email', () => {
    const prepared = prepareIocAdjudication({
      iocs: [ipCandidate(`${IP}/24`, { tier: 'discriminating' }), url, email],
    });

    expect(prepared.reviewable.map((entry) => entry.ioc.type)).toEqual(['cidr', 'url', 'email']);
  });

  it('sorts suspects past the reserved slots after every other candidate', () => {
    const suspects = ips(RESERVED_SUSPECT_SLOTS + 2, { tier: 'discriminating' });
    const prepared = prepareIocAdjudication({ iocs: [...suspects, url, email] });
    const types = prepared.reviewable.map((entry) => entry.ioc.type);

    expect(types.slice(0, RESERVED_SUSPECT_SLOTS)).toEqual(
      Array(RESERVED_SUSPECT_SLOTS).fill('ip')
    );
    expect(types.slice(RESERVED_SUSPECT_SLOTS, RESERVED_SUSPECT_SLOTS + 2)).toEqual([
      'url',
      'email',
    ]);
    expect(types.slice(RESERVED_SUSPECT_SLOTS + 2)).toEqual(['ip', 'ip']);
  });

  it('defers suspects past the reserved slots before any url, domain, hash or email', () => {
    const capacity = MAX_SEMANTIC_CANDIDATES_PER_BATCH * MAX_SEMANTIC_REVIEW_BATCHES;
    const suspects = ips(capacity, { tier: 'discriminating' });
    const prepared = prepareIocAdjudication({ iocs: [...suspects, url, email] });
    const result = reconcileIocAdjudication(prepared, new Set());

    expect(prepared.deferredUnreviewed).toBe(2);
    expect(
      prepared.reviewable
        .slice(RESERVED_SUSPECT_SLOTS, RESERVED_SUSPECT_SLOTS + 2)
        .map((entry) => entry.ioc.type)
    ).toEqual(['url', 'email']);
    expect(result.iocs[capacity].deferred_unreviewed).toBeUndefined();
    expect(result.iocs[capacity + 1].deferred_unreviewed).toBeUndefined();
    expect(result.iocs[capacity - 1].deferred_unreviewed).toBe(true);
    expect(result.anchor_iocs.map((ioc) => ioc.value)).not.toContain(suspects[capacity - 1].value);
  });

  it('keeps only the reserved suspects ahead of a url in the first overflow retry', () => {
    const bounded = boundIocAdjudicationForOverflow(
      prepareIocAdjudication({ iocs: [...ips(OVERFLOW_MAX_SEMANTIC_CANDIDATES), url] })
    );

    expect(bounded.reviewable[RESERVED_SUSPECT_SLOTS].ioc.value).toBe(url.value);
    expect(bounded.reviewable).toHaveLength(OVERFLOW_MAX_SEMANTIC_CANDIDATES);
  });

  describe.each([
    ['ip', IP],
    ['cidr', `${IP}/24`],
  ])('overflow context for a %s', (_, value) => {
    const later = `The attackers updated to ${value} today.`;
    it.each([
      [
        'a plain mention then version wording',
        `The actor's C2 server was ${value} in March.`,
        `The flaw is fixed in ${value} for all users.`,
      ],
      [
        'version wording then a later attacker mention',
        `The flaw is fixed in ${value} for all users.`,
        later,
      ],
      ['Resolved in then a later attacker mention', `Resolved in ${value} for all users.`, later],
      [
        'a firmware shorthand then a later attacker mention',
        `Shipped with fw ${value} for all users.`,
        later,
      ],
      [
        'an affected-versions list then a later attacker mention',
        `Affected versions:\n\n- Product ${value}`,
        later,
      ],
      [
        'a version-joined mention then a later attacker mention',
        `Fixed in version 1.2.3.4, ${value}.`,
        later,
      ],
      [
        'a plain first mention then a later keyword near a version',
        `The intruders sent stolen files to ${value} last week.`,
        `Upgrade the malware scanner to version ${value} now.`,
      ],
    ])('keeps both mentions of %s', (__, first, second) => {
      const context = `${first} ${'p'.repeat(150)}\n…\n${second}`;
      const [{ context: window }] = boundIocAdjudicationForOverflow(
        prepareIocAdjudication({ iocs: [ipCandidate(value, { context })] })
      ).reviewable;

      expect(window.length).toBeLessThanOrEqual(120);
      expect(window.match(new RegExp(value.replace(/[./]/g, '\\$&'), 'g'))).toHaveLength(2);
      expect(window).toContain(second.slice(0, second.indexOf(value) + value.length).slice(-30));
      expect(window).toContain(first.slice(0, first.indexOf(value) + value.length).slice(-30));
    });

    it.each([0, 25])(
      'keeps both mentions in one window with no joiner when they are close (%i filler characters)',
      (filler) => {
        const context = `${'q'.repeat(150)} fixed in ${value} and attackers updated C2 to${' '.repeat(filler)} ${value} ${'r'.repeat(150)}`;
        const [{ context: window }] = boundIocAdjudicationForOverflow(
          prepareIocAdjudication({ iocs: [ipCandidate(value, { context })] })
        ).reviewable;

        expect(window).toHaveLength(120);
        expect(window).not.toContain('\n…\n');
        expect(window).toContain(`fixed in ${value}`);
        expect(window).toContain(`C2 to${' '.repeat(filler)} ${value}`);
      }
    );

    it.each([60, 85, 110])(
      'keeps both mentions in two halves when they are %i characters apart',
      (gap) => {
        const first = `The flaw is fixed in ${value}`;
        const second = `the attackers later updated their C2 to ${value}`;
        const context = `${'q'.repeat(150)} ${first}${' '.repeat(gap - first.length - 1)}${second} ${'r'.repeat(150)}`;
        const [{ context: window }] = boundIocAdjudicationForOverflow(
          prepareIocAdjudication({ iocs: [ipCandidate(value, { context })] })
        ).reviewable;

        expect(window.length).toBeLessThanOrEqual(120);
        expect(window).toContain('\n…\n');
        expect(window).toContain(`fixed in ${value}`);
        expect(window).toContain(`C2 to ${value}`);
      }
    );

    it('keeps both mentions of a one-window context whose mentions are far apart', () => {
      const context = `Updated to ${value} ${'x'.repeat(170)} the C2 server was ${value} today`;
      const [{ context: window }] = boundIocAdjudicationForOverflow(
        prepareIocAdjudication({ iocs: [ipCandidate(value, { context })] })
      ).reviewable;

      expect(window).toContain(`Updated to ${value}`);
      expect(window).toContain(`C2 server was ${value}`);
    });

    it('keeps only the first mention when a half would be too small to hold prose', () => {
      const context = `The flaw is fixed in ${value} for all users. ${'p'.repeat(150)}\n…\nThe attackers updated to ${value} today.`;
      const [{ context: window }] = boundIocAdjudicationForOverflow(
        prepareIocAdjudication({ iocs: [ipCandidate(value, { context })] }),
        OVERFLOW_MAX_SEMANTIC_CANDIDATES,
        40
      ).reviewable;

      expect(window).toHaveLength(40);
      expect(window).toContain(value);
      expect(window).not.toContain('attackers');
    });
  });
});
