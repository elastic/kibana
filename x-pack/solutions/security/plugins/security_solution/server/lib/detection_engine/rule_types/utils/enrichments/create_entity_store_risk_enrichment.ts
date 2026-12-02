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

export type EntityStoreEnrichmentType = 'host' | 'user' | 'service' | 'ai_agent';

/**
 * Fields only the telemetry branch's `when` reads. They are not identity source fields, so without
 * them a Claude Code telemetry alert never matches that branch and stamps no agent ID.
 */
const AI_AGENT_BRANCH_GATE_FIELDS = [
  'claude_code.events.session.id',
  'cursor.conversation.id',
  'event.dataset',
];

/**
 * Resolves the agent EUID from the agent fields alone, so a descendant
 * (`process.ai_agent.is_descendant: true`) resolves to the agent that spawned it. The agent
 * definition's documents filter rejects descendants, because they must not create agents.
 *
 * `ancestorUserName` is the OS user of the agent process the descendant descends from. It replaces
 * the alert's own `user.name`, which for a `sudo` child is root rather than the agent's user.
 */
export const getAiAgentEuidFromAlert = <T extends DetectionAlertLatest>(
  event: EventsForEnrichment<T>,
  ancestorUserName?: string
): string | undefined => {
  const definition = getBuiltInEntityDefinition('ai_agent');
  const { identitySourceFields } = euid.getEuidSourceFields(definition);
  const identityDoc = Object.fromEntries(
    [...identitySourceFields, ...AI_AGENT_BRANCH_GATE_FIELDS].map((field) => [
      field,
      field === 'user.name' && ancestorUserName ? ancestorUserName : getEventValue(event, field),
    ])
  );
  return euid.getEuidFromObjectForSearch(definition, identityDoc);
};

/**
 * The user ID of the account an AI agent works for, from the alert itself. A Defend alert carries the
 * account email and the tool on `process.ai_agent` (an alert from a session summary has them as
 * `ai_agent_session.requester_email` and `gen_ai.agent.name`), and the user definition makes the ID from them
 * as it does for the vendor's own documents: the tool is the namespace and the email is lower-cased.
 * An alert with no email, or from a tool whose vendor reports no account, has none.
 */
export const getAiAgentRequesterEuidFromAlert = <T extends DetectionAlertLatest>(
  event: EventsForEnrichment<T>
): string | undefined => {
  // An alert from a session summary names them on the summary's own fields.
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

const getEuidForEntityType = <T extends DetectionAlertLatest>(
  entityType: EntityStoreEnrichmentType,
  event: EventsForEnrichment<T>
): string | undefined =>
  entityType === 'ai_agent'
    ? getAiAgentEuidFromAlert(event)
    : euid.getEuidFromObjectForSearch(getBuiltInEntityDefinition(entityType), event._source);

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
 *
 * Host, user and service EUIDs are stamped whether or not the entity is in the store. Agent EUIDs
 * are stamped only for agents in the store (see {@link ALERT_ENTITY_ID}).
 */
export const createEntityStoreEnrichment = async <T extends DetectionAlertLatest>({
  name,
  entityType,
  entityStoreCrudClient,
  logger,
  events,
  enrichmentFields,
  createEnrichmentFunction,
  getEuid = (event) => getEuidForEntityType(entityType, event),
}: {
  name: string;
  entityType: EntityStoreEnrichmentType;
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

    const stampRequiresStoredEntity = entityType === 'ai_agent';

    // Compute the EUID for each event and group events by EUID. Types that don't require store
    // membership for the stamp are stamped immediately.
    const eventsMapByEuid: Record<string, Array<EventsForEnrichment<T>>> = {};
    const eventsMapById: EventsMapByEnrichments = {};
    for (const event of events) {
      const computedEuid = getEuid(event);
      if (computedEuid) {
        (eventsMapByEuid[computedEuid] ??= []).push(event);
        if (!stampRequiresStoredEntity) {
          eventsMapById[event._id] = [buildEuidStampEnrichment(computedEuid)];
        }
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
          const enrichmentFns = [
            ...(stampRequiresStoredEntity ? [buildEuidStampEnrichment(entityId)] : []),
            ...(enrichmentFn ? [enrichmentFn] : []),
          ];
          if (enrichmentFns.length === 0) return [];
          return (eventsMapByEuid[entityId] ?? []).map((event) => ({
            event,
            enrichmentFns,
          }));
        })
        .forEach(({ event, enrichmentFns }) => {
          eventsMapById[event._id] = [...(eventsMapById[event._id] ?? []), ...enrichmentFns];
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
