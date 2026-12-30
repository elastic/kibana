/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { context as otelContext, propagation } from '@opentelemetry/api';
import type { Logger } from '@kbn/core/server';
import type { AttachmentPublicClient } from '@kbn/agent-builder-server';
import { CONVERSATION_ID_BAGGAGE_KEY } from '@kbn/inference-tracing';
import { isAttachmentNotFoundError } from '@kbn/agent-builder-common';
import type { HuntCoordinatorResponse, HuntCoordinatorResult } from '@kbn/alertzero-common';
import {
  ALERTZERO_HUNT_SWEEP_TELEMETRY_PLUGIN_ID,
  API_VERSIONS,
  HuntCoordinatorRequestBody,
  INTERNAL_API_ACCESS,
} from '@kbn/alertzero-common';
import { buildRouteValidationWithZod } from '@kbn/zod-helpers/v4';
import { randomUUID } from 'crypto';
import {
  ALERTZERO_API_PRIVILEGE_WRITE,
  HUNT_INTERNAL_ROUTE_BASE,
  buildHuntCoordinatorResultAttachmentId,
} from '../../../common/constants';
import type { HuntCoordinatorResultTerminalAttachment } from '../../../common/workers/continuous_threat_hunt/hunt_coordinator_result_attachment_schema';
import { InvalidHuntWindowError } from '../../services/watches/hunt/common/assert_hunt_window';
import type {
  HuntCoordinatorClients,
  HuntCoordinatorParams,
  HuntCoordinatorCoreResult,
} from '../../services/watches/hunt/hunt_coordinator';
import { huntCoordinator } from '../../services/watches/hunt/hunt_coordinator';
import type { HuntModels } from '../../services/watches/hunt/types';
import type { SseEntry } from '../../services/watches/hunt/common/sse_mapper';
import {
  buildSseData,
  buildUnconfirmedSseData,
} from '../../services/watches/hunt/common/sse_mapper';
import { buildImpactEntities } from '../../services/watches/hunt/common/build_impact_entities';
import { describeError, describeErrorKind } from '../../lib/describe_error';
import { resolveHuntModels } from './lib/hunt_models';
import { envelopeBase, writeRunning, writeTerminal } from './lib/hunt_coordinator_result_store';
import { huntEsClient } from './hunt_es_client';
import { resolveHuntUniverse } from './resolve_hunt_universe';
import { withAlertZeroEnabled } from '../with_alertzero_enabled';
import type { RouteDependencies } from '../register_routes';

export const HUNT_COORDINATOR_URL = `${HUNT_INTERNAL_ROUTE_BASE}/hunt_coordinator` as const;

/** Prefix of failed envelopes; the kind of error follows, and the message is logged only. */
const FAILED_MESSAGE = 'Hunt coordinator failed';

/**
 * Runs `fn` with the Investigation conversation id in the trace baggage. Inference spans copy it
 * to `gen_ai.conversation.id`, which is the only link from a hunt's model calls back to its
 * report: each root model call starts its own trace, so the route's trace id does not join them.
 */
const withConversationBaggage = <T>(conversationId: string, fn: () => T): T => {
  const ctx = otelContext.active();
  const baggage = (propagation.getBaggage(ctx) ?? propagation.createBaggage()).setEntry(
    CONVERSATION_ID_BAGGAGE_KEY,
    { value: conversationId }
  );
  return otelContext.with(propagation.setBaggage(ctx, baggage), fn);
};

/** The "Needs review" findings, built apart from `sse` so a failure here costs only them. */
const buildUnconfirmedSse = ({
  result,
  reportId,
  spaceId,
  logger,
  logMeta,
}: {
  result: HuntCoordinatorCoreResult;
  reportId: string;
  spaceId: string;
  logger: Logger;
  logMeta: string;
}): SseEntry[] => {
  try {
    return buildUnconfirmedSseData(result, reportId, { spaceId });
  } catch (err) {
    logger.warn(
      `hunt_coordinator: could not build the "Needs review" findings (${logMeta}): ${
        (err as Error).message
      }`
    );
    return [];
  }
};

// The model's reason stays on the Suspected hit finding only, out of the behaviors the hunt child hands on.
const withoutMatchReasons = (result: HuntCoordinatorResult): HuntCoordinatorResult =>
  result.tier2
    ? {
        ...result,
        tier2: {
          ...result.tier2,
          behaviors: result.tier2.behaviors.map((behavior) => {
            const validation = behavior.unlinked_match?.validation;
            if (!validation?.reason) return behavior;
            const { reason: _reason, ...kept } = validation;
            return {
              ...behavior,
              unlinked_match: { ...behavior.unlinked_match, validation: kept },
            };
          }),
        },
      }
    : result;

const MAX_LOGGED_NON_ERROR = 500;

/** A thrown non-error, named by type with what it carried, for the server log only. */
const describeNonError = (err: unknown): string => {
  if (err === undefined || err === null) {
    return describeError(err);
  }
  const detail = typeof err === 'string' ? err : JSON.stringify(err);
  return `${describeError(err)}: ${String(detail).slice(0, MAX_LOGGED_NON_ERROR)}`;
};

/** The full message for the server log, which is the one place it may go. */
const messageOf = (err: unknown): string => {
  try {
    return err instanceof Error ? err.message : describeNonError(err);
  } catch {
    return 'unreadable error';
  }
};

/** False for anything that cannot be inspected, since this runs inside the failure handler. */
const isInvalidHuntWindow = (err: unknown): boolean => {
  try {
    return err instanceof InvalidHuntWindowError;
  } catch {
    return false;
  }
};

const failedPrefix = (elapsedMs?: number): string =>
  elapsedMs === undefined
    ? FAILED_MESSAGE
    : `${FAILED_MESSAGE} after ${Number((Math.max(0, elapsedMs) / 1000).toFixed(1))}s`;

const failedMessage = (err: unknown, elapsedMs?: number): string =>
  `${failedPrefix(elapsedMs)}: ${describeErrorKind(err)}`;

/** Detached Tier 1 + Tier 2 run; writes only the hidden result attachment. */
const runHuntCoordinatorJob = async ({
  clients,
  models,
  logger,
  params,
  attachmentsClient,
  conversationId,
  attachmentId,
}: {
  clients: HuntCoordinatorClients;
  models: HuntModels;
  logger: Logger;
  params: HuntCoordinatorParams;
  attachmentsClient: AttachmentPublicClient;
  conversationId: string;
  attachmentId: string;
}): Promise<void> => {
  const { run_id: runId, report_id: reportId, spaceId } = params;
  const logMeta = (state: HuntCoordinatorResultTerminalAttachment['state']) =>
    `run_id=${runId} report_id=${reportId ?? '-'} space_id=${spaceId} state=${state}`;

  const startedAt = Date.now();

  let envelope: HuntCoordinatorResultTerminalAttachment;
  try {
    const result = await huntCoordinator(clients, models, logger, params);

    // SSE entries ride the result only on a confirmed hit for a named
    // report; the hunt child fans out over them with ai.attachment.add.
    // Use the coordinator OR (Tier 1 || Tier 2), not Tier 1 alone. The impact
    // entities come from those same entries, so a run attaches impact only
    // for what it confirmed.
    let body: HuntCoordinatorResult = result;
    if (result.has_confirmed_hit && reportId) {
      const sse = buildSseData(result, reportId, { spaceId });
      body = { ...result, sse, impacted_entities: buildImpactEntities(sse) };
    }
    if (reportId) {
      const unconfirmedSse = buildUnconfirmedSse({
        result,
        reportId,
        spaceId,
        logger,
        logMeta: logMeta('completed'),
      });
      if (unconfirmedSse.length > 0) {
        body = { ...body, unconfirmed_sse: unconfirmedSse };
      }
    }
    envelope = {
      ...envelopeBase(runId, reportId),
      state: 'completed',
      result: withoutMatchReasons(body),
    };
  } catch (err) {
    // InvalidHuntWindowError is safe to surface; everything else names its kind only.
    const message = isInvalidHuntWindow(err)
      ? (err as InvalidHuntWindowError).message
      : failedMessage(err, Date.now() - startedAt);
    logger.error(`hunt_coordinator: pipeline failed (${logMeta('failed')}): ${messageOf(err)}`);
    envelope = { ...envelopeBase(runId, reportId), state: 'failed', error: { message } };
  }

  try {
    await writeTerminal({ client: attachmentsClient, conversationId, attachmentId, envelope });
    if (envelope.state === 'completed') {
      logger.info(`hunt_coordinator: result written (${logMeta('completed')})`);
    }
  } catch (err) {
    if (isAttachmentNotFoundError(err)) {
      // The child deletes the attachment once its poll gives up, so a run that outlives
      // that window has nowhere left to write; the child already reported it unfinished.
      logger.warn(
        `hunt_coordinator: result attachment ${attachmentId} is gone, the hunt child gave up before the run finished (${logMeta(
          envelope.state
        )})`
      );
      return;
    }
    if (envelope.state === 'failed') {
      // Nothing smaller to fall back to; the child polls out its window and reports the run
      // unfinished.
      logger.error(
        `hunt_coordinator: could not write the failed envelope to ${attachmentId} (${logMeta(
          'failed'
        )}): ${messageOf(err)}`
      );
      return;
    }
    // The attachment type validates the whole result on every update, so a result outside the
    // HuntCoordinatorResult schema (a bound, an enum) is the likely cause.
    logger.error(
      `hunt_coordinator: could not write the completed result to ${attachmentId} (${logMeta(
        'completed'
      )}), likely a HuntCoordinatorResult validation failure: ${messageOf(err)}`
    );
    // Best effort: a failed envelope lets the child stop on its next read instead of polling out
    // its window for a result that will never arrive.
    try {
      await writeTerminal({
        client: attachmentsClient,
        conversationId,
        attachmentId,
        envelope: {
          ...envelopeBase(runId, reportId),
          state: 'failed',
          error: {
            message: `${failedPrefix(Date.now() - startedAt)}: the result could not be stored (${describeErrorKind(err)})`,
          },
        },
      });
    } catch (fallbackErr) {
      logger.error(
        `hunt_coordinator: could not write the failed envelope to ${attachmentId} either (${logMeta(
          'failed'
        )}): ${messageOf(fallbackErr)}`
      );
    }
  }
};

/**
 * Starts Tier 1 + optional Tier 2 and returns immediately with
 * `{ run_id, state: 'running', result_attachment_id }`. The pipeline updates that
 * hidden attachment; the hunt child polls it. Pre-detach failures are 500 with a
 * message that names only the kind of error. Feedback stays with the child (`completed_successfully`).
 * Blocked scope is a completed envelope with `status: 'blocked'`, not a 409.
 */
export const registerHuntCoordinatorRoute = ({
  router,
  logger,
  getSpaceId,
  getClusterClient,
  isCpsEnabled,
  getHuntServices,
  getAgentBuilderAttachments,
}: RouteDependencies): void => {
  router.versioned
    .post({
      path: HUNT_COORDINATOR_URL,
      access: INTERNAL_API_ACCESS,
      security: {
        authz: {
          // Tier 2 spends LLM tokens and can execute LLM-generated ES|QL as the caller.
          requiredPrivileges: [ALERTZERO_API_PRIVILEGE_WRITE],
        },
      },
      summary: 'Start the two-tier hunt coordinator for a report',
    })
    .addVersion(
      {
        version: API_VERSIONS.internal.v1,
        validate: {
          request: {
            body: buildRouteValidationWithZod(HuntCoordinatorRequestBody),
          },
        },
      },
      withAlertZeroEnabled(async (context, request, response) => {
        try {
          const core = await context.core;
          const spaceId = getSpaceId(request);
          // Telemetry, alerts, and ES|QL run as the calling user, with the space's
          // project routing, so their index privileges apply. The reports index is
          // plugin-owned and hidden, and Kibana feature privileges grant no
          // Elasticsearch privileges on it, so it is read with the internal user and
          // scoped by the explicit space filter.
          const esClient = huntEsClient({ getClusterClient, request });
          const reportsEsClient = core.elasticsearch.client.asInternalUser;
          const {
            getInference,
            getSearchInferenceEndpoints,
            isMatchValidationEnabled,
            mitreDataClient,
          } = getHuntServices();

          const { patterns: indexPatterns, policySkipped } = await resolveHuntUniverse(
            context,
            logger,
            isCpsEnabled()
          );

          const {
            conversation_id: conversationId,
            report_id,
            text,
            iocs,
            techniques,
            time_range,
            size,
            max_assets,
            llm_confidence_threshold,
            tier2_when,
            max_tier2_sample_events,
            trigger,
            run_id,
          } = request.body;

          // One model per tier, resolved independently: a tier with no usable endpoint is
          // absent from `models` and only its consumers degrade (see `HuntModels`). A missing
          // connector is the ordinary outcome, not an error, so it never fails the request.
          // They are resolved regardless of `tier2_when`, since resolving a connector spends
          // no tokens. Tier 2 itself is still gated on `tier2_when` inside the coordinator,
          // so a `never` run stays `never`.
          const { models, failures } = await resolveHuntModels({
            inference: getInference(),
            searchInferenceEndpoints: getSearchInferenceEndpoints(),
            request,
            uiSettingsClient: core.uiSettings.client,
            telemetryPluginId: ALERTZERO_HUNT_SWEEP_TELEMETRY_PLUGIN_ID,
            logger,
          });
          for (const failure of failures) {
            // A missing connector is the ordinary outcome, but a resolution that threw is a
            // fault, and at debug it would be invisible in production.
            const log =
              failure.reason === 'resolution_error'
                ? logger.warn.bind(logger)
                : logger.debug.bind(logger);
            log(
              `hunt_coordinator: ${failure.tier} model unavailable, its consumers will degrade — ${failure.message}`
            );
          }

          // The Worker fan-out supplies a run id so one sweep's children share it,
          // which is what the packaging barrier and conclusion dedupe key off. Only
          // mint one when the caller has no sweep to tie the run to.
          const runId = run_id ?? randomUUID();
          const attachmentId = buildHuntCoordinatorResultAttachmentId(runId);

          const attachmentsClient = await getAgentBuilderAttachments().getScopedClient({
            request,
          });
          await writeRunning({
            client: attachmentsClient,
            conversationId,
            attachmentId,
            runId,
            reportId: report_id,
            logger,
          });

          void withConversationBaggage(conversationId, () =>
            runHuntCoordinatorJob({
              clients: { esClient, reportsEsClient, mitreDataClient },
              models,
              logger,
              params: {
                report_id,
                spaceId,
                text,
                iocs,
                techniques,
                time_range,
                size,
                max_assets,
                llm_confidence_threshold,
                tier2_when,
                max_tier2_sample_events,
                trigger,
                indexPatterns,
                policySkippedPatterns: policySkipped,
                crossProjectSearch: isCpsEnabled(),
                run_id: runId,
                validateMatches: isMatchValidationEnabled(),
              },
              attachmentsClient,
              conversationId,
              attachmentId,
            })
          );

          const body: HuntCoordinatorResponse = {
            run_id: runId,
            state: 'running',
            result_attachment_id: attachmentId,
          };
          return response.ok({ body });
        } catch (err) {
          logger.error(`hunt_coordinator route failed: ${messageOf(err)}`);
          return response.customError({
            statusCode: 500,
            body: { message: failedMessage(err) },
          });
        }
      })
    );
};
