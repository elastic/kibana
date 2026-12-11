/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * EUID translation layer: helpers that depend on entity definitions and streamlang.
 * Import from here when you need euid DSL/ESQL/Painless. For entity types use common (index).
 * Do not import this file from plugin public (browser) code synchronously — it pulls in @kbn/streamlang.
 * For browser bundles, load the same {@link euid} object via dynamic import (`euid_browser` / `loadEuidApi()`).
 *
 * Every helper outside `experimental` takes an entity definition as its first argument, so it works
 * for any definition, including those other plugins register in the entity definition registry. Use
 * {@link getBuiltInEntityDefinition} to resolve one of the Entity Store's built-in definitions
 * (`user`, `host`, `service`, `generic`) by type name.
 *
 * @example
 * import { euid, getBuiltInEntityDefinition } from '@kbn/entity-store/common/euid_helpers';
 * // One of the four built-ins, by name:
 * euid.getEuidFromObject(getBuiltInEntityDefinition('host'), doc);
 * // Any definition, for example one read from the registry on the server:
 * const definition = await entityStore.getEntityDefinitionsClientForSpace(space).get('k8s.pod');
 * if (!definition) {
 *   return; // not registered in this Kibana
 * }
 * euid.getEuidFromObject(definition, doc);
 * euid.esql.getEuidEvaluation(definition, 'entity.id');
 */

import * as euidModule from './domain/euid';
import { esqlIdentityValue } from './esql/strings';
import { getBuiltInEntityDefinition } from './domain/definitions/registry';
import type { EntityDefinitionWithoutId, EntityType } from './domain/definitions/entity_schema';

export { getBuiltInEntityDefinition };

export const euid = {
  /**
   * Resolves the entity unique id (EUID) for one document in JavaScript, with no Elasticsearch
   * round trip (the Painless, ES|QL and DSL forms below produce query fragments instead).
   * Input: an entity definition and a document body like ES `_source` (nested or flattened).
   * Output: EUID string such as `user:…` / `host:…`, or `undefined` when no id can be derived.
   * Applies the creation gate, so it answers whether a document may create an entity.
   */
  getEuidFromObject: euidModule.getEuidFromObject,
  /**
   * Like {@link euid.getEuidFromObject} without the creation gate, so IdP and shared-account
   * documents still resolve to entities that already exist. For risk scoring and enrichment;
   * the caller checks store membership.
   */
  getEuidFromObjectForSearch: euidModule.getEuidFromObjectForSearch,
  /**
   * Flat map of ECS field → scalar value for the winning identity branch (same pipeline as {@link euid.getEuidFromObject}).
   * Use to seed flyouts, filters, and resolution when you need field-level context, not only the composed EUID string.
   */
  getEntityIdentifiersFromDocument: euidModule.getEntityIdentifiersFromDocument,
  /**
   * Builds EUID from Timeline “non-ECS” row arrays (field + value[]) without importing timelines types.
   */
  getEuidFromTimelineNonEcsData: euidModule.getEuidFromTimelineNonEcsData,
  /**
   * Returns which source fields are read for EUID for an entity definition: `identitySourceFields` (and `requiresOneOf`)
   * compose the id, `evaluationSourceFields` are the other fields its evaluation reads (conditions, gates, namespace).
   * Exposed so UIs and CRUD can request minimal `_source` or validate partial documents.
   */
  getEuidSourceFields: euidModule.getEuidSourceFields,

  /**
   * Returns the namespace source fields for an entity definition, split by match kind.
   * `exactMatchFields` are matched with a term query (e.g. `event.module`).
   * `prefixMatchFields` are matched with a prefix query because the entity store splits on a
   * delimiter (e.g. `data_stream.dataset` → prefix `gcp` matches `gcp.audit`, `gcp.firewall`).
   * Use this when translating EUID DSL to Kibana filter operators: replace prefix clauses on
   * `prefixMatchFields` with exact phrase filters built from the raw observed field values.
   */
  getEuidNamespaceSourceFields: euidModule.getEuidNamespaceSourceFields,

  /**
   * Reduces an observed namespace source value to the prefix the entity definition derives from it
   * (e.g. `data_stream.dataset: "okta.system"` → `okta`), or `undefined` when the field is not a
   * prefix-matched source. Splits on the source's own `splitBy`, so comparing the result to an arm
   * is not the same as a `startsWith` test — use this instead of reimplementing the split.
   */
  getNamespaceSourcePrefix: euidModule.getEuidNamespaceSourcePrefix,

  /**
   * Painless-backed EUID helpers for runtime fields and scripts (same semantics as `getEuidFromObject`).
   */
  painless: {
    /**
     * Builds the Painless expression text that computes the same EUID as `getEuidFromObject` at search time.
     * Input: an entity definition. Output: a Painless snippet string to embed in scripts or runtime fields.
     * Applies the creation gate, so it answers whether a document may create an entity.
     */
    getEuidEvaluation: euidModule.getEuidPainlessEvaluation,

    /**
     * Like {@link euid.painless.getEuidEvaluation} without the creation gate, so IdP and
     * shared-account documents still resolve to entities that already exist. For risk scoring
     * and enrichment; the caller checks store membership.
     */
    getEuidEvaluationForSearch: euidModule.getEuidPainlessEvaluationForSearch,

    /**
     * Helper functions the evaluations above call. A hand-built script that embeds
     * `getEuidEvaluation` or `getEuidEvaluationForSearch` must emit this once at its root.
     */
    preamble: euidModule.EUID_PAINLESS_PREAMBLE,

    /**
     * Elasticsearch `runtime_mappings` entry that exposes the EUID as a `keyword` runtime field (`entity_id`).
     * Input: an entity definition. Output: mapping object suitable for the Search API `runtime_mappings` map.
     */
    getEuidRuntimeMapping: euidModule.getEuidPainlessRuntimeMapping,
  },

  /**
   * ESQL strings for extraction pipelines and `WHERE` clauses (aligned with entity definitions).
   */
  esql: {
    /**
     * Broad predicate: documents allowed into the entity pipeline and that could carry an EUID for the definition's type.
     * Input: an entity definition only. Output: ESQL boolean fragment for `WHERE` (no leading `WHERE`).
     */
    getEuidDocumentsContainsIdFilter: euidModule.getEuidEsqlDocumentsContainsIdFilter,

    /**
     * Full ESQL expression used in extraction to compute the typed EUID (e.g. inside `EVAL` / `STATS`).
     * Input: an entity definition. Output: ESQL expression string (often a `CONCAT`/`CASE` around identity fields).
     */
    getEuidEvaluation: euidModule.getEuidEsqlEvaluation,

    /**
     * ESQL predicate that locates documents matching one sample document's identity (mirrors per-doc DSL).
     * Input: an entity definition and sample document; output: parenthesized boolean expression or `undefined` if not buildable.
     */
    getEuidFilterBasedOnDocument: euidModule.getEuidEsqlFilterBasedOnDocument,

    /**
     * Returns the ESQL `EVAL` expressions for field evaluations (e.g. entity.namespace derivation).
     * Input: an entity definition. Output: ESQL expression string for `EVAL`, or `undefined` if none defined.
     */
    getFieldEvaluations: euidModule.getFieldEvaluationsEsql,

    /**
     * ESQL expression reducing one (possibly multi-valued) field to its identity value: the lowest
     * non-empty value, or NULL when it has none. Use it to normalize a field before grouping by it,
     * so a multi-valued identity field yields one group, as it does in the EUID.
     * Input: a field name; output: ESQL expression string.
     */
    getIdentityValue: esqlIdentityValue,
  },

  /**
   * Elasticsearch Query DSL for filters and searches (aligned with entity definitions).
   */
  dsl: {
    /**
     * Query DSL that should match documents sharing the same identity fields as the given sample document.
     * Input: an entity definition and one document; output: bool/term-style filter, or `undefined` if identity or pipeline gate fails.
     * Pass `{ excludeHigherRankedFields: false }` when looking up a stored entity by partial identity
     * (e.g. only `host.name`) — the default partition semantics would require higher-ranked fields
     * (e.g. `host.id`) to be absent and never match stored entities.
     */
    getEuidFilterBasedOnDocument: euidModule.getEuidDslFilterBasedOnDocument,

    /**
     * Query DSL that matches raw source documents belonging to an already-resolved entity-store record.
     * Trusts the record's resolved evaluated fields (e.g. `entity.namespace`) and reverse-maps them to
     * raw source-field conditions, so IdP users resolve correctly even though the record does not retain
     * `event.module` / `data_stream.dataset`. Input: an entity definition and one entity-store record; output:
     * bool/term-style filter, or `undefined` if the record lacks enough identity.
     */
    getEuidFilterBasedOnEntityRecord: euidModule.getEuidDslFilterBasedOnEntityRecord,

    /**
     * Broad DSL filter: documents that may participate in the entity pipeline and could have an EUID for the definition's type.
     * Input: an entity definition only. Output: query DSL equivalent to documentsFilter (and postAgg when defined).
     */
    getEuidDocumentsContainsIdFilter: euidModule.getEuidDslDocumentsContainsIdFilter,
  },
  kql: {
    /**
     * KQL that should match documents sharing the same identity fields as the given sample document.
     * Input: an entity definition and one document; output: KQL, or `undefined` if identity or pipeline gate fails.
     */
    getEuidFilterBasedOnDocument: euidModule.getEuidKqlFilterBasedOnDocument,
  },

  /**
   * Narrow-purpose helpers that trade generality for speed by hardcoding an
   * assumption the general API derives at query time. **Each is correct only for
   * callers whose data satisfies its documented precondition** — violate it and you
   * get plausible-looking EUIDs that no entity-store record matches, so every write
   * 404s silently.
   *
   * Reach for the equivalent under `esql` / `dsl` / `kql` unless you have measured
   * evidence that the general path is too slow AND can state why the precondition
   * holds for every document your query reads.
   */
  experimental: {
    /**
     * Minimal ESQL fragments (`{ evalAssignment, presenceGate }`) for the host-scoped
     * (non-IDP) user EUID `user:<user.name>@<host.id>@local`, skipping the
     * `entity.namespace` derivation.
     */
    getHostScopedUserEuidEsql: euidModule.getHostScopedUserEuidEsql,
  },
};

/** Full EUID API (memory + painless + esql + dsl) — same object for Node and browser lazy chunk. */
export type EntityStoreEuid = typeof euid;

/**
 * EUID API surface passed through the entity_store plugin React context and `loadEuidApi()`.
 * Aligns with the {@link euid} object and {@link getBuiltInEntityDefinition} from this module.
 */
export interface EntityStoreEuidApi {
  euid: EntityStoreEuid;
  getBuiltInEntityDefinition: (type: EntityType) => EntityDefinitionWithoutId;
}
