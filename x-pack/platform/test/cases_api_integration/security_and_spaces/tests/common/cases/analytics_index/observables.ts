/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import expect from '@kbn/expect';
import { ALERTING_CASES_SAVED_OBJECT_INDEX } from '@kbn/core-saved-objects-server';
import {
  CASE_OBSERVABLE_SAVED_OBJECT,
  CASE_SAVED_OBJECT,
  OBSERVABILITY_OWNER,
  OBSERVABLE_TYPE_HOSTNAME,
  OBSERVABLE_TYPE_IPV4,
  SECURITY_SOLUTION_OWNER,
} from '@kbn/cases-plugin/common/constants';
import { getIndicesForSpaceId } from '@kbn/cases-plugin/server/cases_analytics';
import type { FtrProviderContext } from '../../../../../common/ftr_provider_context';
import {
  createCase,
  deleteAllCaseItems,
  deleteAllCaseAnalyticsItems,
  seedObservables,
} from '../../../../../common/lib/api';
import {
  runCAISynchronizationTask,
  runCasesBackfillTask,
  runSchedulerTask,
} from '../../../../../common/lib/api/analytics';
import { getPostCaseRequest } from '../../../../../common/lib/mock';

export default ({ getService }: FtrProviderContext): void => {
  const es = getService('es');
  const supertest = getService('supertest');
  const retry = getService('retry');

  describe('legacy analytics observables', () => {
    after(async () => {
      await deleteAllCaseItems(es);
      await deleteAllCaseAnalyticsItems(es);
    });

    it('backfills both stores and synchronizes standalone edits and removal for an old case', async () => {
      const { id: caseId } = await createCase(
        supertest,
        getPostCaseRequest({ owner: SECURITY_SOLUTION_OWNER })
      );
      const id = `${CASE_SAVED_OBJECT}:${caseId}`;
      const old = '2020-01-01T00:00:00.000Z';
      const embedded = { type: OBSERVABLE_TYPE_IPV4.key, value: '192.0.2.1', label: 'Legacy IP' };
      // Imported case data can predate the sync lookback and have an independently stored total.
      const storedTotal = 7;
      await es.update({
        index: ALERTING_CASES_SAVED_OBJECT_INDEX,
        id,
        doc: {
          created_at: old,
          updated_at: old,
          cases: {
            created_at: old,
            updated_at: old,
            total_observables: storedTotal,
            observables: [
              {
                id: 'embedded',
                typeKey: embedded.type,
                value: embedded.value,
                label: embedded.label,
                description: 'not an analytics field',
                createdAt: old,
                updatedAt: null,
              },
            ],
          },
        },
        refresh: true,
      });

      const child = {
        id: `child-${caseId}`,
        typeKey: OBSERVABLE_TYPE_HOSTNAME.key,
        value: 'original.example',
        description: 'not an analytics field',
        createdAt: old,
      };
      const seedArgs = { es, caseId, owner: SECURITY_SOLUTION_OWNER };
      await Promise.all([
        seedObservables({
          ...seedArgs,
          observables: [
            child,
            {
              ...child,
              id: `unrelated-${caseId}`,
              caseId: `other-${caseId}`,
              value: 'other-case.example',
            },
          ],
        }),
        seedObservables({
          ...seedArgs,
          space: 'space1',
          observables: [{ ...child, id: `space-${caseId}`, value: 'other-space.example' }],
        }),
        seedObservables({
          ...seedArgs,
          owner: OBSERVABILITY_OWNER,
          observables: [{ ...child, id: `owner-${caseId}`, value: 'other-owner.example' }],
        }),
      ]);

      const checkProjection = async (value?: string) => {
        const { hits } = await es.search({
          index: '.internal.cases.securitysolution-default',
          query: { ids: { values: [id] } },
          _source_includes: ['observables', 'total_observables', 'updated_at'],
          docvalue_fields: ['observables.value', 'total_observables'],
        });
        const [hit] = hits.hits;
        const observables = [
          embedded,
          ...(value ? [{ type: child.typeKey, value, label: null }] : []),
        ];
        expect(hit?._source).to.eql({
          observables,
          total_observables: storedTotal,
          updated_at: old,
        });
        expect(hit.fields?.['observables.value']).to.eql(
          observables.map((item) => item.value).sort()
        );
        expect(hit.fields?.total_observables).to.eql([storedTotal]);
      };

      await runSchedulerTask(supertest);
      // The scheduler creates all four v1 indices per owner before it can schedule synchronization.
      await retry.try(
        async () => {
          expect(await es.indices.exists({ index: getIndicesForSpaceId('default') })).to.be(true);
        },
        { retryDelay: 1000 }
      );
      await runCasesBackfillTask(supertest);
      await retry.try(() => checkProjection(child.value), { retryDelay: 1000 });

      const checkAfterSync = async (value?: string) => {
        await runCAISynchronizationTask({ supertest, es, retry });
        await retry.try(() => checkProjection(value), { retryDelay: 1000 });
      };
      const childId = `${CASE_OBSERVABLE_SAVED_OBJECT}:${child.id}`;
      const now = new Date().toISOString();
      const edited = 'edited.example';
      await es.update({
        index: ALERTING_CASES_SAVED_OBJECT_INDEX,
        id: childId,
        doc: {
          updated_at: now,
          [CASE_OBSERVABLE_SAVED_OBJECT]: { updated_at: now, value: edited },
        },
        refresh: true,
      });
      await checkAfterSync(edited);

      // A child can be removed before its parent total is patched. No case activity has changed.
      await es.delete({ index: ALERTING_CASES_SAVED_OBJECT_INDEX, id: childId, refresh: true });
      await checkAfterSync();
    });
  });
};
