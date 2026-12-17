/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * GraphQL documents sent to OpenCTI, checked against the published schema
 * (opencti-front/src/schema/relay.schema.graphql) and run against OpenCTI 7.261210.0.
 * List selections leave out descriptions to keep pages small.
 */

const LABELS_AND_MARKINGS = `objectLabel { id value }
    objectMarking { id definition }`;

const indicatorFields = (pattern: string) => `id
    standard_id
    name
    ${pattern}
    pattern_type
    x_opencti_main_observable_type
    x_opencti_score
    confidence
    valid_from
    valid_until
    revoked
    created_at
    updated_at
    ${LABELS_AND_MARKINGS}`;

const OBSERVABLE_FIELDS = `id
    standard_id
    entity_type
    observable_value
    x_opencti_score
    x_opencti_description
    created_at
    updated_at
    ${LABELS_AND_MARKINGS}
    ... on StixFile { name hashes { algorithm hash } }`;

const PAGE_INFO = 'pageInfo { hasNextPage endCursor globalCount }';

export const TEST_CONNECTION = `query openctiTest {
  about { version }
  me { id name }
}`;

export const INDICATOR_ADD = `mutation openctiCreateIndicator($input: IndicatorAddInput!) {
  indicatorAdd(input: $input) {
    ${indicatorFields('pattern')}
  }
}`;

export const INDICATORS = `query openctiIndicators($first: Int, $after: ID, $search: String, $filters: FilterGroup, $orderBy: IndicatorsOrdering, $orderMode: OrderingMode, $includePattern: Boolean!) {
  indicators(first: $first, after: $after, search: $search, filters: $filters, orderBy: $orderBy, orderMode: $orderMode) {
    ${PAGE_INFO}
    edges { node {
    ${indicatorFields('pattern @include(if: $includePattern)')}
    } }
  }
}`;

export const INDICATOR_FIELD_PATCH = `mutation openctiUpdateIndicator($id: ID!, $input: [EditInput!]!) {
  indicatorFieldPatch(id: $id, input: $input) {
    id
    x_opencti_score
    confidence
    description
    valid_until
    revoked
    updated_at
  }
}`;

export const OBSERVABLE_ADD = `mutation openctiCreateObservable($type: String!, $IPv4Addr: IPv4AddrAddInput, $IPv6Addr: IPv6AddrAddInput, $DomainName: DomainNameAddInput, $Url: UrlAddInput, $EmailAddr: EmailAddrAddInput, $StixFile: StixFileAddInput, $x_opencti_score: Int, $x_opencti_description: String, $objectLabel: [String], $objectMarking: [String], $createdBy: String) {
  stixCyberObservableAdd(type: $type, IPv4Addr: $IPv4Addr, IPv6Addr: $IPv6Addr, DomainName: $DomainName, Url: $Url, EmailAddr: $EmailAddr, StixFile: $StixFile, x_opencti_score: $x_opencti_score, x_opencti_description: $x_opencti_description, objectLabel: $objectLabel, objectMarking: $objectMarking, createdBy: $createdBy) {
    ${OBSERVABLE_FIELDS}
  }
}`;

export const OBSERVABLES = `query openctiObservables($first: Int, $after: ID, $types: [String], $search: String, $filters: FilterGroup, $orderBy: StixCyberObservablesOrdering, $orderMode: OrderingMode) {
  stixCyberObservables(first: $first, after: $after, types: $types, search: $search, filters: $filters, orderBy: $orderBy, orderMode: $orderMode) {
    ${PAGE_INFO}
    edges { node {
    ${OBSERVABLE_FIELDS}
    } }
  }
}`;

export const OBSERVABLE_FIELD_PATCH = `mutation openctiUpdateObservable($id: ID!, $input: [EditInput]!) {
  stixCyberObservableEdit(id: $id) {
    fieldPatch(input: $input) {
      id
      observable_value
      x_opencti_score
      x_opencti_description
      updated_at
    }
  }
}`;

export const LABELS = `query openctiLabels($first: Int, $after: ID, $search: String) {
  labels(first: $first, after: $after, search: $search, orderBy: value, orderMode: asc) {
    ${PAGE_INFO}
    edges { node { id value color } }
  }
}`;

export const MARKING_DEFINITIONS = `query openctiMarkings($first: Int, $after: ID, $search: String, $filters: FilterGroup) {
  markingDefinitions(first: $first, after: $after, search: $search, filters: $filters, orderBy: definition, orderMode: asc) {
    ${PAGE_INFO}
    edges { node { id definition definition_type x_opencti_order } }
  }
}`;

/** The ref relationship type OpenCTI uses for labels. */
export const OBJECT_LABEL = 'object-label';

export const RELATION_ADD = `mutation openctiAddRef($id: ID!, $input: StixRefRelationshipAddInput!) {
  stixCoreObjectEdit(id: $id) {
    relationAdd(input: $input) {
      id
      from { ... on StixCoreObject { id objectLabel { id value } } }
    }
  }
}`;

export const RELATION_DELETE = `mutation openctiRemoveRef($id: ID!, $toId: StixRef!, $relationshipType: String!) {
  stixCoreObjectEdit(id: $id) {
    relationDelete(toId: $toId, relationship_type: $relationshipType) {
      id
      objectLabel { id value }
    }
  }
}`;

export const OBJECT_DELETE = `mutation openctiDeleteObject($id: ID!) {
  stixCoreObjectEdit(id: $id) { delete }
}`;
