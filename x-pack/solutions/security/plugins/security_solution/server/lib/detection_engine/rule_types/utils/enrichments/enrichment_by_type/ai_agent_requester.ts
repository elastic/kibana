/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import {
  createEntityStoreEnrichment,
  getAiAgentRequesterEuidFromAlert,
} from '../create_entity_store_risk_enrichment';
import type { CreateRiskEnrichment } from '../types';

/**
 * Stamps a Defend alert on an AI agent with the user ID of the account the agent works for, so the
 * alert names that user as a Claude Code telemetry alert already does. The OS user the alert already
 * names is untouched. The stamp is all it does: the person's risk comes from the store's resolution
 * of the account to the person, not from the alert.
 */
export const createV2AiAgentRequesterEnrichments: CreateRiskEnrichment = async ({
  entityStoreCrudClient,
  logger,
  events,
}) => {
  if (!entityStoreCrudClient) return {};
  return createEntityStoreEnrichment({
    name: 'AI Agent Requester',
    entityType: 'user',
    entityStoreCrudClient,
    logger,
    events,
    getEuid: getAiAgentRequesterEuidFromAlert,
    enrichmentFields: [],
    createEnrichmentFunction: () => (event) => event,
  });
};
