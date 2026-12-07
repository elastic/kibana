/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * GraphQL documents sent to the Cato API, checked against the published schema
 * (https://api.catonetworks.com/api/schema). The argument casing of the account id differs per
 * root field (accountId, accountID, accountIDs), and the gateway rejects field aliases, so each
 * policy and container branch has its own document.
 */

export type ContainerKind = 'FQDN' | 'IP_RANGE';
export type PolicyName = 'internetFirewall' | 'wanFirewall' | 'clientConnectivity';

const branch = (kind: ContainerKind) => (kind === 'FQDN' ? 'fqdn' : 'ipAddressRange');
const valueType = (kind: ContainerKind) => (kind === 'FQDN' ? 'Fqdn' : 'IpAddressRangeInput');
const inputPrefix = (kind: ContainerKind) => (kind === 'FQDN' ? 'Fqdn' : 'IpAddressRange');

export const SITE_LOOKUP = `query catoSites($accountId: ID!, $search: String, $from: Int, $limit: Int) {
  entityLookup(accountID: $accountId, type: site, search: $search, from: $from, limit: $limit) {
    total
    items { description entity { id name type } }
  }
}`;

export const CONTAINER_LIST = `query catoContainers($accountId: ID!, $input: ContainerSearchInput!) {
  container(accountId: $accountId) {
    list(input: $input) { containers { __typename id name description size } }
  }
}`;

export const containerValuesMutation = (kind: ContainerKind, op: 'addValues' | 'removeValues') =>
  `mutation catoContainerValues($accountId: ID!, $input: ${inputPrefix(kind)}Container${
    op === 'addValues' ? 'Add' : 'Remove'
  }ValuesInput!) {
  container(accountId: $accountId) {
    ${branch(kind)} { ${op}(input: $input) { container { id name size } } }
  }
}`;

export const containerCreateMutation = (kind: ContainerKind) =>
  `mutation catoCreateContainer($accountId: ID!, $input: Create${inputPrefix(
    kind
  )}ContainerFromListInput!) {
  container(accountId: $accountId) {
    ${branch(kind)} { createFromList(input: $input) { container { id name description size } } }
  }
}`;

export const containerDownloadQuery = (kind: ContainerKind) =>
  `query catoContainerFile($accountId: ID!, $input: Download${inputPrefix(
    kind
  )}ContainerFileInput!) {
  container(accountId: $accountId) {
    ${branch(kind)} { downloadFile(input: $input) { id name encodedFile } }
  }
}`;

export const containerSearchValueQuery = (kind: ContainerKind) =>
  kind === 'FQDN'
    ? `query catoSearchFqdn($accountId: ID!, $value: ${valueType(kind)}!) {
  container(accountId: $accountId) {
    fqdn { searchFqdn(input: { fqdn: $value }) { containers { id name } } }
  }
}`
    : `query catoSearchIpRange($accountId: ID!, $value: ${valueType(kind)}!) {
  container(accountId: $accountId) {
    ipAddressRange { searchIpAddressRange(input: { ipAddressRange: $value }) { containers { id name } } }
  }
}`;

export const USER_LIST = `query catoUsers($accountId: ID!, $input: UserListInput!) {
  user(accountId: $accountId) {
    userList(input: $input) {
      items { id displayName email userPrincipalName userStatus }
      pageInfo { total }
    }
  }
}`;

export const REVOKE_USER_SESSION = `mutation catoRevokeSession($accountId: ID!, $userIds: [Long!]!) {
  user(accountId: $accountId) {
    revokeUserSession(input: { userId: $userIds }) { status }
  }
}`;

const REF = '{ id name }';
const FIREWALL_SOURCE = `source {
  ip
  ipRange { from to }
  subnet
  host ${REF}
  site ${REF}
  globalIpRange ${REF}
  networkInterface ${REF}
  siteNetworkSubnet ${REF}
  floatingSubnet ${REF}
  user ${REF}
  usersGroup ${REF}
  group ${REF}
  systemGroup ${REF}
}`;
const CONNECTIVITY_SOURCE = `source { user ${REF} usersGroup ${REF} }`;

const sourceSelection = (policy: PolicyName) =>
  policy === 'clientConnectivity' ? CONNECTIVITY_SOURCE : FIREWALL_SOURCE;

/** Reads the rules of one policy, with the revision state, for listFirewallRules and the rule edits. */
export const policyReadQuery = (policy: PolicyName) =>
  `query catoPolicy($accountId: ID!, $revisionType: PolicyRevisionType!) {
  policy(accountId: $accountId) {
    ${policy} {
      policy(input: { revision: { type: $revisionType } }) {
        enabled
        rules { rule { id name index enabled action ${sourceSelection(policy)} } }
      }
      revisions { revision { id name state changes } }
    }
  }
}`;

const UPDATE_INPUT: Record<PolicyName, string> = {
  internetFirewall: 'InternetFirewallUpdateRuleInput',
  wanFirewall: 'WanFirewallUpdateRuleInput',
  clientConnectivity: 'ClientConnectivityUpdateRuleInput',
};

export const policyUpdateRuleMutation = (policy: PolicyName) =>
  `mutation catoUpdateRule($accountId: ID!, $input: ${UPDATE_INPUT[policy]}!) {
  policy(accountId: $accountId) {
    ${policy} {
      updateRule(input: $input) {
        status
        errors { errorCode errorMessage }
        revision { id }
        rule { rule { id } }
      }
    }
  }
}`;

export const policyPublishMutation = (policy: PolicyName) =>
  `mutation catoPublishPolicy($accountId: ID!, $input: PolicyPublishRevisionInput) {
  policy(accountId: $accountId) {
    ${policy} {
      publishPolicyRevision(input: $input) {
        status
        errors { errorCode errorMessage }
        policy { revision { id name } }
      }
    }
  }
}`;

const STORY_FIELDS = `id
createdAt
updatedAt
summary
analystName
incident {
  id
  producerType
  indication
  criticality
  status
  sourceIp
  firstSignal
  lastSignal
  site { id name }
  user { id name }
  entities { type role kind ref { id name } data { fieldName values } }
}`;

export const STORY_LIST = `query catoStories($accountId: ID!, $input: StoryInput!) {
  xdr(accountID: $accountId) {
    stories(input: $input) {
      paging { from limit total }
      items { ${STORY_FIELDS} }
    }
  }
}`;

export const STORY_GET = `query catoStory($accountId: ID!, $storyId: ID!) {
  xdr(accountID: $accountId) {
    story(storyId: $storyId) {
      ${STORY_FIELDS}
      timeline { type descriptions createdAt }
      investigationDetails {
        investigationStatus
        lastUserComment { id text author createdAt }
        lastManagedComment { id text author createdAt }
      }
    }
  }
}`;

export const ADD_STORY_COMMENT = `mutation catoAddStoryComment($accountId: ID!, $input: AddStoryCommentInput!) {
  xdr(accountId: $accountId) {
    addStoryComment(input: $input) { comment { id text author createdAt } }
  }
}`;

export const EVENTS_FEED = `query catoEventsFeed($accountIds: [ID!], $marker: String, $filters: [EventFeedFieldFilterInput!]) {
  eventsFeed(accountIDs: $accountIds, marker: $marker, filters: $filters) {
    marker
    fetchedCount
    accounts { id errorString records { time fieldsMap } }
  }
}`;
