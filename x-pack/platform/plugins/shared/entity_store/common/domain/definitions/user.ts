/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Condition } from '@kbn/streamlang';
import {
  ENTITY_SOURCE_FIELD_EVALUATION,
  fieldNotOneOfCondition,
  getCommonFieldDescriptions,
  getEntityFieldsDescriptions,
  isNotEmptyCondition,
} from './common_fields';
import type {
  EntityDefinitionManagedBy,
  EuidAttribute,
  ManagedEntityDefinitionWithoutId,
} from './entity_schema';
import { PLUGIN_ID } from '../../plugin_id';
import {
  ENTITY_CONFIDENCE,
  LOCAL_NAMESPACE_EXCLUDED_USER_NAMES,
  USER_ENTITY_NAMESPACE,
  VENDOR_ACCOUNT_NAMESPACES,
} from './user_entity_constants';
import { collectValues as collect, newestValue, oldestValue } from './field_retention_operations';
import { vendorUserAdmitted } from './vendor_user_admission';
import { RECORD_CONDITION_MET } from './entity_schema';

export interface UserEntityDefinitionOptions {
  excludedUserNames?: string[];
}

/** The record condition that says one event admitted a vendor's user. */
const VENDOR_USER_ADMITTED = 'vendor_user_admitted';

/** Shared post-LOOKUP keep: entity already in store. */
const entityIdExistsAfterLookup = { field: 'entity.id', exists: true } as const;

/** Only asset events create IdP identities. */
const idpGate: Condition = { field: 'event.kind', includes: 'asset' };

/**
 * The account an AI coding tool's vendor reports. Its row is made from the vendor's documents, which
 * carry the account email, and not by an identity provider's snapshot.
 */
const vendorAccountGate: Condition = {
  or: VENDOR_ACCOUNT_NAMESPACES.map((namespace) => ({
    field: 'entity.namespace',
    eq: namespace,
  })),
};

/**
 * Cloud providers whose audit logs and asset discovery share the same `user.entity.id`
 * (AWS: the IAM ARN), so it can rank above the default identity fields.
 */
const CLOUD_PROVIDERS_RANKING_USER_ENTITY_ID = ['aws'] as const;

const cloudProviderEntityIdGate: Condition = {
  or: CLOUD_PROVIDERS_RANKING_USER_ENTITY_ID.map((provider) => ({
    field: 'cloud.provider',
    eq: provider,
  })),
};

/** Non-local ranking: email, id, name@domain, name — each scoped by namespace. */
const defaultEuidRanking: EuidAttribute[][] = [
  [{ field: 'user.email' }, { sep: '@' }, { field: 'entity.namespace' }],
  [{ field: 'user.id' }, { sep: '@' }, { field: 'entity.namespace' }],
  [
    { field: 'user.name' },
    { sep: '@' },
    { field: 'user.domain' },
    { sep: '@' },
    { field: 'entity.namespace' },
  ],
  [{ field: 'user.name' }, { sep: '@' }, { field: 'entity.namespace' }],
];

function buildLocalNamespaceGate(excludedUserNames: string[]): Condition {
  return {
    and: [
      isNotEmptyCondition('user.name'),
      isNotEmptyCondition('host.id'),
      fieldNotOneOfCondition('user.name', excludedUserNames),
    ],
  };
}

export function buildUserEntityDefinition(
  options: UserEntityDefinitionOptions = {}
): ManagedEntityDefinitionWithoutId & { managedBy: EntityDefinitionManagedBy } {
  const excluded = [...LOCAL_NAMESPACE_EXCLUDED_USER_NAMES, ...(options.excludedUserNames ?? [])];
  const localNamespaceGate = buildLocalNamespaceGate(excluded);
  return {
    type: 'user',
    managedBy: { kind: 'plugin', id: PLUGIN_ID },
    name: 'User',
    description:
      'A person or system account that acts in the data. Identified by user.email, user.id or user.name within a namespace; local accounts are scoped to the host they act on.',
    identityField: {
      /**
       * UEBA user documents filter (pre-aggregation: which documents enter the pipeline).
       * event.outcome not failure AND contains id candiate fields.
       */
      documentsFilter: {
        and: [
          // Can't have a failure outcome
          {
            or: [
              { field: 'event.outcome', exists: false },
              { field: 'event.outcome', neq: 'failure' },
            ],
          },

          // user.email, user.id or user.name is present
          {
            or: [
              isNotEmptyCondition('user.email'),
              isNotEmptyCondition('user.id'),
              isNotEmptyCondition('user.name'),
            ],
          },
        ],
      },

      fieldEvaluations: [
        {
          // Generates the namespace used to classify the entity
          destination: 'entity.namespace',

          // First non empty value is used as source for `sourceMatchesAny`
          sources: [
            { field: 'event.module' },
            { firstChunkOfField: 'data_stream.dataset', splitBy: '.' },
          ],
          fallbackValue: 'unknown',
          whenClauses: [
            // early match local namespace so we don't override IDP ones
            {
              // contains valid local user.name and host.id
              condition: localNamespaceGate,
              then: USER_ENTITY_NAMESPACE.Local,
            },
            {
              condition: {
                and: [
                  { field: 'event.kind', includes: 'asset' },
                  { field: 'event.module', includes: 'asset_discovery' },
                ],
              },
              then: {
                field: 'cloud.provider',
                mapping: { aws: 'aws', gcp: 'gcp', azure: 'entra_id' },
              },
            },
            { sourceMatchesAny: ['okta', 'entityanalytics_okta'], then: 'okta' },
            { sourceMatchesAny: ['azure', 'entityanalytics_entra_id'], then: 'entra_id' },
            { sourceMatchesAny: ['o365', 'o365_metrics'], then: 'microsoft_365' },
            { sourceMatchesAny: ['entityanalytics_ad'], then: 'active_directory' },
          ],
        },
      ],
      euidRanking: {
        branches: [
          {
            when: { field: 'entity.namespace', eq: USER_ENTITY_NAMESPACE.Local },
            ranking: [
              [
                { field: 'user.name' },
                { sep: '@' },
                { field: 'host.id' },
                { sep: '@' },
                { field: 'entity.namespace' },
              ],
            ],
          },
          {
            // A matched branch never falls through, so keep the default ranking after user.entity.id.
            when: cloudProviderEntityIdGate,
            ranking: [
              [{ field: 'user.entity.id' }, { sep: '@' }, { field: 'entity.namespace' }],
              ...defaultEuidRanking,
            ],
          },
          {
            ranking: defaultEuidRanking,
          },
        ],
      },
    },
    extraction: {
      fieldEvaluations: [ENTITY_SOURCE_FIELD_EVALUATION],
      entityTypeFallback: 'Identity',
      /** Post-aggregation filter (after LOOKUP JOIN)*/
      postAggFilter: {
        or: [
          // If the entity already exists in the store, it doesn't matter any of the gates
          entityIdExistsAfterLookup,

          // If it's local namespace, no need to check idps
          { field: 'entity.namespace', eq: USER_ENTITY_NAMESPACE.Local },

          // It's IDP
          idpGate,

          // It's an AI tool's vendor reporting an account it saw acting. One event must meet the vendor's
          // rule, so fields from different events can't. See vendor_user_admission.ts.
          { field: VENDOR_USER_ADMITTED, eq: RECORD_CONDITION_MET },
        ],
      },

      /** Judged on each event before the events of an ID are grouped. Not stored on the entity. */
      recordConditions: [{ name: VENDOR_USER_ADMITTED, condition: vendorUserAdmitted }],

      /**
       * A vendor's document names the account by its email and has no user.name, so the row is named
       * for the email, as the account is known by it.
       */
      whenConditionTrueSetFieldsPreAgg: [
        {
          condition: { and: [vendorAccountGate, { not: isNotEmptyCondition('user.name') }] },
          fields: { 'user.name': { source: 'user.email' } },
        },
      ],

      /** High-signal user logs: authoritative identity snapshots from an IdP. */
      priorityExtractionGate: idpGate,

      /** Non-priority extraction is best-effort over high volume, so it samples. */
      nonPrioritySampling: true,

      /**
       * Restricts single-document creation to local users; other namespaces would mint a
       * high-confidence entity without authoritative IdP evidence.
       */
      creatableFromSingleDocument: {
        requires: { field: 'entity.namespace', eq: USER_ENTITY_NAMESPACE.Local },
        rejectionReason: 'user_not_local_namespace',
      },

      /**
       * Post-STATS: entity.name for local vs non-local; entity.confidence from namespace (local and a vendor's
       * account → medium, an identity provider → high). Logs ESQL maps to `recent.*` after STATS.
       */
      whenConditionTrueSetFieldsAfterStats: [
        {
          condition: {
            and: [
              { field: 'entity.namespace', eq: USER_ENTITY_NAMESPACE.Local },
              isNotEmptyCondition('host.name'),
            ],
          },
          fields: {
            'entity.name': { composition: { fields: ['user.name', 'host.name'], sep: '@' } },
          },
        },
        {
          condition: {
            and: [
              { field: 'entity.namespace', eq: USER_ENTITY_NAMESPACE.Local },
              { not: isNotEmptyCondition('host.name') },
            ],
          },
          fields: {
            'entity.name': { source: 'user.name' },
          },
        },
        {
          condition: { field: 'entity.namespace', neq: USER_ENTITY_NAMESPACE.Local },
          fields: {
            'entity.name': { source: 'user.name' },
            'entity.confidence': ENTITY_CONFIDENCE.High,
          },
        },
        {
          // A vendor's row says the account was seen acting, which is less than an identity provider's snapshot.
          condition: vendorAccountGate,
          fields: {
            'entity.confidence': ENTITY_CONFIDENCE.Medium,
          },
        },
        {
          condition: { field: 'entity.namespace', eq: USER_ENTITY_NAMESPACE.Local },
          fields: {
            'entity.confidence': ENTITY_CONFIDENCE.Medium,
          },
        },
      ],
      fields: [
        newestValue({ source: 'entity.name' }),
        collect({ source: 'event.kind' }),
        collect({ source: 'event.category' }),
        collect({ source: 'event.type' }),
        collect({ source: 'event.outcome' }),

        newestValue({ source: 'cloud.provider' }),

        newestValue({ source: 'entity.namespace' }),
        oldestValue({ source: 'entity.confidence' }),

        collect({ source: 'user.domain' }),
        collect({ source: 'user.email' }),
        newestValue({ source: 'user.name' }),
        collect({
          source: 'user.full_name',
          mapping: {
            type: 'keyword',
            fields: {
              text: {
                type: 'match_only_text',
              },
            },
          },
        }),
        collect({ source: 'user.hash' }),
        collect({ source: 'user.id' }),
        collect({ source: 'user.entity.id' }),
        collect({ source: 'user.roles' }),
        collect({ source: 'user.group.domain' }),
        collect({ source: 'user.group.id' }),
        collect({ source: 'user.group.name' }),
        ...getCommonFieldDescriptions('user'),
        ...getEntityFieldsDescriptions('user'),

        /* Used to populate the identity field */
        collect({ source: 'host.entity.id' }),
        collect({ source: 'host.id' }),
        newestValue({ source: 'host.name' }),
      ],
    },
  } satisfies ManagedEntityDefinitionWithoutId;
}

export const userEntityDefinition: ManagedEntityDefinitionWithoutId & {
  managedBy: EntityDefinitionManagedBy;
} = buildUserEntityDefinition();
