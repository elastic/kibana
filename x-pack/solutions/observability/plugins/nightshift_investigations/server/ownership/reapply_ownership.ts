/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest, Logger } from '@kbn/core/server';
import type { AgentBuilderPluginStart } from '@kbn/agent-builder-plugin/server';
import type { AgenticInvestigationsPluginStart } from '@kbn/agentic-investigations-plugin/server';
import { applyOwnership, readRoutingInputs } from './apply_ownership';
import type { OwnershipClient } from './ownership_client';
import { serviceNamesFromSubjects } from './recorder_ownership';
import { resolveTeam } from './resolve_team';

/** Investigations examined in one pass; the investigations list API reaches at most 1000. */
const PAGE_SIZE = 100;
const MAX_PAGES = 10;

export interface ReapplyResult {
  examined: number;
  updated: number;
  skipped_person_set: number;
  no_owner: number;
}

/**
 * Sets the team of existing investigations from the ownership records. With `services`, only the
 * investigations that concern one of them are visited, which is what a changed owner needs; with
 * none, every investigation is, which is how the investigations from before ownership existed get
 * their services and team. A team a person chose is never changed.
 */
export const reapplyOwnership = async ({
  request,
  agentBuilder,
  agenticInvestigations,
  ownership,
  services,
  openOnly = false,
  clearWhenUnowned = true,
  logger,
}: {
  request: KibanaRequest;
  agentBuilder: AgentBuilderPluginStart;
  agenticInvestigations: AgenticInvestigationsPluginStart;
  ownership: OwnershipClient;
  services?: string[];
  /** Only investigations that are still open (an owner just confirmed has nothing to do with closed ones). */
  openOnly?: boolean;
  /** Remove a team set automatically that no longer applies. Off after a confirmation: it adds only. */
  clearWhenUnowned?: boolean;
  logger: Logger;
}): Promise<ReapplyResult> => {
  const result: ReapplyResult = { examined: 0, updated: 0, skipped_person_set: 0, no_owner: 0 };
  const conversations = await agentBuilder.conversations.getScopedClient({ request });
  const investigations = agenticInvestigations.getInvestigationsClient(request);
  const inputs = await readRoutingInputs(ownership, request);
  const { teams } = inputs;

  for (let page = 1; page <= MAX_PAGES; page++) {
    const { results, pagination } = await investigations.list({
      page,
      per_page: PAGE_SIZE,
      sort_field: 'updated_at',
      ...(services?.length ? { service: services } : {}),
      ...(openOnly ? { status: ['open' as const] } : {}),
    });
    for (const investigation of results) {
      result.examined += 1;
      const subjectServices = serviceNamesFromSubjects(investigation.subjects);
      const impactServices = (investigation.impact?.entities ?? [])
        .map((entity) => (entity.name ?? entity.id).trim())
        .filter((name) => /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(name));
      const applied = await applyOwnership({
        conversations,
        conversationId: investigation.id,
        subjectServices,
        impactServices,
        ...inputs,
        clearWhenUnowned,
        logger,
      });
      if (applied.changed) {
        result.updated += 1;
      }
      if (applied.skippedPersonSet) {
        result.skipped_person_set += 1;
      } else if (!resolveTeam({ services: subjectServices, teams })) {
        result.no_owner += 1;
      }
    }
    if (page * PAGE_SIZE >= pagination.total) {
      break;
    }
  }
  logger.info(
    `Applied ownership to investigations: ${result.updated} updated of ${result.examined} examined`
  );
  return result;
};
