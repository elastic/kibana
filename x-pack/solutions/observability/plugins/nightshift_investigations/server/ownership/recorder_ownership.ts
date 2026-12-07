/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core/server';
import type { AgenticInvestigationsPluginStart } from '@kbn/agentic-investigations-plugin/server';
import { teamSlug } from '../../common/ownership';
import type { OwnershipClient } from './ownership_client';
import type { OwnershipConversations } from './apply_ownership';
import { normalizeService, resolveTeam } from './resolve_team';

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
        names.add(match[1].trim());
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

/**
 * Ownership an investigation read from a source becomes a suggestion: the team is created as
 * suggested when it is new, and the service is added to it as suggested. Nothing a person
 * confirmed is changed, and a service the team already holds is left alone.
 */
export const suggestOwnership = async ({
  ownership,
  request,
  suggestions,
}: {
  ownership: OwnershipClient;
  request: KibanaRequest;
  suggestions: ReadonlyArray<{ service: string; team: string; evidence?: string }>;
}): Promise<void> => {
  for (const { service, team, evidence } of suggestions) {
    const slug = teamSlug(team);
    if (!slug) {
      continue;
    }
    const teams = await ownership.listTeams(request);
    const known = teams.find(
      (t) =>
        t.slug === slug ||
        t.aliases.some((alias) => teamSlug(alias.replace(/^[^:]*:/, '')) === slug)
    );
    if (known?.services.some((s) => normalizeService(s.name) === normalizeService(service))) {
      continue;
    }
    const target =
      known ??
      (await ownership.upsertTeam(request, undefined, {
        name: team,
        status: 'suggested',
        source: 'investigation',
      }));
    await ownership.setServiceOwner(request, service, target.slug, {
      status: 'suggested',
      source: evidence ? `investigation: ${evidence}`.slice(0, 100) : 'investigation',
    });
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
