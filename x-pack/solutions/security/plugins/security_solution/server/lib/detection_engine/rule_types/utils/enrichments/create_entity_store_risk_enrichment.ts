/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { chunk, cloneDeep } from 'lodash';
import { euid, getBuiltInEntityDefinition } from '@kbn/entity-store/common/euid_helpers';
import { VENDOR_ACCOUNT_NAMESPACES } from '@kbn/entity-store/common/domain/definitions/user_entity_constants';
import type { EntityStoreCRUDClient } from '@kbn/entity-store/server';
import { ALERT_ENTITY_ID } from '../../../../../../common/field_maps/field_names';
import type { DetectionAlertLatest } from '../../../../../../common/api/detection_engine/model/alerts';
import type {
  CreateV2EnrichmentFunction,
  EnrichmentFunction,
  EventsForEnrichment,
  EventsMapByEnrichments,
} from './types';
import type { IRuleExecutionLogForExecutors } from '../../../rule_monitoring';
import { getEventValue } from './utils/events';

const CHUNK_SIZE = 1000;

/**
 * Persists the EUID that was already computed to resolve this entity, so consumers don't have to
 * re-derive it from the alert's identity fields at query time.
 *
 * Appends rather than overwrites: an alert can resolve to several entity types, and the risk and
 * asset-criticality enrichments both run for each type, so this may be applied more than once for
 * the same alert. Enrichment functions are reduced over the event in sequence, so each call sees
 * what earlier ones wrote.
 *
 * `kibana.alert.*` fields are stored under their literal dotted key rather than nested (see
 * `buildAlert`), so this assigns the key directly instead of going through a path-based set.
 */
const buildEuidStampEnrichment =
  (entityId: string): EnrichmentFunction =>
  (event) => {
    const existing = event._source[ALERT_ENTITY_ID];
    const euids = Array.isArray(existing) ? existing : [];
    if (euids.includes(entityId)) {
      return event;
    }

    const newEvent = cloneDeep(event);
    newEvent._source[ALERT_ENTITY_ID] = [...euids, entityId];
    return newEvent;
  };

interface ListEntitiesForEuidChunkOpts {
  euids: string[];
  entityStoreCrudClient: EntityStoreCRUDClient;
  enrichmentFields: string[];
}
const listEntitiesForEuidChunk = async ({
  euids,
  entityStoreCrudClient,
  enrichmentFields,
}: ListEntitiesForEuidChunkOpts) => {
  try {
    return await entityStoreCrudClient.listEntities({
      filter: { terms: { 'entity.id': euids } },
      size: euids.length,
      fields: ['entity.id', ...enrichmentFields],
    });
  } catch (e) {
    // Swallow errors from the entity store and return an empty result, since enrichment failure shouldn't block the rule execution. The enrichment will simply be skipped for all events in this chunk.
    return { entities: [], fields: [] };
  }
};
/**
 * The user ID of the account an AI tool's user works with, from the alert itself. A Defend alert carries the
 * account email and the tool on `process.ai_agent` (an alert from a session summary has them as
 * `ai_agent_session.requester_email` and `gen_ai.agent.name`), and the user definition makes the ID from them
 * as it does for the vendor's own documents: the tool is the namespace and the email is as the source spelt it.
 * An alert with no email, or from a tool whose vendor reports no account, has none.
 */
export const getAiAgentRequesterEuidFromAlert = <T extends DetectionAlertLatest>(
  event: EventsForEnrichment<T>
): string | undefined => {
  const tool =
    getEventValue(event, 'process.ai_agent.name') ?? getEventValue(event, 'gen_ai.agent.name');
  const email =
    getEventValue(event, 'process.ai_agent.email') ??
    getEventValue(event, 'ai_agent_session.requester_email');
  if (!email || !tool || !(VENDOR_ACCOUNT_NAMESPACES as readonly string[]).includes(tool)) {
    return undefined;
  }
  return euid.getEuidFromObjectForSearch(getBuiltInEntityDefinition('user'), {
    event: { module: tool },
    user: { email },
  });
};

/**
 * Enriches alert events with data from the entity store V2, using the EUID translation
 * layer to identify entities. Queries via the entity store's `listEntities` API with a
 * KQL terms filter on `entity.id`, so all entity-store authorisation and index routing
 * is handled by the client rather than the raw ES client.
 *
 * For each event the EUID is computed in-memory from the event source (e.g.
 * `host.name` → `host:<value>`), the entity store is queried by `entity.id`,
 * and `createEnrichmentFunction` is called with the matching document's fields
 * (in dot-notation `{ 'entity.risk.calculated_level': [value], … }` format) to
 * produce the per-event mutation.
 */
export const createEntityStoreEnrichment = async <T extends DetectionAlertLatest>({
  name,
  entityType,
  entityStoreCrudClient,
  logger,
  events,
  enrichmentFields,
  createEnrichmentFunction,
  getEuid = (event) =>
    euid.getEuidFromObjectForSearch(getBuiltInEntityDefinition(entityType), event._source),
}: {
  name: string;
  entityType: 'host' | 'user' | 'service';
  entityStoreCrudClient: EntityStoreCRUDClient;
  logger: IRuleExecutionLogForExecutors;
  events: Array<EventsForEnrichment<T>>;
  enrichmentFields: string[];
  createEnrichmentFunction: CreateV2EnrichmentFunction;
  /** Overrides how each event's EUID is derived for this entity type. */
  getEuid?: (event: EventsForEnrichment<T>) => string | undefined;
}): Promise<EventsMapByEnrichments> => {
  try {
    logger.debug(`Enrichment ${name}: started`);

    // Compute the EUID for each event and group events by EUID. Stamp all events with a derivable
    // EUID immediately — store membership is not required for the stamp.
    const eventsMapByEuid: Record<string, Array<EventsForEnrichment<T>>> = {};
    const eventsMapById: EventsMapByEnrichments = {};
    for (const event of events) {
      const computedEuid = getEuid(event);
      if (computedEuid) {
        (eventsMapByEuid[computedEuid] ??= []).push(event);
        eventsMapById[event._id] = [buildEuidStampEnrichment(computedEuid)];
      }
    }

    const euids = Object.keys(eventsMapByEuid);
    if (euids.length === 0) {
      logger.debug(`Enrichment ${name}: no events with ${entityType} EUID`);
      return {};
    }

    for (const euidChunk of chunk(euids, CHUNK_SIZE)) {
      const chunkResults = await listEntitiesForEuidChunk({
        euids: euidChunk,
        entityStoreCrudClient,
        enrichmentFields,
      });

      const enrichableEntities: Array<{ entityId: string; fields: Record<string, unknown[]> }> =
        chunkResults.entities.flatMap((entity, i) => {
          const entityId = entity?.entity?.id;
          if (!entityId) return [];
          return [{ entityId, fields: chunkResults.fields?.[i] ?? {} }];
        });

      enrichableEntities
        .flatMap(({ entityId, fields }) => {
          const enrichmentFn = createEnrichmentFunction(fields);
          if (!enrichmentFn) return [];
          return (eventsMapByEuid[entityId] ?? []).map((event) => ({
            event,
            enrichmentFn,
          }));
        })
        .forEach(({ event, enrichmentFn }) => {
          eventsMapById[event._id] = [...(eventsMapById[event._id] ?? []), enrichmentFn];
        });
    }

    logger.debug(
      `Enrichment ${name}: return ${Object.keys(eventsMapById).length} events ready to be enriched`
    );
    return eventsMapById;
  } catch (error) {
    logger.info(`Enrichment ${name} failed: ${error}`);
    return {};
  }
};
