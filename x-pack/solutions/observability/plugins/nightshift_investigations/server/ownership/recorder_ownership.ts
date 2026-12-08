/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core/server';
import type { AgenticInvestigationsPluginStart } from '@kbn/agentic-investigations-plugin/server';
import { splitServices, teamSlug } from '../../common/ownership';
import type { OwnershipClient } from './ownership_client';
import type { OwnershipConversations } from './apply_ownership';
import { resolveTeam } from './resolve_team';

/**
 * Service names the alerts of an investigation carry on their own rule tags (`service.name:x`),
 * which is Kibana's own convention for APM and SLO rules.
 */
export const serviceNamesFromSubjects = (
  subjects: ReadonlyArray<{ snapshot?: unknown }>
): string[] => {
  const names = new Set<string>();
  for (const { snapshot } of subjects) {
    const tags = (snapshot as { rule_tags?: unknown } | null | undefined)?.rule_tags;
    for (const tag of Array.isArray(tags) ? tags : []) {
      const match = typeof tag === 'string' ? /^service\.name:(.+)$/.exec(tag) : null;
      if (match) {
        splitServices(match[1]).forEach((name) => names.add(name));
      }
    }
  }
  return [...names];
};

/** The alerted services of an investigation. A failed read means none, never a failed pass. */
export const readAlertServices = async (
  agenticInvestigations: AgenticInvestigationsPluginStart,
  request: KibanaRequest,
  conversationId: string
): Promise<string[]> => {
  try {
    return serviceNamesFromSubjects(
      await agenticInvestigations.getSubjectsClient(request).listByConversationIds([conversationId])
    );
  } catch {
    return [];
  }
};

/** The label an investigation's observations carry. */
export const INVESTIGATION_SOURCE = 'investigation';

/**
 * What an investigation read, reported as observations: each service on the agent's `Services:`
 * line was seen, and each `Ownership:` line says a team owns a service. A new team or service
 * becomes a suggestion, a different owner a suggestion on the accepted one, and what agrees only
 * keeps the field fresh. Nothing a person accepted is changed, and a value a person dismissed from
 * this source is not suggested again.
 */
export const suggestOwnership = async ({
  ownership,
  request,
  suggestions,
  services = [],
}: {
  ownership: OwnershipClient;
  request: KibanaRequest;
  suggestions: ReadonlyArray<{ service: string; team: string; evidence?: string }>;
  /** The agent's `Services:` line. */
  services?: readonly string[];
}): Promise<void> => {
  for (const name of splitServices(services)) {
    await ownership.observe(request, {
      entity: 'service',
      name,
      source: INVESTIGATION_SOURCE,
    });
  }
  for (const { service, team, evidence } of suggestions) {
    if (!teamSlug(team)) {
      continue;
    }
    for (const name of splitServices(service)) {
      await ownership.observe(request, {
        entity: 'service',
        name,
        field: 'owner',
        value: team,
        source: INVESTIGATION_SOURCE,
        ...(evidence ? { evidence: evidence.slice(0, 500) } : {}),
      });
    }
  }
};

/**
 * When the root cause sits in a service another team owns, the investigation offers that team as a
 * handover. It never switches the team itself: that is a person's call during an incident.
 */
export const offerHandover = async ({
  ownership,
  request,
  conversations,
  conversationId,
  causeService,
}: {
  ownership: OwnershipClient;
  request: KibanaRequest;
  conversations: OwnershipConversations;
  conversationId: string;
  causeService?: string;
}): Promise<void> => {
  if (!causeService) {
    return;
  }
  const { metadata = {} } = await conversations.get(conversationId);
  const resolved = resolveTeam({
    services: [causeService],
    teams: await ownership.listTeams(request),
  });
  const current = typeof metadata.team === 'string' ? metadata.team : '';
  if (resolved && resolved.team !== current) {
    await conversations.patchMetadata(conversationId, { handover_team: resolved.team });
  }
};
