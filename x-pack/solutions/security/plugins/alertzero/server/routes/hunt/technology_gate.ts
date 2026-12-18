/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { randomUUID } from 'crypto';
import { isConversationNotFoundError } from '@kbn/agent-builder-common';
import type { TechnologyGateResponse } from '@kbn/alertzero-common';
import {
  ALERTZERO_HUNT_SWEEP_TELEMETRY_PLUGIN_ID,
  ALERTZERO_HUNT_TECHNOLOGY_GATE_SETTING_ID,
  API_VERSIONS,
  INTERNAL_API_ACCESS,
  TechnologyGateRequestBody,
} from '@kbn/alertzero-common';
import { buildRouteValidationWithZod } from '@kbn/zod-helpers/v4';
import { ALERTZERO_API_PRIVILEGE_WRITE, TECHNOLOGY_GATE_URL } from '../../../common/constants';
import { evaluateTechnologyGate } from '../../services/watches/hunt/common/evaluate_technology_gate';
import { buildHuntInvestigationConversationId } from '../../services/watches/hunt/common/hunt_investigation_id';
import { buildNoDataGapDetail } from '../../services/watches/hunt/common/no_data_gap_detail';
import { isReportVisibleToSpace } from '../../services/watches/hunt/common/report_visibility';
import { writeTechnologyGateStamp } from '../../services/watches/hunt/common/write_hunt_evidence';
import type { RouteDependencies } from '../register_routes';
import { withAlertZeroEnabled } from '../with_alertzero_enabled';
import { resolveHuntModels } from './lib/hunt_models';
import { huntEsClient } from './hunt_es_client';
import { resolveHuntUniverse } from './resolve_hunt_universe';

export { TECHNOLOGY_GATE_URL };

/** How long the search and the model call may run before the route gives up and says `unknown`. */
export const TECHNOLOGY_GATE_PIPELINE_DEADLINE_MS = 45_000;

const MAX_CHECKED_ENTRIES = 20;
const MAX_TEXT_CHARS = 500;
const MAX_LABEL_CHARS = 200;

// Control characters have no place in a label or a note that is stored and shown.
const isControlCharacter = (char: string): boolean => {
  const code = char.charCodeAt(0);
  return code < 32 || (code >= 127 && code <= 159);
};

const clean = (value: string, maxChars: number): string =>
  Array.from(value, (char) => (isControlCharacter(char) ? ' ' : char))
    .join('')
    .slice(0, maxChars);

const unknown = (why: string): TechnologyGateResponse => ({
  outcome: 'unknown',
  why: clean(why, MAX_TEXT_CHARS),
});

/**
 * Decides, before a Hunt Watch Investigation exists, whether this environment holds any data for the
 * technology a report is about, and stamps the report when it does not. Only a positive "no data"
 * skips the hunt: every error, a deadline, a manual trigger, an existing Investigation and a
 * switched-off setting answer `unknown`, which the workflow reads as "hunt as before". The stamp is
 * written as the internal user, which reaches every space, so the report must be visible in the
 * request's space first. `trigger` comes from the body: a caller with the write privilege could
 * send `scheduled` and retire a never-hunted report, which `write_hunt_evidence` already allows.
 */
export const registerTechnologyGateRoute = ({
  router,
  logger,
  getSpaceId,
  getClusterClient,
  isCpsEnabled,
  getHuntServices,
  getAgentBuilderConversations,
}: RouteDependencies): void => {
  router.versioned
    .post({
      path: TECHNOLOGY_GATE_URL,
      access: INTERNAL_API_ACCESS,
      security: {
        authz: {
          // It writes the report's evidence stamp and can spend model tokens.
          requiredPrivileges: [ALERTZERO_API_PRIVILEGE_WRITE],
        },
      },
      summary: 'Decide whether a report technology has data in this environment',
    })
    .addVersion(
      {
        version: API_VERSIONS.internal.v1,
        validate: {
          request: {
            body: buildRouteValidationWithZod(TechnologyGateRequestBody),
          },
        },
      },
      withAlertZeroEnabled(async (context, request, response) => {
        const { report_id: reportId, trigger, tier2_when: tier2When = 'always' } = request.body;
        const answer = (body: TechnologyGateResponse, reasonCode: string) => {
          logger.info(`technology_gate: ${body.outcome} (${reasonCode})`);
          return response.ok({ body });
        };
        const abort = new AbortController();
        const deadline = setTimeout(() => abort.abort(), TECHNOLOGY_GATE_PIPELINE_DEADLINE_MS);
        const clientGone = request.events.aborted$.subscribe(() => abort.abort());
        try {
          const core = await context.core;

          // The switch comes first: off, or unreadable, nothing else runs.
          let enabled = false;
          try {
            enabled =
              (await core.uiSettings.client.get<boolean>(
                ALERTZERO_HUNT_TECHNOLOGY_GATE_SETTING_ID
              )) === true;
          } catch (err) {
            logger.warn(`technology_gate: could not read its setting: ${(err as Error).message}`);
          }
          if (!enabled) {
            return answer(
              unknown('the technology check is off or its setting could not be read'),
              'setting_off'
            );
          }

          const spaceId = getSpaceId(request);
          const reportsEsClient = core.elasticsearch.client.asInternalUser;
          const visible = await isReportVisibleToSpace(reportsEsClient, { spaceId, reportId });
          if (!visible) {
            return response.notFound({ body: { message: `Report ${reportId} not found` } });
          }
          if (trigger === 'manual') return answer(unknown('manual run'), 'manual_run');

          // A report that already has an Investigation is being worked: never take it away.
          const conversations = await getAgentBuilderConversations().getScopedClient({ request });
          try {
            await conversations.get(buildHuntInvestigationConversationId({ spaceId, reportId }));
            return answer(
              unknown('the report already has an Investigation'),
              'investigation_exists'
            );
          } catch (err) {
            if (!isConversationNotFoundError(err)) {
              logger.warn(
                `technology_gate: could not look for an Investigation: ${(err as Error).message}`
              );
              return answer(
                unknown('the existing Investigation could not be checked'),
                'investigation_check_failed'
              );
            }
          }

          const { getInference, getSearchInferenceEndpoints } = getHuntServices();
          const { patterns: indexPatterns, policySkipped } = await resolveHuntUniverse(
            context,
            logger,
            isCpsEnabled()
          );
          const { models } = await resolveHuntModels({
            inference: getInference(),
            searchInferenceEndpoints: getSearchInferenceEndpoints(),
            request,
            uiSettingsClient: core.uiSettings.client,
            telemetryPluginId: ALERTZERO_HUNT_SWEEP_TELEMETRY_PLUGIN_ID,
            logger,
          });

          const decision = await evaluateTechnologyGate(
            {
              esClient: huntEsClient({ getClusterClient, request }),
              reportsEsClient,
              models,
              logger,
              spaceId,
              indexPatterns,
              policySkippedPatterns: policySkipped,
              crossProjectSearch: isCpsEnabled(),
            },
            { reportId, trigger, tier2When },
            { signal: abort.signal }
          );
          if (decision.outcome === 'unknown') return answer(unknown(decision.why), 'not_decided');
          if (decision.outcome === 'applicable') {
            return answer({ outcome: 'applicable' }, 'applicable');
          }

          // The stamp is the last thing that happens, and not after the deadline: a late stamp
          // could land after the Worker already opened an Investigation for the report.
          if (abort.signal.aborted) return answer(unknown('the deadline passed'), 'deadline');
          const technology = clean(decision.technology, MAX_LABEL_CHARS);
          const checked = decision.checked
            .slice(0, MAX_CHECKED_ENTRIES)
            .map((entry) => clean(entry, MAX_TEXT_CHARS));
          logger.debug(`technology_gate: no data for ${technology}: ${checked.join('; ')}`);
          const { recorded } = await writeTechnologyGateStamp(
            reportsEsClient,
            {
              spaceId,
              reportId,
              runId: randomUUID(),
              skipDetail: buildNoDataGapDetail(technology, checked),
            },
            logger
          );
          if (!recorded)
            return answer(unknown('the report was already settled'), 'already_settled');
          return answer({ outcome: 'no_data', technology, checked }, 'no_data');
        } catch (err) {
          // Anything unexpected, including a failed stamp, means "hunt as before".
          logger.warn(`technology_gate route failed: ${(err as Error).message}`);
          return response.ok({ body: unknown('the decision could not be completed') });
        } finally {
          clearTimeout(deadline);
          clientGone.unsubscribe();
        }
      })
    );
};
