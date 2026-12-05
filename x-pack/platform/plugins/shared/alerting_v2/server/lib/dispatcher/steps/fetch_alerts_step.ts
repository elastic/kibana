/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { inject, injectable } from 'inversify';
import type { AlertEventSeverity } from '@kbn/alerting-v2-schemas';
import type {
  Alert,
  DispatcherStep,
  DispatcherPipelineState,
  DispatcherStepOutput,
} from '../types';
import type { AlertEpisodeStatus } from '../../../resources/datastreams/alert_events';
import type { QueryServiceContract } from '../../services/query_service/query_service';
import { QueryServiceInternalToken } from '../../services/query_service/tokens';
import { getDispatchableAlertEventsQuery } from '../queries';
import { AlertScan } from '../state';
import type { LoggerServiceContract } from '../../services/logger_service/logger_service';
import { ALERTING_LOG_CODES } from '../../errors/error_codes';
import { isEsqlSubPlanTooLargeError } from '../../errors/esql_sub_plan_too_large_error';
import { PRE_FETCH_STUCK_ADVANCE_LAG_MS } from '../constants';
import { parseDurationToMs } from '../../duration';
import { ConfigService } from '../../services/config_service/config_service';
import { buildAlertDetailsUrl } from '../alert_details_url';
import { KibanaBaseUrlToken } from '../tokens';
import {
  DispatcherTelemetryToken,
  type DispatcherTelemetryContract,
} from '../otel/dispatcher_telemetry';

interface RawAlert {
  last_event_timestamp: string;
  rule_id: string | null;
  source: string;
  space_id: string;
  group_hash: string;
  alert_id: string;
  alert_status: AlertEpisodeStatus;
  severity: AlertEventSeverity | null;
}

export const FETCH_ALERTS_STEP_NAME = 'fetch_alerts';

@injectable()
export class FetchAlertsStep implements DispatcherStep {
  public readonly name = FETCH_ALERTS_STEP_NAME;
  private readonly alertsPerTick: number;
  private readonly requestTimeoutMs: number;

  constructor(
    @inject(QueryServiceInternalToken) private readonly queryService: QueryServiceContract,
    @inject(KibanaBaseUrlToken) private readonly kibanaBaseUrl: string,
    @inject(ConfigService) configService: ConfigService,
    @inject(DispatcherTelemetryToken) private readonly telemetry: DispatcherTelemetryContract
  ) {
    this.alertsPerTick = configService.get('dispatcher.run.alerts.max');
    this.requestTimeoutMs = parseDurationToMs(configService.get('dispatcher.run.timeout'));
  }

  public async execute(
    state: Readonly<DispatcherPipelineState>,
    logger: LoggerServiceContract
  ): Promise<DispatcherStepOutput> {
    const { startedAt, eventWatermark, windowStart, windowEnd, signal } = state.input;
    const gte = windowStart.toISOString();
    const lte = windowEnd.toISOString();

    let result: RawAlert[];
    try {
      result = await this.queryService.executeQuery<RawAlert>({
        query: getDispatchableAlertEventsQuery({ gte, lte, limit: this.alertsPerTick }).query,
        // Lucene push-down is lower-bounded only. An `lte: windowEnd` here would
        // drop action docs stamped with `now` (after the settle buffer) and
        // break `last_fired` dedup. Event rows are still capped at `lte` inside
        // the ES|QL WHERE (type == "alert" AND @timestamp <= lte).
        filter: {
          range: {
            '@timestamp': { gte },
          },
        },
        abortSignal: signal,
        // The transport default (`elasticsearch.requestTimeout`, 30s) is shorter
        // than the tick deadline. A transport timeout would throw instead of
        // aborting, so a slow scan would never shrink the scan window.
        requestTimeout: this.requestTimeoutMs,
      });
    } catch (err) {
      if (isEsqlSubPlanTooLargeError(err)) {
        const lagMs = startedAt.getTime() - eventWatermark.getTime();
        logger.error({
          error: err,
          code: ALERTING_LOG_CODES.DISPATCHER_INLINE_STATS_TOO_LARGE,
          message: () =>
            `ES rejected the INLINE STATS pre-fetch query for [${gte}, ${lte}] (sub-plan too large). ` +
            `Watermark held at ${eventWatermark.toISOString()} (lag: ${lagMs}ms); the escape hatch ` +
            `force-advances on its first fire after lag exceeds ${
              PRE_FETCH_STUCK_ADVANCE_LAG_MS / 60_000
            }m.`,
        });
        return { type: 'halt', reason: 'inline_stats_too_large' };
      }
      throw err;
    }

    // Event-row `lte` makes windowEnd a provable watermark advance target:
    // the scan has a defined upper edge to advance to.
    const truncated = result.length === this.alertsPerTick;

    const alerts = parseAlerts(result, this.kibanaBaseUrl);

    if (alerts.length === 0) {
      return { type: 'halt', reason: 'no_alerts' };
    }

    if (truncated) {
      const truncationEdge = alerts[alerts.length - 1].last_event_timestamp;
      logger.warn({
        code: ALERTING_LOG_CODES.DISPATCHER_ALERT_SCAN_TRUNCATED,
        message: () =>
          `alert scan returned ${this.alertsPerTick} rows (dispatcher.run.alerts.max) for ` +
          `[${gte}, ${lte}]; the tail is deferred to the next tick and the watermark can ` +
          `advance at most to the truncation edge ${truncationEdge}.`,
      });
      this.telemetry.recordAlertScanTruncated();
    }

    return { type: 'continue', data: { scan: AlertScan.of({ alerts, truncated }) } };
  }
}

export function parseAlerts(raw: RawAlert[], kibanaBaseUrl: string): Alert[] {
  return raw.map(({ severity, ...rest }) => ({
    ...rest,
    ...(severity ? { severity } : {}),
    alert_url: buildAlertDetailsUrl({
      baseUrl: kibanaBaseUrl,
      spaceId: rest.space_id,
      alertId: rest.alert_id,
    }),
  }));
}
