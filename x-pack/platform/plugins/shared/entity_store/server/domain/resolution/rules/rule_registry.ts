/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  RESOLUTION_RULE_KINDS,
  RESOLUTION_RULE_IDS,
  type ResolutionRuleKind,
  type ResolutionRuleId,
} from '../../../../common/domain/resolution_rules/constants';

/*
 * RLIKE patterns below are Lucene automaton syntax, not PCRE / java.util.regex:
 * matching is already whole-string, and `^` / `$` are literal characters, not
 * anchors. A prefix therefore needs an explicit `.*`.
 * https://www.elastic.co/docs/reference/query-languages/query-dsl/regexp-syntax
 */

/**
 * Well-known Windows SIDs that identify the host or a built-in group, not a person.
 * LocalSystem / LocalService / NetworkService plus built-in aliases S-1-5-32-544..554.
 */
export const WINDOWS_NON_PERSON_SID_EXCLUSION =
  '(S-1-5-18|S-1-5-19|S-1-5-20|S-1-5-32-54[4-9]|S-1-5-32-55[0-4])';

/** Entra ObjectId / AccountObjectId GUID shape. */
export const ENTRA_GUID_INCLUSION = '[0-9a-fA-F]{8}-([0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12}';

/** Okta user id shape (`00u` prefix, e.g. `00u1abcd2efgh3ijk4l5`). */
export const OKTA_USER_ID_INCLUSION = '00u.*';

/**
 * Account-domain / machine SID (`S-1-5-21-…`). Well-known authorities
 * (SYSTEM, DWM, NT SERVICE, Anonymous, …) are the same string on every host
 * and are not one account. Residual: non-sysprepped clones share a machine
 * SID, so local Administrator (`S-1-5-21-<machine>-500`) can still merge.
 */
export const ACCOUNT_DOMAIN_SID_INCLUSION = 'S-1-5-21-.*';

/**
 * Cheap UPN shape: at least one character, `@`, at least one character.
 * Lucene automaton syntax (no `^`/`$`); a trailing dot is not required
 * (`jane@CORP` is a real on-prem UPN).
 */
export const UPN_INCLUSION = '[^@]+@[^@]+';

export type EsqlFieldMatchSpec = {
  /** Empty means every namespace (email rule). */
  namespaces: readonly string[];
  lowercase: boolean;
  inclusionPattern?: string;
  exclusionPattern?: string;
  /**
   * When true (the default), decline a group that has more unresolved entities
   * than distinct unresolved namespaces. Unresolved `local` entities (one per
   * user name per host) are not counted. Set false only when the match value
   * identifies one account, so same-namespace duplicates are identifier drift.
   */
  declineSameNamespaceDuplicates?: boolean;
} & (
  | { field: string; fieldByNamespace?: never }
  | { field?: never; fieldByNamespace: Readonly<Record<string, string>> }
);

/**
 * Customer-authored matcher. Both expressions must come from
 * `normalizeSingleEsqlExpression`, so each is exactly one ES|QL expression.
 */
export interface EsqlExpressionMatchSpec {
  /** At least one namespace; custom rules never scan every namespace. */
  namespaces: readonly string[];
  /** Per-entity boolean expression, ANDed with the engine's own filters. */
  filterExpression?: string;
  matchValueExpression: string;
  declineSameNamespaceDuplicates: boolean;
}

export type MatcherSpec = EsqlFieldMatchSpec | EsqlExpressionMatchSpec;

export const isExpressionMatchSpec = (spec: MatcherSpec): spec is EsqlExpressionMatchSpec =>
  'matchValueExpression' in spec;

export interface ResolutionRuleConfig {
  id: ResolutionRuleId;
  kind: ResolutionRuleKind;
  description: string;
  defaultEnabled: boolean;
  /**
   * Parameterized ES|QL matcher. Absent for rules that use a different query
   * shape (`related_user_alias_resolution` stays on Query DSL).
   */
  matcher?: EsqlFieldMatchSpec;
}

export const RESOLUTION_RULE_CONFIGS: ResolutionRuleConfig[] = [
  {
    id: RESOLUTION_RULE_IDS.EMAIL_EXACT_MATCH,
    kind: RESOLUTION_RULE_KINDS.SAME_FIELD,
    description:
      'Links user entities that share the same email address, compared case-insensitively, across identity providers. Several `local` users with that email (one per user name per host) are linked too. Unlinked users in the same identity provider that share an address are left unlinked. Disable if shared mailboxes or role accounts produce false links.',
    defaultEnabled: true,
    matcher: {
      field: 'user.email',
      namespaces: [],
      lowercase: true,
    },
  },
  {
    id: RESOLUTION_RULE_IDS.WINDOWS_SID_BRIDGE,
    kind: RESOLUTION_RULE_KINDS.SAME_FIELD,
    description:
      'Links user entities that share the same SID (`user.id`), including several `local` Windows or CrowdStrike endpoint users on different hosts. Windows domain accounts seen on several hosts are linked even before the Active Directory user is ingested; Active Directory entity analytics is needed only to link or retarget to that AD user once it arrives. A SID names one account, so duplicates in any namespace are the same account (identifier drift), not a collision. Excludes well-known SIDs such as LocalSystem and Linux numeric UIDs. Needs Windows or CrowdStrike endpoint events (which create `local` user entities). Disable if well-known SID exclusions are not enough for your environment.',
    defaultEnabled: true,
    matcher: {
      field: 'user.id',
      namespaces: ['local', 'system', 'windows', 'active_directory'],
      lowercase: false,
      inclusionPattern: ACCOUNT_DOMAIN_SID_INCLUSION,
      exclusionPattern: WINDOWS_NON_PERSON_SID_EXCLUSION,
      declineSameNamespaceDuplicates: false,
    },
  },
  {
    id: RESOLUTION_RULE_IDS.ENTRA_GUID_BRIDGE,
    kind: RESOLUTION_RULE_KINDS.SAME_FIELD,
    description:
      'Links Microsoft Defender (`m365_defender`) identities to Entra ID by GUID-shaped `user.id`. Needs Defender identity events and Entra entity analytics. Disable if Defender SID IAM events leak through the GUID gate.',
    defaultEnabled: true,
    matcher: {
      field: 'user.id',
      namespaces: ['m365_defender', 'entra_id'],
      lowercase: false,
      inclusionPattern: ENTRA_GUID_INCLUSION,
    },
  },
  {
    id: RESOLUTION_RULE_IDS.OKTA_USER_ID_BRIDGE,
    kind: RESOLUTION_RULE_KINDS.SAME_FIELD,
    description:
      'Links Okta user entities that share the same Okta user id (`user.id`, starting with `00u`). Okta System Log and inventory records are identified by this id, so this links user entities created under older email-based ids to the current one. An Okta user id names one account, so duplicates in the okta namespace are the same account (identifier drift), not a collision. Needs Okta System Log (okta 3.18.0 or later) or Okta entity analytics.',
    defaultEnabled: true,
    matcher: {
      field: 'user.id',
      namespaces: ['okta'],
      lowercase: false,
      inclusionPattern: OKTA_USER_ID_INCLUSION,
      declineSameNamespaceDuplicates: false,
    },
  },
  {
    id: RESOLUTION_RULE_IDS.CROWDSTRIKE_SID_BRIDGE,
    kind: RESOLUTION_RULE_KINDS.SAME_FIELD,
    description:
      'Links leftover CrowdStrike-namespace user entities to Active Directory by SID (`user.id`). A SID names one account, so duplicates in any namespace are the same account (identifier drift), not a collision. Excludes well-known SIDs such as LocalSystem and Linux numeric UIDs. CrowdStrike FDR events now create `local` entities, which the Windows SID bridge covers. Disabled by default because the crowdstrike namespace no longer receives entities; enable if leftover CrowdStrike-namespace users should still link.',
    defaultEnabled: false,
    matcher: {
      field: 'user.id',
      namespaces: ['crowdstrike', 'active_directory'],
      lowercase: false,
      inclusionPattern: ACCOUNT_DOMAIN_SID_INCLUSION,
      exclusionPattern: WINDOWS_NON_PERSON_SID_EXCLUSION,
      declineSameNamespaceDuplicates: false,
    },
  },
  {
    id: RESOLUTION_RULE_IDS.UPN_CROSS_FIELD_BRIDGE,
    kind: RESOLUTION_RULE_KINDS.CROSS_FIELD,
    description:
      'Links Microsoft 365 audit actors (`user.id` UPN) to Entra users (`user.name` UPN), compared case-insensitively. Needs o365 audit events that create user entities (`event.kind: asset`) and Entra entity analytics. Disabled by default because those events currently do not create entities; enable if your environment emits them as asset events.',
    defaultEnabled: false,
    matcher: {
      fieldByNamespace: {
        microsoft_365: 'user.id',
        entra_id: 'user.name',
      },
      namespaces: ['microsoft_365', 'entra_id'],
      lowercase: true,
      inclusionPattern: UPN_INCLUSION,
    },
  },
  {
    id: RESOLUTION_RULE_IDS.RELATED_USER_ALIAS_RESOLUTION,
    kind: RESOLUTION_RULE_KINDS.RELATED_USER_ALIAS_RESOLUTION,
    description: 'Related user alias resolution across identity providers',
    defaultEnabled: false,
  },
];

export const getResolutionRuleConfig = (id: ResolutionRuleId): ResolutionRuleConfig | undefined =>
  RESOLUTION_RULE_CONFIGS.find((config) => config.id === id);
