/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import expect from '@kbn/expect';
import { MAX_OBSERVABLES_PER_CASE, OBSERVABLE_TYPE_IPV4 } from '@kbn/cases-plugin/common/constants';
import type { FtrProviderContext } from '../../../../common/ftr_provider_context';
import { getPostCaseRequest } from '../../../../common/lib/mock';
import {
  addObservable,
  createCase,
  deleteCases,
  getCase,
  seedObservables,
  updateCase,
  deleteAllCaseItems,
  getAuthWithSuperUser,
} from '../../../../common/lib/api';
import {
  getAnalyticsCase,
  resetV2,
  waitForAnalyticsCase,
  waitForAnalyticsCaseUpdate,
} from './helpers';

/**
 * End-to-end coverage of the fire-and-forget write path:
 *
 *     cases SO mutation → CasesService hook
 *       → CasesAnalyticsV2Writer → .cases
 *
 * Tests assert the analytics doc appears, reflects updates, and is
 * removed on delete — unit tests can't cover ES index semantics,
 * doc refresh timing, or the strict mapping accepting the doc shape.
 */
export default ({ getService }: FtrProviderContext): void => {
  const supertest = getService('supertest');
  const supertestWithoutAuth = getService('supertestWithoutAuth');
  const es = getService('es');
  const auth = getAuthWithSuperUser();

  describe('writer ES round-trip', () => {
    afterEach(async () => {
      // Clean SOs first, then reset the analytics surface —
      // reset's follow-up reconciliation has nothing to find that
      // way.
      await deleteAllCaseItems(es);
      await resetV2(supertest);
    });

    it('createCase → analytics doc lands in .cases with the correct shape', async () => {
      const created = await createCase(supertestWithoutAuth, getPostCaseRequest(), 200, auth);

      await waitForAnalyticsCase(es, created.id);
      const doc = await getAnalyticsCase(es, created.id);

      expect(doc.case.id).to.eql(created.id);
      expect(doc.case.title).to.eql(created.title);
      // Doc-builder converts numeric SO enums to human strings.
      expect(doc.case.status).to.eql('open');
      expect(doc.case.severity).to.eql('low');
      // `getAuthWithSuperUser()` defaults to `space1` → case lives in
      // space1 → analytics doc inherits that namespace (non-default
      // propagation). Top-level singular `space_id` (implicit-privileges
      // DLS convention; cases are space-isolated).
      expect(doc.space_id).to.eql('space1');
    });

    it('updateCase → analytics doc is upserted (single doc, latest values)', async () => {
      const created = await createCase(supertestWithoutAuth, getPostCaseRequest(), 200, auth);
      await waitForAnalyticsCase(es, created.id);

      await updateCase({
        supertest: supertestWithoutAuth,
        params: {
          cases: [{ id: created.id, version: created.version, title: 'updated title' }],
        },
        auth,
      });

      await waitForAnalyticsCaseUpdate(
        es,
        created.id,
        (source) => source.case.title === 'updated title'
      );

      // Confirm it's still a single doc, not two — the writer
      // upserts on the same `_id`.
      await es.indices.refresh({ index: '.cases' });
      const countResult = await es.count({ index: '.cases', q: `case.id:"${created.id}"` });
      expect(countResult.count).to.eql(1);
    });

    it('mirrors the case response preview from both stores but keeps the stored total', async () => {
      const created = await createCase(supertestWithoutAuth, getPostCaseRequest(), 200, auth);
      const caseId = created.id;
      await waitForAnalyticsCase(es, caseId);
      const typeKey = OBSERVABLE_TYPE_IPV4.key;
      const standalone = Array.from({ length: MAX_OBSERVABLES_PER_CASE }, (_, i) => ({
        id: `analytics-${i}`,
        typeKey,
        value: `10.0.1.${i}`,
        createdAt: new Date(Date.UTC(2026, 0, 1) - i).toISOString(),
      }));
      const seedArgs = { es, caseId, owner: created.owner, space: 'space1' };
      await seedObservables({ ...seedArgs, observables: standalone.slice(0, 1) });
      await addObservable({
        supertest: supertestWithoutAuth,
        caseId,
        auth,
        params: { observable: { typeKey, value: '10.0.0.1', description: null } },
      });
      await waitForAnalyticsCaseUpdate(es, caseId, (doc) => doc.case.total_observables === 2);
      // The API stored 2. Seeding more objects changes the preview but not that counter.
      await seedObservables({ ...seedArgs, observables: standalone.slice(1) });

      const response = await getCase({ supertest: supertestWithoutAuth, caseId, auth });
      expect(response.total_observables).to.be(MAX_OBSERVABLES_PER_CASE + 1);
      expect(response.observables).to.have.length(MAX_OBSERVABLES_PER_CASE);
      const expectedPreview = { [typeKey]: response.observables.map(({ value }) => value) };
      const title = 'case with a mixed observable preview';
      await updateCase({
        supertest: supertestWithoutAuth,
        params: { cases: [{ id: caseId, version: response.version, title }] },
        auth,
      });
      await waitForAnalyticsCaseUpdate(es, caseId, (doc) => doc.case.title === title);
      const live = await getAnalyticsCase(es, caseId);
      expect(live.case.observables).to.eql(expectedPreview);
      expect(live.case.total_observables).to.be(2);

      await resetV2(supertest);
      await waitForAnalyticsCase(es, caseId);
      const rebuilt = await getAnalyticsCase(es, caseId);
      expect(rebuilt.case.observables).to.eql(expectedPreview);
      expect(rebuilt.case.total_observables).to.be(2);
    });

    it('keeps objects of another space or owner that reference the case out of the preview', async () => {
      const typeKey = OBSERVABLE_TYPE_IPV4.key;
      const caseA = await createCase(supertestWithoutAuth, getPostCaseRequest(), 200, auth);
      const defaultSpaceAuth = getAuthWithSuperUser(null);
      const caseB = await createCase(
        supertestWithoutAuth,
        getPostCaseRequest(),
        200,
        defaultSpaceAuth
      );
      await waitForAnalyticsCase(es, caseA.id);
      await waitForAnalyticsCase(es, caseB.id);
      const seed = (caseId: string, space: string, owner: string, id: string, value: string) =>
        seedObservables({
          es,
          caseId,
          owner,
          space,
          observables: [{ id, typeKey, value, createdAt: '2026-01-01T00:00:00.000Z' }],
        });
      await seed(caseA.id, 'space1', caseA.owner, 'own-a', '10.0.2.1');
      await seed(caseA.id, 'default', caseA.owner, 'other-space', '10.0.2.2');
      await seed(caseA.id, 'space1', 'observabilityFixture', 'other-owner', '10.0.2.3');
      await seed(caseB.id, 'default', caseB.owner, 'own-b', '10.0.2.4');

      const title = 'case referenced from another space and owner';
      await updateCase({
        supertest: supertestWithoutAuth,
        params: { cases: [{ id: caseA.id, version: caseA.version, title }] },
        auth,
      });
      await waitForAnalyticsCaseUpdate(es, caseA.id, (doc) => doc.case.title === title);
      expect((await getAnalyticsCase(es, caseA.id)).case.observables).to.eql({
        [typeKey]: ['10.0.2.1'],
      });

      // The reset reads both cases in one preview search across both spaces.
      await resetV2(supertest);
      await waitForAnalyticsCase(es, caseA.id);
      await waitForAnalyticsCase(es, caseB.id);
      expect((await getAnalyticsCase(es, caseA.id)).case.observables).to.eql({
        [typeKey]: ['10.0.2.1'],
      });
      expect((await getAnalyticsCase(es, caseB.id)).case.observables).to.eql({
        [typeKey]: ['10.0.2.4'],
      });
    });

    it('deleteCase → analytics doc removed', async () => {
      const created = await createCase(supertestWithoutAuth, getPostCaseRequest(), 200, auth);
      await waitForAnalyticsCase(es, created.id);

      // `deleteCases` threads `auth.space` through `getSpaceUrlPrefix`
      // — a raw `/api/cases` DELETE would 404 (case lives in space1).
      await deleteCases({
        supertest: supertestWithoutAuth,
        caseIDs: [created.id],
        auth,
      });

      await waitForAnalyticsCase(es, created.id, { expect: 'absent' });
    });

    it('deleteCase succeeds when the analytics doc is already gone (writer 404 swallow)', async () => {
      // Models the out-of-band drop scenario (writer missed a create,
      // or `.cases` was wiped between create and delete). The case
      // SO is still present, so the API must return 204; the writer
      // fires, hits 404 on `.cases`, and swallows it. The 404-swallow
      // itself is covered by writer/writer.test.ts ('treats per-item
      // 404s as no-ops'); this is the end-to-end wiring check.
      const created = await createCase(supertestWithoutAuth, getPostCaseRequest(), 200, auth);
      await waitForAnalyticsCase(es, created.id);

      await es.delete({ index: '.cases', id: created.id });
      await waitForAnalyticsCase(es, created.id, { expect: 'absent' });

      await deleteCases({
        supertest: supertestWithoutAuth,
        caseIDs: [created.id],
        auth,
      });

      // Still absent — the swallowed 404 didn't resurrect the doc.
      await waitForAnalyticsCase(es, created.id, { expect: 'absent' });
    });
  });
};
