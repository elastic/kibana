/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ALERTING_CASES_SAVED_OBJECT_INDEX } from '@kbn/core-saved-objects-server';
import {
  CASE_SAVED_OBJECT,
  OBSERVABLE_TYPE_HOSTNAME,
  OBSERVABLE_TYPE_IPV4,
} from '@kbn/cases-plugin/common/constants';
import type { ObservablePost } from '@kbn/cases-plugin/common/types/api';
import type { Observable } from '@kbn/cases-plugin/common/types/domain';
import { UserActionTypes } from '@kbn/cases-plugin/common/types/domain';
import type { CasePersistedAttributes } from '@kbn/cases-plugin/server/common/types/case';
import type { FtrProviderContext } from '../../../../common/ftr_provider_context';
import type { ObservableToSeed } from '../../../../common/lib/api';
import {
  addObservableRequest,
  findCaseUserActions,
  getSOFromKibanaIndex,
  seedObservables,
} from '../../../../common/lib/api';

export const FIELD_IP = '10.0.0.1';
export const TYPE_IP = '10.0.0.2';
export const LEGACY_LIMIT = 50;
export const fieldIp: Observable = {
  id: 'legacy-ip',
  typeKey: OBSERVABLE_TYPE_IPV4.key,
  value: FIELD_IP,
  description: null,
  createdAt: '2025-01-01T00:00:00.000Z',
  updatedAt: null,
};

export const ipValues = (observables: Observable[]) => observables.map(({ value }) => value).sort();
export const ipPost = (value: string, description: string | null = null): ObservablePost => ({
  typeKey: OBSERVABLE_TYPE_IPV4.key,
  value,
  description,
});
export const typeIp = (caseId: string, value = TYPE_IP): ObservableToSeed => ({
  id: `${caseId}-type-ip`,
  typeKey: OBSERVABLE_TYPE_IPV4.key,
  value,
  createdAt: '2025-01-02T00:00:00.000Z',
});
export const limitMessage = (limit: number) => `Max ${limit} observables per case is allowed.`;
export const hostnames = (caseId: string, count: number): ObservableToSeed[] =>
  Array.from({ length: count }, (_, i) => ({
    id: `${caseId}-seed-${i}`,
    typeKey: OBSERVABLE_TYPE_HOSTNAME.key,
    value: `host-${i}.example.com`,
    createdAt: new Date(Date.UTC(2025, 0, 1) + i).toISOString(),
  }));

export const observableWriteFixtures = (getService: FtrProviderContext['getService']) => {
  const es = getService('es');
  const supertest = getService('supertest');

  const postIp = (caseId: string, value: string) =>
    addObservableRequest({
      supertest,
      caseId,
      params: { observable: { typeKey: OBSERVABLE_TYPE_IPV4.key, value, description: null } },
    });

  const getStoredCase = async (caseId: string) => {
    const { body } = await getSOFromKibanaIndex({ es, soType: CASE_SAVED_OBJECT, soId: caseId });
    const attributes: CasePersistedAttributes = body._source?.[CASE_SAVED_OBJECT];
    return { field: attributes.observables ?? [], total: attributes.total_observables };
  };

  // Model data already present at startup, without using the configured writer or creating user actions.
  const seedStoredObservables = async (
    caseId: string,
    { field = [], type = [] }: { field?: Observable[]; type?: ObservableToSeed[] }
  ) => {
    if (type.length) await seedObservables({ es, caseId, observables: type });
    await es.update({
      index: ALERTING_CASES_SAVED_OBJECT_INDEX,
      id: `${CASE_SAVED_OBJECT}:${caseId}`,
      doc: {
        [CASE_SAVED_OBJECT]: { observables: field, total_observables: field.length + type.length },
      },
      refresh: true,
    });
  };

  const getAddCounts = async (caseId: string) => {
    const { userActions } = await findCaseUserActions({ supertest, caseID: caseId });
    return userActions.flatMap((action) =>
      action.type === UserActionTypes.observables && action.payload.observables.actionType === 'add'
        ? [action.payload.observables.count]
        : []
    );
  };

  return { postIp, getStoredCase, seedStoredObservables, getAddCounts };
};
