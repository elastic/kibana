/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core/server';
import type { AgenticInvestigationsPluginStart } from '@kbn/agentic-investigations-plugin/server';
import {
  inferEvidenceSourceFromText,
  inferEvidenceSourceFromUrl,
  ownerFileUrl,
  isAccepted,
  splitServices,
  teamSlug,
} from '../../common/ownership';
import type { OwnershipClient } from './ownership_client';
import { asList, type OwnershipConversations } from './apply_ownership';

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
  suggestions: ReadonlyArray<{ service: string; team: string; evidence?: string; url?: string }>;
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
  for (const { service, team, evidence, url: given } of suggestions) {
    if (!teamSlug(team)) {
      continue;
    }
    const text = evidence?.trim().slice(0, 500);
    const url =
      (given && /^https:\/\//i.test(given) ? given : undefined) ??
      text?.match(/https?:\/\/[^\s)]+/i)?.[0] ??
      ownerFileUrl(text);
    const system = inferEvidenceSourceFromUrl(url) ?? inferEvidenceSourceFromText(text);
    const summary = text
      ?.replace(/\bhttps?:\/\/[^\s)]+/gi, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 120);
    for (const name of splitServices(service)) {
      await ownership.observe(request, {
        entity: 'service',
        name,
        field: 'owner',
        value: team,
        source: INVESTIGATION_SOURCE,
        ...(system ? { evidence_source: system } : {}),
        ...(url ? { url } : {}),
        ...(text ? { evidence: text } : {}),
        ...(summary ? { summary } : {}),
      });
    }
  }
};

/**
 * Records the services the agent stated at the end of its run: where the problem originates and
 * the services it affects. `causal_services` and `impacted_services` are what the header shows;
 * ownership (the suggested responsible team, the impacted teams) is derived from them afterwards.
 * A person's choice of services is never replaced. The cause never also counts as impacted.
 */
export const recordInvestigationServices = async ({
  conversations,
  conversationId,
  causeService,
  impactedServices,
  services = [],
}: {
  conversations: OwnershipConversations;
  conversationId: string;
  /** The agent's `Cause:` line. */
  causeService?: string;
  /** The agent's `Impacted:` line. */
  impactedServices?: readonly string[];
  /** The agent's `Services:` line, the most likely cause first: the impacted ones when it gave no `Impacted:` line. */
  services?: readonly string[];
}): Promise<void> => {
  const { metadata = {} } = await conversations.get(conversationId);
  if (metadata.services_set_by_person === true) {
    return;
  }
  const causal = splitServices(causeService ?? []).slice(0, 5);
  const impacted = splitServices(impactedServices ?? services)
    .filter((name) => !causal.includes(name))
    .slice(0, 20);
  const patch: Record<string, string[]> = {};
  if (causal.length > 0 && asList(metadata.causal_services).join('\n') !== causal.join('\n')) {
    patch.causal_services = causal;
  }
  if (
    impacted.length > 0 &&
    asList(metadata.impacted_services).join('\n') !== impacted.join('\n')
  ) {
    patch.impacted_services = impacted;
  }
  if (Object.keys(patch).length > 0) {
    await conversations.patchMetadata(conversationId, patch);
  }
};

/**
 * When the findings place the cause (`cause_service`) in a service another team owns through an
 * accepted owner link, the investigation offers that team as a hand-off, with the service. It never
 * switches the team itself: that is a person's call during an incident. A suggested owner of the
 * cause is not offered, and a hand-off a person already answered is not offered again.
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
  const [service] = splitServices(causeService);
  // The cause the findings name is the causal service, unless a person already chose the services.
  if (service && metadata.services_set_by_person !== true) {
    if (asList(metadata.causal_services).join('\n') !== service) {
      await conversations.patchMetadata(conversationId, { causal_services: [service] });
    }
  }
  const teams = await ownership.listTeams(request);
  const owner = service
    ? teams.find(
        (team) =>
          team.status !== 'dismissed' &&
          team.services.some((owned) => owned.name === service && isAccepted(owned.status))
      )
    : undefined;
  const responsible = new Set(
    [metadata.team, ...asList(metadata.teams)].filter(
      (slug): slug is string => typeof slug === 'string' && slug.length > 0
    )
  );
  const declined = asList(metadata.removed_teams);
  if (owner && service && !responsible.has(owner.slug) && !declined.includes(owner.slug)) {
    if (metadata.handover_team !== owner.slug || metadata.handover_service !== service) {
      await conversations.patchMetadata(conversationId, {
        handover_team: owner.slug,
        handover_service: service,
      });
    }
  }
};
