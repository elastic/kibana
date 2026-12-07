/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import { set } from '@kbn/safer-lodash-set';
import { cloneDeep } from 'lodash';

import {
  field_maps_field_names_ALERT_SERVICE_RISK_SCORE_CALCULATED_LEVEL as ALERT_SERVICE_RISK_SCORE_CALCULATED_LEVEL,
  field_maps_field_names_ALERT_SERVICE_RISK_SCORE_CALCULATED_SCORE_NORM as ALERT_SERVICE_RISK_SCORE_CALCULATED_SCORE_NORM,
} from '@kbn/security-solution-detection-common';
import { getRiskIndex } from '../../../../../../../common/search_strategy/security_solution/risk_score/common';
import { RiskScoreFields } from '../../../../../../../common/search_strategy/security_solution/risk_score/all';
import { createSingleFieldMatchEnrichment } from '../create_single_field_match_enrichment';
import { createEntityStoreEnrichment } from '../create_entity_store_risk_enrichment';
import type { CreateRiskEnrichment } from '../types';
import { getFieldValue } from '../utils/events';

const ENTITY_RISK_LEVEL_FIELD = 'entity.risk.calculated_level';
const ENTITY_RISK_SCORE_FIELD = 'entity.risk.calculated_score_norm';

export const createV2ServiceRiskEnrichments: CreateRiskEnrichment = async ({
  entityStoreCrudClient,
  logger,
  events,
}) => {
  if (!entityStoreCrudClient) return {};
  return createEntityStoreEnrichment({
    name: 'Service Risk',
    entityType: 'service',
    entityStoreCrudClient,
    logger,
    events,
    enrichmentFields: [ENTITY_RISK_LEVEL_FIELD, ENTITY_RISK_SCORE_FIELD],
    createEnrichmentFunction: (fields) => (event) => {
      const riskLevel = fields[ENTITY_RISK_LEVEL_FIELD]?.[0] as string | undefined;
      const riskScore = fields[ENTITY_RISK_SCORE_FIELD]?.[0];
      if (!riskLevel && riskScore == null) {
        return event;
      }
      const newEvent = cloneDeep(event);
      if (riskLevel) {
        set(newEvent, `_source.${ALERT_SERVICE_RISK_SCORE_CALCULATED_LEVEL}`, riskLevel);
      }
      if (riskScore != null) {
        set(newEvent, `_source.${ALERT_SERVICE_RISK_SCORE_CALCULATED_SCORE_NORM}`, riskScore);
      }
      return newEvent;
    },
  });
};

export const createServiceRiskEnrichments: CreateRiskEnrichment = async ({
  services,
  logger,
  events,
  spaceId,
}) => {
  return createSingleFieldMatchEnrichment({
    name: 'Service Risk',
    index: [getRiskIndex(spaceId, true)],
    services,
    logger,
    events,
    mappingField: {
      eventField: 'service.name',
      enrichmentField: RiskScoreFields.serviceName,
    },
    enrichmentResponseFields: [
      RiskScoreFields.serviceName,
      RiskScoreFields.serviceRisk,
      RiskScoreFields.serviceRiskScore,
    ],
    createEnrichmentFunction: (enrichment) => (event) => {
      const riskLevel = getFieldValue(enrichment, RiskScoreFields.serviceRisk);
      const riskScore = getFieldValue(enrichment, RiskScoreFields.serviceRiskScore);
      if (!riskLevel && riskScore == null) {
        return event;
      }
      const newEvent = cloneDeep(event);
      if (riskLevel) {
        set(newEvent, `_source.${ALERT_SERVICE_RISK_SCORE_CALCULATED_LEVEL}`, riskLevel);
      }
      if (riskScore != null) {
        set(newEvent, `_source.${ALERT_SERVICE_RISK_SCORE_CALCULATED_SCORE_NORM}`, riskScore);
      }
      return newEvent;
    },
  });
};
