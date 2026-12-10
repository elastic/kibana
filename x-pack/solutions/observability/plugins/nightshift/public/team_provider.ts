/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreStart } from '@kbn/core/public';
import type { AgenticInvestigationsPublicPluginSetup } from '@kbn/agentic-investigations-plugin/public';
import { NIGHTSHIFT_APP_ID } from '@kbn/deeplinks-observability';
import type { InvestigationRoutingView } from '@kbn/agentic-investigations-plugin/common';
import { NIGHTSHIFT_INVESTIGATION_AGENT_ID } from '@kbn/nightshift-investigations-plugin/common';
import type {
  ListTeamsResponse,
  OwnershipTeam,
  ServiceRecord,
} from '@kbn/nightshift-investigations-plugin/common';
import { servicePath, teamPath } from './common/ownership_urls';
import { pendingOwnershipSuggestions } from './ownership_suggestions';
import { serviceState } from './pages/ownership/ownership_model';
import { showConfirmedToast } from './pages/ownership/use_confirm_ownership_record';
import type { OwnershipFlyoutHostDeps } from './pages/ownership/ownership_flyout_host';

/**
 * Lets the investigation flyout and cards show team names and change who owns what, using
 * Nightshift's ownership records. Plain functions over `http`: the flyout renders outside this
 * app's React tree.
 */
export const registerNightshiftTeamProvider = (
  agenticInvestigations: AgenticInvestigationsPublicPluginSetup,
  coreStart: CoreStart,
  /** What the team and service flyouts need to render outside the app; without it, chips link. */
  flyoutDeps?: () => Promise<OwnershipFlyoutHostDeps>
): void => {
  const { http, application } = coreStart;
  // The ownership flyout opens over the investigation; loaded on first click, as it brings the
  // whole ownership UI.
  const openObject: ((ref: { kind: 'team' | 'service'; id: string }) => void) | undefined =
    flyoutDeps
      ? (ref) => {
          void Promise.all([import('./pages/ownership/ownership_flyout_host'), flyoutDeps()]).then(
            ([{ openOwnershipObject }, deps]) => openOwnershipObject(ref, deps),
            () =>
              // The flyout could not load: the page for the object is the fallback.
              void application.navigateToUrl(
                application.getUrlForApp(NIGHTSHIFT_APP_ID, {
                  path: ref.kind === 'team' ? teamPath(ref.id) : servicePath(ref.id),
                })
              )
          );
        }
      : undefined;
  agenticInvestigations.registerTeamProvider({
    openObject,
    // The same accept call the Teams and Services pages make, then the short "Confirmed" toast.
    confirmTeam: async (slug, name) => {
      await http.post(`/internal/ownership/teams/${encodeURIComponent(slug)}/_accept`, {
        body: JSON.stringify({}),
      });
      showConfirmedToast({
        kind: 'team',
        id: slug,
        name: name ?? slug,
        application,
        notifications: coreStart.notifications,
        services: coreStart,
        open: openObject,
      });
    },
    confirmService: async (service) => {
      await http.post(`/internal/ownership/services/${encodeURIComponent(service)}/_accept`, {
        body: JSON.stringify({}),
      });
      showConfirmedToast({
        kind: 'service',
        id: service,
        name: service,
        application,
        notifications: coreStart.notifications,
        services: coreStart,
        open: openObject,
      });
    },
    listOwnershipSuggestions: async (scope) => {
      const [{ teams }, { services }] = await Promise.all([
        http.get<{ teams: OwnershipTeam[] }>('/internal/ownership/teams'),
        // Only the records: the search of the data for seen services is slow and not needed here.
        http.get<{ services: ServiceRecord[] }>('/internal/ownership/services', {
          query: { seen_in_data: 'false' },
        }),
      ]);
      return pendingOwnershipSuggestions({
        teams,
        services,
        scope,
        // The same accept and dismiss calls the Teams and Services pages make.
        decide: async (entity, id, decision, suggestionId) => {
          await http.post(`/internal/ownership/${entity}/${encodeURIComponent(id)}/_${decision}`, {
            body: JSON.stringify({ suggestion_id: suggestionId }),
          });
        },
      });
    },
    listTeams: async () =>
      (await http.get<ListTeamsResponse>('/internal/nightshift/ownership/teams')).teams.map(
        ({ slug, name, services, status }) => ({
          slug,
          name,
          services: services.map((service) => service.name.trim().toLowerCase()),
          unconfirmedServices: services
            .filter((service) => service.status === 'suggested')
            .map((service) => service.name.trim().toLowerCase()),
          status: status === 'suggested' ? ('suggested' as const) : ('accepted' as const),
        })
      ),
    getRouting: (conversationId) =>
      http.get<InvestigationRoutingView>(
        `/internal/nightshift/investigations/${encodeURIComponent(conversationId)}/routing`
      ),
    setResponsible: async (conversationId, { team, service, confirmLink }) => {
      await http.post(
        `/internal/nightshift/investigations/${encodeURIComponent(conversationId)}/_responsible`,
        {
          body: JSON.stringify({
            team,
            ...(service ? { service } : {}),
            ...(confirmLink ? { confirm_link: true } : {}),
          }),
        }
      );
    },
    setAffected: async (conversationId, { add, remove }) => {
      await http.post(
        `/internal/nightshift/investigations/${encodeURIComponent(conversationId)}/_affected`,
        {
          body: JSON.stringify({
            ...(add?.length ? { add } : {}),
            ...(remove?.length ? { remove } : {}),
          }),
        }
      );
    },
    rejectOwner: async (service, team) => {
      await http.post(`/internal/ownership/services/${encodeURIComponent(service)}/_dismiss`, {
        body: JSON.stringify({ team }),
      });
    },
    decideHandover: async (conversationId, accept) => {
      await http.post(
        `/internal/nightshift/investigations/${encodeURIComponent(conversationId)}/_handover`,
        { body: JSON.stringify({ accept }) }
      );
    },
    listServices: async () => {
      const { services } = await http.get<{ services: ServiceRecord[] }>(
        '/internal/ownership/services'
      );
      return services.flatMap((record) => {
        const state = serviceState(record);
        return state === 'dismissed' ? [] : [{ name: record.name, state }];
      });
    },
    setServices: async (conversationId, { causal, impacted }) => {
      await http.post(
        `/internal/nightshift/investigations/${encodeURIComponent(conversationId)}/_services`,
        { body: JSON.stringify({ causal, impacted }) }
      );
    },
    addService: async (service, options) => {
      await http.post('/internal/ownership/services', {
        body: JSON.stringify({
          name: service,
          ...(options?.suggested ? { status: 'suggested' } : {}),
        }),
      });
    },
    askAgent: flyoutDeps
      ? (message) => {
          void flyoutDeps().then(({ pluginsStart }) =>
            pluginsStart.agentBuilder?.openChat({
              newConversation: true,
              agentId: NIGHTSHIFT_INVESTIGATION_AGENT_ID,
              autoSendInitialMessage: false,
              initialMessage: message,
            })
          );
        }
      : undefined,
    setServiceOwner: async (service, team) => {
      await http.put(
        `/internal/nightshift/ownership/services/${encodeURIComponent(service)}/owner`,
        {
          body: JSON.stringify({ team, status: 'confirmed' }),
        }
      );
    },
    applyOwnership: async (services) => {
      await http.post('/internal/nightshift/ownership/_apply', {
        body: JSON.stringify(services?.length ? { services } : {}),
      });
    },
    // A team name opens its team page; a service name opens its flyout over the Services list.
    getTeamUrl: (team) => application.getUrlForApp(NIGHTSHIFT_APP_ID, { path: teamPath(team) }),
    getServiceUrl: (service) =>
      application.getUrlForApp(NIGHTSHIFT_APP_ID, { path: servicePath(service) }),
  });
};
