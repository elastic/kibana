/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { join } from 'path';
import expect from '@kbn/expect';
import type { SavedObject, SavedObjectsImportResponse } from '@kbn/core/server';
import { ALERTING_CASES_SAVED_OBJECT_INDEX } from '@kbn/core-saved-objects-server';
import {
  CASE_OBSERVABLE_SAVED_OBJECT,
  CASE_SAVED_OBJECT,
  OBSERVABLE_TYPE_HOSTNAME,
  OBSERVABLE_TYPE_IPV4,
} from '@kbn/cases-plugin/common/constants';
import type { Case } from '@kbn/cases-plugin/common/types/domain';
import { CASES_OBSERVABLES_DELETE_TASK_TYPE } from '@kbn/cases-plugin/server/tasks/observables/constants';
import type { FtrProviderContext } from '../../../../common/ftr_provider_context';
import { superUser } from '../../../../common/lib/authentication/users';
import { getPostCaseRequest } from '../../../../common/lib/mock';
import type { ObservableToSeed } from '../../../../common/lib/api';
import {
  addObservable,
  createCase,
  deleteAllCaseItems,
  deleteCases,
  getCase,
  seedObservables,
} from '../../../../common/lib/api';

const FIRST_CREATED_AT = Date.parse('2026-11-06T09:30:00.000Z');
const DELETED_SPACE_ID = 'observables-deleted-space';
const OTHER_SPACE_ID = 'space1';
const TASK_MANAGER_INDEX = '.kibana_task_manager';
const LEGACY_EXPORT = join(
  __dirname,
  '../../../../common/fixtures/saved_object_exports/single_case_with_field_observables_model_version_7.ndjson'
);
const LEGACY_CASE_ID = 'b8b1d3b0-0b7e-11f0-9cd2-0242ac120002';

const hostnames = (prefix: string, count: number): ObservableToSeed[] =>
  Array.from({ length: count }, (_, index) => ({
    id: `${prefix}-${index + 1}`,
    typeKey: OBSERVABLE_TYPE_HOSTNAME.key,
    value: `${prefix}-${index + 1}.example.com`,
    createdAt: new Date(FIRST_CREATED_AT + index).toISOString(),
  }));

const sortedValues = ({ observables = [] }: Partial<Pick<Case, 'observables'>>): string[] =>
  observables.map(({ value }) => value).sort();

const ndjsonToObjects = (ndjson: string): Array<SavedObject<Partial<Pick<Case, 'observables'>>>> =>
  ndjson
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line));

export default ({ getService }: FtrProviderContext): void => {
  const es = getService('es');
  const retry = getService('retry');
  const spaces = getService('spaces');
  const supertest = getService('supertest');

  const countObservablesOfCase = async (caseId: string): Promise<number> => {
    const { count } = await es.count({
      index: ALERTING_CASES_SAVED_OBJECT_INDEX,
      query: {
        bool: {
          filter: [
            { term: { type: CASE_OBSERVABLE_SAVED_OBJECT } },
            {
              nested: {
                path: 'references',
                query: {
                  bool: {
                    filter: [
                      { term: { 'references.type': CASE_SAVED_OBJECT } },
                      { term: { 'references.id': caseId } },
                    ],
                  },
                },
              },
            },
          ],
        },
      },
    });
    return count;
  };

  const waitForNoObservablesOfCase = (caseId: string): Promise<void> =>
    retry.waitForWithTimeout(
      `the observables of case ${caseId} to be deleted`,
      60_000,
      async () => {
        await es.indices.refresh({ index: ALERTING_CASES_SAVED_OBJECT_INDEX });
        return (await countObservablesOfCase(caseId)) === 0;
      }
    );

  const getCaseIdsOfDeleteTasks = async (): Promise<string[]> => {
    await es.indices.refresh({ index: TASK_MANAGER_INDEX });
    const { hits } = await es.search<{ task: { params: string } }>({
      index: TASK_MANAGER_INDEX,
      size: 100,
      query: { term: { 'task.taskType': CASES_OBSERVABLES_DELETE_TASK_TYPE } },
    });
    return hits.hits.flatMap(({ _source }) =>
      _source == null ? [] : (JSON.parse(_source.task.params) as { caseIds: string[] }).caseIds
    );
  };

  /** A case with one observable in its field and two `cases-observables` objects. */
  const createCaseInBothStores = async (): Promise<Case> => {
    const theCase = await createCase(supertest, getPostCaseRequest());
    await seedObservables({ es, caseId: theCase.id, observables: hostnames('host', 2) });

    return addObservable({
      supertest,
      caseId: theCase.id,
      params: {
        observable: { typeKey: OBSERVABLE_TYPE_IPV4.key, value: '10.0.0.1', description: null },
      },
    });
  };

  const exportCases = async (): Promise<string> => {
    const { text } = await supertest
      .post('/api/saved_objects/_export')
      .set('kbn-xsrf', 'true')
      .send({ type: [CASE_SAVED_OBJECT], excludeExportDetails: true, includeReferencesDeep: true })
      .expect(200);
    return text;
  };

  const importFile = async (
    file: string | Buffer,
    query: { overwrite: true } | { createNewCopies: true }
  ): Promise<SavedObjectsImportResponse> => {
    const { body } = await supertest
      .post('/api/saved_objects/_import')
      .query(query)
      .set('kbn-xsrf', 'true')
      .attach('file', file, 'export.ndjson')
      .expect(200);
    return body;
  };

  describe('observables when cases are deleted, exported and imported', () => {
    afterEach(async () => {
      await deleteAllCaseItems(es);
    });

    describe('case delete', () => {
      it("deletes thousands of observables of the deleted cases and keeps other cases' observables", async () => {
        const [manyObservablesCase, fewObservablesCase, keptCase] = await Promise.all([
          createCase(supertest, getPostCaseRequest()),
          createCase(supertest, getPostCaseRequest()),
          createCase(supertest, getPostCaseRequest()),
        ]);
        await seedObservables({
          es,
          caseId: manyObservablesCase.id,
          observables: hostnames('many', 2_500),
        });
        await seedObservables({
          es,
          caseId: fewObservablesCase.id,
          observables: hostnames('few', 3),
        });
        await seedObservables({ es, caseId: keptCase.id, observables: hostnames('kept', 2) });

        await deleteCases({
          supertest,
          caseIDs: [manyObservablesCase.id, fewObservablesCase.id],
        });

        await waitForNoObservablesOfCase(manyObservablesCase.id);
        await waitForNoObservablesOfCase(fewObservablesCase.id);
        expect(await countObservablesOfCase(keptCase.id)).to.be(2);
      });

      it('deletes the observables of a deleted case in a non-default space', async () => {
        const auth = { user: superUser, space: OTHER_SPACE_ID };
        const [deletedCase, keptCase] = await Promise.all([
          createCase(supertest, getPostCaseRequest(), 200, auth),
          createCase(supertest, getPostCaseRequest(), 200, auth),
        ]);
        await seedObservables({
          es,
          caseId: deletedCase.id,
          observables: hostnames('other-space', 3),
          space: OTHER_SPACE_ID,
        });
        await seedObservables({
          es,
          caseId: keptCase.id,
          observables: hostnames('other-space-kept', 1),
          space: OTHER_SPACE_ID,
        });

        await deleteCases({ supertest, caseIDs: [deletedCase.id], auth });

        await waitForNoObservablesOfCase(deletedCase.id);
        expect(await countObservablesOfCase(keptCase.id)).to.be(1);
      });

      it('deletes a case that has no observables without scheduling a task', async () => {
        const theCase = await createCase(supertest, getPostCaseRequest());

        await deleteCases({ supertest, caseIDs: [theCase.id] });

        await getCase({ supertest, caseId: theCase.id, expectedHttpCode: 404 });
        expect(await getCaseIdsOfDeleteTasks()).not.to.contain(theCase.id);
      });
    });

    describe('export and import', () => {
      it('exports the cases-observables objects of a case alongside the observables in its field', async () => {
        const theCase = await createCaseInBothStores();

        const objects = ndjsonToObjects(await exportCases());

        const [exportedCase] = objects.filter(({ type }) => type === CASE_SAVED_OBJECT);
        expect(sortedValues(exportedCase.attributes)).to.eql(['10.0.0.1']);

        const exportedObservables = objects.filter(
          ({ type }) => type === CASE_OBSERVABLE_SAVED_OBJECT
        );
        expect(exportedObservables.map(({ id }) => id).sort()).to.eql(['host-1', 'host-2']);
        for (const { references } of exportedObservables) {
          expect(references).to.eql([
            { type: CASE_SAVED_OBJECT, id: theCase.id, name: `associated-${CASE_SAVED_OBJECT}` },
          ]);
        }
      });

      it('imports an export back with the observables of both stores', async () => {
        const theCase = await createCaseInBothStores();
        const exported = await exportCases();
        await deleteAllCaseItems(es);

        const { success, successCount, errors } = await importFile(Buffer.from(exported), {
          overwrite: true,
        });

        expect(errors ?? []).to.eql([]);
        expect(success).to.be(true);
        expect(successCount).to.be(ndjsonToObjects(exported).length);

        const importedCase = await getCase({ supertest, caseId: theCase.id });
        expect(sortedValues(importedCase)).to.eql([
          '10.0.0.1',
          'host-1.example.com',
          'host-2.example.com',
        ]);
        expect(importedCase.total_observables).to.be(3);
        expect(await countObservablesOfCase(theCase.id)).to.be(2);
      });

      it('moves the cases-observables objects to the new case when the import creates new copies', async () => {
        const theCase = await createCaseInBothStores();

        const { successResults = [] } = await importFile(Buffer.from(await exportCases()), {
          createNewCopies: true,
        });

        const copy = successResults.find(({ type }) => type === CASE_SAVED_OBJECT);
        const copyId = copy?.destinationId ?? '';
        expect(copyId).not.to.be('');
        expect(copyId).not.to.be(theCase.id);

        const copiedCase = await getCase({ supertest, caseId: copyId });
        expect(sortedValues(copiedCase)).to.eql([
          '10.0.0.1',
          'host-1.example.com',
          'host-2.example.com',
        ]);
        expect(await countObservablesOfCase(copyId)).to.be(2);
        expect(await countObservablesOfCase(theCase.id)).to.be(2);
      });

      it('imports a legacy export whose case holds its observables in its field only', async () => {
        const { success, errors } = await importFile(LEGACY_EXPORT, { overwrite: true });

        expect(errors ?? []).to.eql([]);
        expect(success).to.be(true);

        const importedCase = await getCase({ supertest, caseId: LEGACY_CASE_ID });
        expect(sortedValues(importedCase)).to.eql(['10.0.0.1', 'host-1.example.com']);
        expect(importedCase.total_observables).to.be(2);
        expect(await countObservablesOfCase(LEGACY_CASE_ID)).to.be(0);
      });
    });

    describe('space delete', () => {
      before(async () => {
        await spaces.create({ id: DELETED_SPACE_ID, name: DELETED_SPACE_ID, disabledFeatures: [] });
      });

      after(async () => {
        await Promise.allSettled([spaces.delete(DELETED_SPACE_ID)]);
      });

      it('deletes the observables of the cases in a deleted space and keeps the ones in other spaces', async () => {
        const deletedSpaceCase = await createCase(supertest, getPostCaseRequest(), 200, {
          user: superUser,
          space: DELETED_SPACE_ID,
        });
        await seedObservables({
          es,
          caseId: deletedSpaceCase.id,
          observables: hostnames('deleted-space', 3),
          space: DELETED_SPACE_ID,
        });
        const keptCase = await createCase(supertest, getPostCaseRequest());
        await seedObservables({ es, caseId: keptCase.id, observables: hostnames('kept', 1) });

        await spaces.delete(DELETED_SPACE_ID);

        await waitForNoObservablesOfCase(deletedSpaceCase.id);
        expect(await countObservablesOfCase(keptCase.id)).to.be(1);
      });
    });
  });
};
