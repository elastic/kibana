/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * The corpus records as entities, with the EUIDs the store gives them. Browser-safe: the loader and
 * the prototype pages both use it, each passing its own EUID function.
 */

import type { FaceliftIdentity, FaceliftRawRecord } from './corpus';
import { IDENTITIES, IDENTITY_BY_ID, RAW_RECORDS, primaryRecordForIdentity } from './corpus';

export type StoreEntityType = 'user' | 'host' | 'service';
type Doc = Record<string, unknown>;

/** Computes the EUID the store derives from an entity's identity fields. */
export type GetEuid = (type: StoreEntityType, doc: Doc) => string | undefined;

/** `entity.source` and user namespace per corpus source label. */
export const SOURCE_TOKEN: Record<string, string> = {
  AD: 'active_directory',
  Okta: 'okta',
  Workday: 'workday',
  'Entra ID': 'entra_id',
  Endpoint: 'endpoint',
  CrowdStrike: 'crowdstrike',
  Network: 'network',
};

/** `event.module` that makes the store derive the same user namespace from an alert. */
const USER_EVENT_MODULE: Record<string, string> = {
  AD: 'entityanalytics_ad',
  Okta: 'okta',
  Workday: 'workday',
  'Entra ID': 'entityanalytics_entra_id',
};

const stripDomain = (name: string) => name.replace(/^.*\\/, '');

export const identityFieldsFor = (record: FaceliftRawRecord): Doc => {
  const type = record.entityType as StoreEntityType;
  if (type === 'host') {
    return { host: { id: record.entityId, name: record.name, domain: record.domain } };
  }
  if (type === 'service') {
    return { service: { name: record.name } };
  }
  switch (record.source) {
    case 'AD':
      return {
        user: { name: stripDomain(record.name), domain: record.domain, id: record.entityId },
      };
    case 'Workday':
      return { user: { name: record.name.replace(/ \(\d+\)$/, ''), id: record.entityId } };
    default:
      return {
        user: { name: record.name.split('@')[0], email: record.name, id: record.entityId },
      };
  }
};

/** The store derives a user's namespace from `event.module`; other modules pass through as-is. */
const eventModuleFor = (record: FaceliftRawRecord): string =>
  USER_EVENT_MODULE[record.source] ?? SOURCE_TOKEN[record.source] ?? record.source.toLowerCase();

export const eventFieldsFor = (record: FaceliftRawRecord): Doc =>
  record.entityType === 'user' ? { event: { module: eventModuleFor(record) } } : {};

export interface CorpusEntity {
  record: FaceliftRawRecord;
  type: StoreEntityType;
  entityId: string;
  /** The group this record belongs to, if any. */
  identity?: FaceliftIdentity;
  /** True for the group's main entity: it holds the group's (resolution) risk. */
  isMain: boolean;
  /** The main entity's id, on the group's other records. */
  resolvedTo?: string;
}

export const buildCorpusEntitiesWith = (getEuid: GetEuid): CorpusEntity[] => {
  const entityIdFor = (record: FaceliftRawRecord): string => {
    const type = record.entityType as StoreEntityType;
    const euid = getEuid(type, { ...identityFieldsFor(record), ...eventFieldsFor(record) });
    return euid ?? `${type}:${record.entityId}`;
  };
  const mainRecordIds = new Map(
    IDENTITIES.map((identity) => [identity.id, primaryRecordForIdentity(identity.id)?.id])
  );
  const entityIds = new Map(RAW_RECORDS.map((record) => [record.id, entityIdFor(record)]));
  return RAW_RECORDS.map((record) => {
    const identity = record.resolvedTo ? IDENTITY_BY_ID[record.resolvedTo] : undefined;
    const mainRecordId = identity ? mainRecordIds.get(identity.id) : undefined;
    const isMain = mainRecordId === record.id;
    return {
      record,
      type: record.entityType as StoreEntityType,
      entityId: entityIds.get(record.id) as string,
      identity,
      isMain,
      resolvedTo: identity && !isMain && mainRecordId ? entityIds.get(mainRecordId) : undefined,
    };
  });
};
