/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AlertDiscoverLinkResolver } from '@kbn/alerting-v2-plugin/public';
import { type TLSRuleParams } from '@kbn/response-ops-rule-params/synthetics_tls';
import { nodeBuilder, toKqlExpression, type KueryNode } from '@kbn/es-query';
import moment from 'moment';
import { getAlertRuleParams } from './get_alert_rule_params';
import {
  SYNTHETICS_TEMP_DATA_VIEW,
  mapExtraSyntheticsFilters,
  scopeSyntheticsQuery,
} from './synthetics_common';

/**
 * Maps the params for a Synthetics TLS Alert to a KQL query string.
 *
 * @param params from a Synthetics TLS Alert
 * @returns KQL query string
 */
export function syntheticsTlsAlertParamsToKqlQuery(params: Partial<TLSRuleParams>): string {
  // Browser-cert params have no Discover field mapping; exclude them so `rest`
  // stays array-only and feeds only monitor-selection filters into the query.
  const {
    certAgeThreshold,
    certExpirationThreshold,
    search,
    kqlQuery,
    // Browser-certificate params are not monitor-document filters, so they are
    // not mapped into the related-documents Discover query.
    includeBrowserCerts,
    certOrigin,
    browserResourceTypes,
    issuers,
    ...rest
  } = params;

  const expirationFilters: KueryNode[] = [];
  const filters: KueryNode[] = [];

  if (certExpirationThreshold) {
    expirationFilters.push(
      nodeBuilder.range(
        'tls.server.x509.not_after',
        'lt',
        moment().add(certExpirationThreshold, 'days').toISOString()
      )
    );
  }

  if (certAgeThreshold) {
    expirationFilters.push(
      nodeBuilder.range(
        'tls.server.x509.not_before',
        'lt',
        moment().subtract(certAgeThreshold, 'days').toISOString()
      )
    );
  }

  if (expirationFilters.length) {
    filters.push(nodeBuilder.or(expirationFilters));
  }

  filters.push(...mapExtraSyntheticsFilters(rest, kqlQuery));

  if (filters.length === 0) return '';

  return toKqlExpression(nodeBuilder.and(filters));
}

/** Opens the TLS checks of the monitors the rule selects. */
export const resolveSyntheticsTlsTarget: AlertDiscoverLinkResolver = (alert) => {
  const params = getAlertRuleParams<TLSRuleParams>(alert);
  const query = syntheticsTlsAlertParamsToKqlQuery(params);

  return {
    locatorParams: {
      query: {
        language: 'kuery',
        query: scopeSyntheticsQuery(query, alert, 'tls.server.hash.sha256'),
      },
      dataViewSpec: SYNTHETICS_TEMP_DATA_VIEW,
    },
  };
};
