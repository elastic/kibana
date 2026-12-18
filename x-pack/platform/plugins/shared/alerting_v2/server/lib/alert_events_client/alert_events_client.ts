/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createHash } from 'crypto';
import { v4 as uuidv4 } from 'uuid';
import Boom from '@hapi/boom';
import { inject, injectable } from 'inversify';
import { createSignalEventInternalDataSchema } from '@kbn/alerting-v2-schemas';
import type {
  AlertEventSeverity,
  CreateAlertEventData,
  CreateAlertEventResponse,
  CreateSignalEventData,
  CreateSignalEventResponse,
} from '@kbn/alerting-v2-schemas';
import { ALERT_EVENTS_DATA_STREAM } from '@kbn/alerting-v2-constants';
import {
  alertEventStatus,
  alertEpisodeStatus,
  alertEventType,
  ALERT_EVENTS_RESOURCE_KEY,
  type AlertEpisodeStatus,
  type AlertEventDocument,
} from '../../resources/datastreams/alert_events';
import { ALERTING_LOG_CODES } from '../errors/error_codes';
import {
  AlertStatusChangedEventPublisher,
  type AlertStatusChangedEventPublisherContract,
} from '../events/alert_status_changed_event_publisher/alert_status_changed_event_publisher';
import {
  LoggerServiceToken,
  type LoggerServiceContract,
} from '../services/logger_service/logger_service';
import {
  ResourceManager,
  type ResourceManagerContract,
} from '../services/resource_service/resource_manager';
import { assertResourcesReady } from '../services/resource_service/assert_resources_ready';
import type { QueryServiceContract } from '../services/query_service/query_service';
import { QueryServiceInternalToken } from '../services/query_service/tokens';
import type { StorageServiceContract } from '../services/storage_service/storage_service';
import { StorageServiceInternalToken } from '../services/storage_service/tokens';
import { RequestSpaceIdToken } from '../services/spaces_service/tokens';

const ALERT_EVENTS_CLIENT_RESOURCE_KEYS = [ALERT_EVENTS_RESOURCE_KEY] as const;

function sha256(value: string) {
  return createHash('sha256').update(value).digest('hex');
}

/** Path format: dotted keys, e.g. `monitor_id`, `labels.env`. */
export function getValueByDottedPath(obj: unknown, path: string): unknown {
  if (!path) return undefined;
  let cur: unknown = obj;
  for (const part of path.split('.')) {
    if (cur == null || typeof cur !== 'object' || Array.isArray(cur)) {
      return undefined;
    }
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

/**
 * Computes `group_hash` in priority order:
 *   1. Explicit `fingerprint`
 *   2. `fingerprint_fields` — keys/paths resolved only under `data` (missing → "")
 *   3. `rule_id` (Create Alert's schema guarantees one of the three)
 *   4. Neither of the above, which only a signal can send: one series per source
 *
 * Always includes `spaceId` and `source` so series keys cannot collide across spaces or sources.
 */
export function getGroupHash(
  event: Pick<CreateAlertEventData, 'source' | 'fingerprint' | 'fingerprint_fields' | 'data'> & {
    rule_id?: string;
  },
  spaceId: string
): string {
  const { source } = event;

  if (event.fingerprint) {
    return sha256(`${spaceId}:${source}:${event.fingerprint}`);
  }

  if (event.fingerprint_fields?.length) {
    const data = event.data ?? {};
    // Encode as [[field, value], ...] pairs so field names or values containing
    // the delimiter character cannot produce hash collisions across different inputs.
    const pairs = event.fingerprint_fields.map((field) => {
      const value = getValueByDottedPath(data, field);
      return [field, value == null ? '' : String(value)];
    });
    return sha256(`${spaceId}:${source}:${JSON.stringify(pairs)}`);
  }

  if (event.rule_id) {
    return sha256(`${spaceId}:${source}:${event.rule_id}`);
  }

  return sha256(`${spaceId}:${source}`);
}

interface ResolvedEpisode {
  readonly episodeId: string;
  /** Last status of the series, or `null` when it has none yet. */
  readonly previousStatus: AlertEpisodeStatus | null;
  /** The event is older than the latest event of its series, so it arrived out of order. */
  readonly isLate: boolean;
}

@injectable()
export class AlertEventsClient {
  private readonly logger: LoggerServiceContract;

  constructor(
    @inject(StorageServiceInternalToken) private readonly storageService: StorageServiceContract,
    @inject(QueryServiceInternalToken) private readonly queryService: QueryServiceContract,
    @inject(RequestSpaceIdToken) private readonly spaceId: string,
    @inject(ResourceManager) private readonly resourceManager: ResourceManagerContract,
    @inject(AlertStatusChangedEventPublisher)
    private readonly alertStatusChangedPublisher: AlertStatusChangedEventPublisherContract,
    @inject(LoggerServiceToken) loggerService: LoggerServiceContract
  ) {
    this.logger = loggerService.forSubsystem('events');
  }

  public async createAlertEvent(
    event: CreateAlertEventData,
    { abortSignal }: { abortSignal?: AbortSignal } = {}
  ): Promise<CreateAlertEventResponse> {
    await this.ensureResourcesReady(abortSignal);

    const { source } = event;
    const groupHash = getGroupHash(event, this.spaceId);

    const episodeStatus = event.alert_status ?? alertEpisodeStatus.active;
    const { episodeId, previousStatus, isLate } = await this.resolveEpisode(
      groupHash,
      episodeStatus,
      event.timestamp,
      abortSignal
    );

    const status =
      episodeStatus === alertEpisodeStatus.inactive ||
      episodeStatus === alertEpisodeStatus.recovering
        ? alertEventStatus.recovered
        : alertEventStatus.breached;

    const statusCount =
      episodeStatus === alertEpisodeStatus.pending ||
      episodeStatus === alertEpisodeStatus.recovering
        ? 1
        : undefined;

    // No `rule` object — no backing rule saved object. A caller-supplied timestamp is
    // honored as `@timestamp`; otherwise ES sets it at ingest.
    const doc: AlertEventDocument = {
      ...(event.timestamp != null ? { '@timestamp': event.timestamp } : {}),
      scheduled_timestamp: event.timestamp ?? new Date().toISOString(),
      group_hash: groupHash,
      data: event.data ?? {},
      status,
      source,
      type: alertEventType.alert,
      alert: {
        id: episodeId,
        status: episodeStatus,
        ...(statusCount != null ? { status_count: statusCount } : {}),
      },
      space_id: this.spaceId,
      ...(event.severity != null ? { severity: event.severity } : {}),
      ...(event.routing != null && event.routing.tags.length > 0
        ? { routing: { tags: event.routing.tags } }
        : {}),
    };

    // `refresh: 'wait_for'` ensures the written doc is visible to the next
    // resolveEpisode query when events for the same series arrive back-to-back.
    const { errors } = await this.storageService.bulkIndexDocs({
      index: ALERT_EVENTS_DATA_STREAM,
      docs: [doc],
      refresh: 'wait_for',
    });

    if (errors.length > 0) {
      const first = errors[0];
      throw Boom.badData(`Failed to persist alert event: ${first.message}`, {
        code: first.code,
        details: first.details,
      });
    }

    // Same as the rule executor: only a genuine status change fires the trigger. A late event
    // does not change the current status of the series.
    if (!isLate && previousStatus !== episodeStatus) {
      await this.publishAlertStatusChange({
        source,
        groupHash,
        episodeId,
        status: episodeStatus,
        previousStatus,
        // An inactive alert reports no severity, even when the writer sent one.
        severity: episodeStatus === alertEpisodeStatus.inactive ? null : (event.severity ?? null),
      });
    }

    return {
      group_hash: groupHash,
      alert_id: episodeId,
    };
  }

  /**
   * Stores an observation-only `signal` event. A signal has no lifecycle, so there is no
   * episode lookup, no `alert` object and no status change publish. It is stored as
   * `breached` unless the caller sends a `status`, and `type: 'signal'` keeps it away from
   * the dispatcher.
   */
  public async createSignalEvent(
    event: CreateSignalEventData,
    { abortSignal }: { abortSignal?: AbortSignal } = {}
  ): Promise<CreateSignalEventResponse> {
    await this.ensureResourcesReady(abortSignal);

    // Validate here as well as in the workflow step, so direct callers of the client
    // cannot store a lifecycle status or a rule id. Any source is accepted, because only the
    // workflow step, the external surface, reserves the `elastic` prefix.
    const validation = createSignalEventInternalDataSchema.safeParse(event);
    if (!validation.success) {
      throw Boom.badRequest(`Invalid signal event: ${validation.error.message}`);
    }

    const groupHash = getGroupHash(event, this.spaceId);

    const doc: AlertEventDocument = {
      ...(event.timestamp != null ? { '@timestamp': event.timestamp } : {}),
      scheduled_timestamp: event.timestamp ?? new Date().toISOString(),
      group_hash: groupHash,
      data: event.data ?? {},
      status: event.status ?? alertEventStatus.breached,
      source: event.source,
      type: alertEventType.signal,
      space_id: this.spaceId,
      ...(event.severity != null ? { severity: event.severity } : {}),
    };

    // No `refresh: 'wait_for'` as in Create Alert: that is there so the next episode lookup
    // sees the write, and a signal has no lookup.
    const { errors } = await this.storageService.bulkIndexDocs({
      index: ALERT_EVENTS_DATA_STREAM,
      docs: [doc],
    });

    if (errors.length > 0) {
      const first = errors[0];
      throw Boom.badData(`Failed to persist signal event: ${first.message}`, {
        code: first.code,
        details: first.details,
      });
    }

    return { group_hash: groupHash };
  }

  /**
   * The doc may omit `@timestamp`, so the ingest pipeline must be in place before writing.
   * Initialization can take minutes, so only a caller that can stop the wait, by passing a
   * signal, waits for it; any other caller fails at once.
   */
  private async ensureResourcesReady(abortSignal: AbortSignal | undefined): Promise<void> {
    if (!abortSignal) {
      assertResourcesReady(this.resourceManager, ALERT_EVENTS_CLIENT_RESOURCE_KEYS);
      return;
    }

    await this.resourceManager.waitForResources(ALERT_EVENTS_CLIENT_RESOURCE_KEYS, {
      signal: abortSignal,
    });
  }

  /**
   * Publishes the status change of a stored alert event. The write already
   * succeeded, so a failure here is logged rather than thrown.
   */
  private async publishAlertStatusChange({
    source,
    groupHash,
    episodeId,
    status,
    previousStatus,
    severity,
  }: {
    source: string;
    groupHash: string;
    episodeId: string;
    status: AlertEpisodeStatus;
    previousStatus: AlertEpisodeStatus | null;
    severity: AlertEventSeverity | null;
  }): Promise<void> {
    try {
      await this.alertStatusChangedPublisher.publishAlertStatusChanges([
        {
          spaceId: this.spaceId,
          source,
          alert: { id: episodeId, groupHash, status, previousStatus, severity },
          rule: null,
          execution: null,
        },
      ]);
    } catch (error) {
      this.logger.warn({
        message: 'Failed to publish alert status change',
        error,
        code: ALERTING_LOG_CODES.EVENTS_ALERT_STATUS_CHANGED_PUBLISH_FAILED,
        labels: { space_id: this.spaceId, group_hash: groupHash, alert_id: episodeId },
      });
    }
  }

  private async resolveEpisode(
    groupHash: string,
    nextStatus: AlertEpisodeStatus,
    timestamp: string | undefined,
    abortSignal?: AbortSignal
  ): Promise<ResolvedEpisode> {
    const rows = await this.queryService.executeQuery<{
      last_episode_id: string;
      last_episode_status: AlertEpisodeStatus;
      last_timestamp: string;
    }>({
      query: `FROM ${ALERT_EVENTS_DATA_STREAM}
          | WHERE type == "alert" AND group_hash == "${groupHash}" AND alert.status IS NOT NULL
          | STATS last_episode_id = LAST(alert.id, @timestamp),
                  last_episode_status = LAST(alert.status, @timestamp),
                  last_timestamp = MAX(@timestamp)
            BY group_hash
          | KEEP last_episode_id, last_episode_status, last_timestamp
          | LIMIT 1`,
      abortSignal,
    });

    const [row] = rows;
    const previousStatus = row?.last_episode_status ?? null;

    if (!row?.last_episode_id) {
      return { episodeId: uuidv4(), previousStatus, isLate: false };
    }

    // A caller-supplied timestamp older than the latest event of the series means the event
    // arrived out of order. It joins the latest episode instead of opening a new lifecycle, so
    // an active event that arrives after the recovery does not leave a second, active episode.
    const isLate =
      timestamp != null &&
      row.last_timestamp != null &&
      Date.parse(timestamp) < Date.parse(row.last_timestamp);
    if (isLate) {
      return { episodeId: row.last_episode_id, previousStatus, isLate };
    }

    const isNewLifecycle =
      previousStatus === alertEpisodeStatus.inactive && nextStatus !== alertEpisodeStatus.inactive;

    return { episodeId: isNewLifecycle ? uuidv4() : row.last_episode_id, previousStatus, isLate };
  }
}
