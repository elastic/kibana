/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import type { DataViewSpec } from '@kbn/data-views-plugin/common';
import { fromKueryExpression, nodeBuilder, type KueryNode } from '@kbn/es-query';
import { syntheticsMonitorStatusRuleParamsSchema } from '@kbn/response-ops-rule-params/synthetics_monitor_status';
import { tlsRuleParamsSchema } from '@kbn/response-ops-rule-params/synthetics_tls';

export const SYNTHETICS_TEMP_DATA_VIEW: DataViewSpec = {
  title: 'synthetics-*',
  timeFieldName: '@timestamp',
};

const supportedAlertParams = Array.from(
  new Set(
    [
      ...syntheticsMonitorStatusRuleParamsSchema.getSchemaStructure(),
      ...tlsRuleParamsSchema.getSchemaStructure(),
    ]
      .filter(
        (s) =>
          s.path.length > 0 &&
          s.path[0] !== 'kqlQuery' &&
          s.path[0] !== 'condition' &&
          s.path[0] !== 'certAgeThreshold' &&
          s.path[0] !== 'certExpirationThreshold' &&
          s.path[0] !== 'search' &&
          // Browser-certificate params have no monitor-document field mapping, so
          // they are excluded from the related-documents Discover query.
          s.path[0] !== 'includeBrowserCerts' &&
          s.path[0] !== 'certOrigin' &&
          s.path[0] !== 'browserResourceTypes' &&
          s.path[0] !== 'issuers'
      )
      .map((s) => s.path[0])
      .sort()
  )
);

const fieldMap: Record<string, string> = {
  locations: 'observer.name',
  monitorIds: 'monitor.id',
  monitorTypes: 'monitor.type',
  projects: 'project.id',
  tags: 'tags',
};

function getFieldnameForKey(key: string): string {
  return fieldMap[key];
}

function listToKqlNode(fieldname: string, list: string[]): KueryNode {
  if (list.length === 0) {
    throw new Error(`Alert params ${fieldname ?? 'field'} must be a non-empty array`);
  }
  return nodeBuilder.or(list.map((item) => nodeBuilder.is(fieldname, item)));
}

export function mapExtraSyntheticsFilters(
  extraFilters: Partial<Record<string, string[] | undefined>>,
  kqlQuery?: string
): KueryNode[] {
  const filters: KueryNode[] = [];

  if (kqlQuery) {
    filters.push(fromKueryExpression(kqlQuery));
  }

  filters.push(
    ...supportedAlertParams
      .filter((key) => Array.isArray(extraFilters[key]) && extraFilters[key]!.length > 0)
      .map((key) => listToKqlNode(getFieldnameForKey(key), extraFilters[key]!))
  );

  return filters;
}

/** Intersect the rule query with the available entity fields on the alert. */
export const scopeSyntheticsQuery = (
  query: string,
  alert: Record<string, unknown>,
  field: 'observer.name' | 'tls.server.hash.sha256'
): string => {
  const values = (key: string): string[] => {
    const value = alert[key];
    return (Array.isArray(value) ? value : [value]).filter(
      (item): item is string => typeof item === 'string' && item.trim().length > 0
    );
  };

  const filters = query ? [query] : [];
  for (const key of ['monitor.id', field]) {
    let ids = values(key);
    if (key === 'observer.name' && !ids.length) {
      ids = values('location.id');
    }

    // TLS alerts store the configuration ID in monitor.id, unlike check documents.
    const target = key === 'monitor.id' && field === 'tls.server.hash.sha256' ? 'config_id' : key;
    const clauses = ids.map((id) => `${target}: "${id.replace(/["\\]/g, '\\$&')}"`);
    if (clauses.length) {
      filters.push(clauses.length === 1 ? clauses[0] : `(${clauses.join(' OR ')})`);
    }
  }

  return filters.length > 1 ? `(${filters.join(' AND ')})` : filters.join('');
};
