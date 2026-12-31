/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DetectionSignal } from '../../../common/detection_signal';
import type { EngineEvent, EventStore, EventVersion, StoredEvent } from '../events/event_store';
import type { DetectionSignalStore } from '../signals/signal_store';
import type { TriagePublication } from './triage_queue_store';

/** How a decision changed its event: `opened` is the episode's first write, `changed` a later one. */
export type EventWrite = 'opened' | 'changed';

function reconcileEvent({
  existing,
  event,
  version,
  readingId,
  groupHash,
}: {
  existing?: StoredEvent;
  event: EngineEvent;
  version?: EventVersion;
  readingId: string;
  groupHash: string;
}): { event: EngineEvent; version?: EventVersion } | undefined {
  if (!existing) {
    return { event, version };
  }
  const { event: latest, version: latestVersion } = existing;
  if (latest.last_reading_id === readingId) {
    return undefined;
  }
  if (
    latestVersion.seqNo === version?.seqNo &&
    latestVersion.primaryTerm === version?.primaryTerm
  ) {
    return { event, version };
  }

  // Keep the new episode and its narrative if another tick advanced the event.
  if (latest.episode.id !== event.episode.id || latest.status === 'inactive') {
    return undefined;
  }
  const intended = event.members.find((member) => member.group_hash === groupHash);
  if (!intended) {
    return undefined;
  }
  const current = latest.members.find((member) => member.group_hash === groupHash);
  const newest = current && current.last_seen >= intended.last_seen ? current : intended;
  return {
    version: latestVersion,
    event: {
      ...latest,
      last_reading_id: readingId,
      members: [
        ...latest.members.filter((member) => member.group_hash !== groupHash),
        {
          ...newest,
          first_seen: Math.min(current?.first_seen ?? intended.first_seen, intended.first_seen),
          peak_value: Math.max(current?.peak_value ?? intended.peak_value, intended.peak_value),
        },
      ],
    },
  };
}

/**
 * The persistence half of triage: writes what one saved decision says, the event change and then
 * the final detection signal. It never reads or moves the queue, which `publishTriageQueue` owns.
 * Replaying a decision is safe: an event already carrying this reading is left alone, and the
 * signal store reuses an earlier write. Returns false when the run stopped before both were done.
 */
export async function persistTriageDecision({
  spaceId,
  readingId,
  reading,
  decision,
  resuming,
  abortSignal,
  events,
  detectionSignals,
  onEventSaved,
}: {
  spaceId: string;
  readingId: string;
  /** The queued detection signal this decision was made for. */
  reading: DetectionSignal;
  decision: TriagePublication;
  /** The decision was saved by an earlier attempt, so its writes may already have landed. */
  resuming: boolean;
  abortSignal: AbortSignal;
  events: Pick<EventStore, 'readById' | 'write'>;
  detectionSignals: Pick<DetectionSignalStore, 'publish'>;
  /** Called as soon as the event is known, before the signal is published. */
  onEventSaved: (params: { saved: StoredEvent; write?: EventWrite }) => void;
}): Promise<boolean> {
  const { triage, event, version } = decision;
  if (event) {
    const existing = resuming ? await events.readById(spaceId, event.event_id) : undefined;
    if (abortSignal.aborted) {
      return false;
    }
    const change = reconcileEvent({
      existing,
      event,
      version,
      readingId,
      groupHash: reading.group_hash,
    });
    const saved = change
      ? { event: change.event, version: await events.write(change.event, change.version) }
      : existing;
    if (saved) {
      onEventSaved({
        saved,
        ...(change && {
          write: triage?.outcome === 'new_event' && !existing ? 'opened' : 'changed',
        }),
      });
    }
  }
  if (abortSignal.aborted) {
    return false;
  }
  if (triage) {
    await detectionSignals.publish({
      detectionSignal: { ...reading, data: { ...reading.data, triage } },
      readingId,
      recovering: resuming,
    });
  }
  return true;
}
