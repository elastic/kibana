/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreStart } from '@kbn/core/public';
import type { AgenticInvestigationsPublicPluginSetup } from '@kbn/agentic-investigations-plugin/public';
import { NIGHTSHIFT_APP_ID } from '@kbn/deeplinks-observability';
import type { ListTeamsResponse } from '@kbn/nightshift-investigations-plugin/common';

/**
 * Lets the investigation flyout and cards show team names and change who owns what, using
 * Nightshift's ownership records. Plain functions over `http`: the flyout renders outside this
 * app's React tree.
 */
export const registerNightshiftTeamProvider = (
  agenticInvestigations: AgenticInvestigationsPublicPluginSetup,
  coreStart: CoreStart
): void => {
  const { http, application } = coreStart;
  agenticInvestigations.registerTeamProvider({
    listTeams: async () =>
      (await http.get<ListTeamsResponse>('/internal/nightshift/ownership/teams')).teams.map(
        ({ slug, name, services, source, aliases }) => ({
          slug,
          name,
          services: services.map((service) => service.name.trim().toLowerCase()),
          owned: services.map((service) => ({
            name: service.name.trim().toLowerCase(),
            status: service.status,
            ...(service.source ? { source: service.source } : {}),
          })),
          ...(source ? { source } : {}),
          aliases,
        })
      ),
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
    getTeamUrl: (team) =>
      application.getUrlForApp(NIGHTSHIFT_APP_ID, {
        path: `/knowledge/wiki?team=${encodeURIComponent(team)}`,
      }),
    getServiceUrl: (service) =>
      application.getUrlForApp(NIGHTSHIFT_APP_ID, {
        path: `/knowledge/wiki?service=${encodeURIComponent(service)}`,
      }),
  });
};
