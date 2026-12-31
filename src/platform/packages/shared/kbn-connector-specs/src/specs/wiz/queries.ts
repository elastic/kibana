/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/** GraphQL documents of the Wiz connector. Values always travel as variables. */

const ISSUE_FIELDS = `
  id
  type
  status
  severity
  createdAt
  updatedAt
  statusChangedAt
  dueAt
  resolvedAt
  resolutionReason
  resolutionNote
  url
  projects { id name }
  entitySnapshot {
    id
    type
    nativeType
    name
    cloudPlatform
    region
    providerId
    externalId
    subscriptionExternalId
    subscriptionName
  }
  serviceTickets { externalId name url }
`;

/** The rules behind an issue, by name only: the guidance texts would make a page of issues very large. */
const RULE_NAMES = `
  sourceRules {
    __typename
    ... on Control { id name }
    ... on CloudConfigurationRule { id name }
    ... on CloudEventRule { id name }
  }
`;

const RULE_DETAILS = `
  sourceRules {
    __typename
    ... on Control { id name description resolutionRecommendation }
    ... on CloudConfigurationRule { id name description remediationInstructions }
    ... on CloudEventRule { id name description }
  }
`;

const PAGE_INFO = 'pageInfo { hasNextPage endCursor }';

export const LIST_ISSUES = `
query ListIssues($filterBy: IssueFilters, $first: Int, $after: String) {
  issuesV2(filterBy: $filterBy, first: $first, after: $after) {
    nodes {${ISSUE_FIELDS}${RULE_NAMES}}
    ${PAGE_INFO}
    totalCount
  }
}`;

export const LIST_THREATS = `
query ListThreats($filterBy: IssueFilters, $filterScope: IssueFiltersScope, $first: Int, $after: String) {
  issuesV2(filterBy: $filterBy, filterScope: $filterScope, first: $first, after: $after) {
    nodes {${ISSUE_FIELDS}${RULE_NAMES}}
    ${PAGE_INFO}
    totalCount
  }
}`;

export const GET_ISSUE = `
query GetIssue($id: ID!) {
  issue(id: $id) {${ISSUE_FIELDS}${RULE_DETAILS}
    description
    evidenceRecords(first: 20) {
      nodes {
        id
        entity { id name type }
        vulnerability { id }
        secret { id }
      }
      ${PAGE_INFO}
    }
  }
}`;

export const GET_THREAT = `
query GetThreat($id: ID!) {
  issue(id: $id) {${ISSUE_FIELDS}${RULE_DETAILS}
    description
    threatDetectionDetails {
      actorsTotalCount
      actors { id name type nativeType externalId providerUniqueId }
      resourcesTotalCount
      resources { id name type nativeType externalId providerUniqueId }
      eventOrigin
      detections(first: 0) { totalCount }
      mainDetection {
        id
        startedAt
        severity
        description(format: MARKDOWN)
        ruleMatch { rule { id name } }
      }
    }
  }
}`;

export const UPDATE_ISSUE = `
mutation UpdateIssue($input: UpdateIssueInput!) {
  updateIssue(input: $input) {
    issue { id status resolutionReason resolutionNote dueAt updatedAt }
  }
}`;

export const ADD_COMMENT = `
mutation AddComment($input: AddCommentInput!) {
  createCommentThreadComment(input: $input) {
    commentThread { id }
  }
}`;

const RESOURCE_FIELDS = `
  id
  name
  type
  nativeType
  externalId
  providerUniqueId
  cloudPlatform
  region
  status
  firstSeen
  lastSeen
  tags { key value }
  cloudAccount { id name externalId }
  projects { id name }
  graphEntity { id }
  typeFields {
    __typename
    ... on CloudResourceV2VirtualMachine { ipAddresses instanceType operatingSystem }
  }
`;

export const GET_RESOURCE = `
query GetResource($id: ID!) {
  cloudResourceV2(id: $id) {${RESOURCE_FIELDS}}
}`;

export const SEARCH_RESOURCES = `
query SearchResources($filterBy: CloudResourceV2Filters, $first: Int, $after: String) {
  cloudResourcesV2(filterBy: $filterBy, first: $first, after: $after) {
    nodes {${RESOURCE_FIELDS}}
    ${PAGE_INFO}
  }
}`;

export const LIST_VULNERABILITY_FINDINGS = `
query ListVulnerabilityFindings($filterBy: VulnerabilityFindingFilters, $first: Int, $after: String) {
  vulnerabilityFindings(filterBy: $filterBy, first: $first, after: $after) {
    nodes {
      id
      name
      detailedName
      severity
      CVSSSeverity
      score
      status
      hasExploit
      hasCisaKevExploit
      firstDetectedAt
      lastDetectedAt
      resolvedAt
      version
      fixedVersion
      remediation
      portalUrl
      vulnerableAsset {
        __typename
        ... on VulnerableAssetBase {
          id
          type
          name
          region
          providerUniqueId
          cloudPlatform
          subscriptionExternalId
        }
      }
    }
    ${PAGE_INFO}
  }
}`;

export const LIST_CONFIGURATION_FINDINGS = `
query ListConfigurationFindings($filterBy: ConfigurationFindingFilters, $first: Int, $after: String) {
  configurationFindings(filterBy: $filterBy, first: $first, after: $after) {
    nodes {
      id
      name
      severity
      result
      status
      analyzedAt
      firstSeenAt
      remediation
      resource { id providerId name nativeType type region cloudPlatform }
      rule { id shortId name remediationInstructions }
    }
    ${PAGE_INFO}
  }
}`;

export const RESCAN_RESOURCE = `
mutation RescanResource($input: RequestConnectorEntityScanInput!) {
  requestConnectorEntityScan(input: $input) {
    systemActivityId
  }
}`;

export const COPY_RESOURCE_TO_FORENSICS = `
mutation CopyResourceToForensics($input: CopyResourceForensicsToExternalAccountInput!) {
  copyResourceForensicsToExternalAccount(input: $input) {
    systemActivityGroupId
  }
}`;

export const GET_PROJECT_TEAM = `
query GetProjectTeam($id: ID) {
  project(id: $id) {
    id
    name
    businessUnit
    projectOwners { id name email }
    securityChampions { id name email }
  }
}`;

export const TEST_CONNECTION = `
query TestConnection {
  issuesV2(first: 1) {
    nodes { id }
  }
}`;
