/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Cookie } from 'tough-cookie';

import expect from '@kbn/expect';

import type { FtrProviderContext } from '../../../../functional/ftr_provider_context';
import { login } from '../access_control_apis/utils/helpers';

// Mirrors the type registered by the access control test plugin.
const TYPE = 'access_rules_test_type';
const PASSWORD = 'changeme';
const ALLOWED_USER = 'access_rules_allowed';
const DENIED_USER = 'access_rules_denied';
const PRIVATE_ID = 'access-rules-private';
const PUBLIC_IDS = ['access-rules-public-1', 'access-rules-public-2'];
const MISSING_ID = 'access-rules-does-not-exist';

interface ExportedLine {
  type?: string;
  id?: string;
  exportedCount?: number;
}

export default function ({ getService }: FtrProviderContext) {
  const es = getService('es');
  const supertest = getService('supertest');
  const supertestWithoutAuth = getService('supertestWithoutAuth');

  describe('saved object type access rules', () => {
    let allowed: { cookie: Cookie; profileUid: string };
    let denied: { cookie: Cookie; profileUid: string };

    const as = (user: { cookie: Cookie }) => user.cookie.cookieString();

    const seed = async () => {
      await supertest
        .post('/access_rules_test/internal/_seed')
        .set('kbn-xsrf', 'true')
        .send({
          objects: [
            {
              id: PRIVATE_ID,
              title: 'private',
              private: true,
              assignees: [allowed.profileUid],
            },
            ...PUBLIC_IDS.map((id) => ({ id, title: id, private: false, assignees: [] })),
          ],
        })
        .expect(200);
    };

    const getInternal = async (id: string) =>
      (await supertest.get(`/access_rules_test/internal/${id}`).expect(200)).body;

    const managementFind = (user: { cookie: Cookie }) =>
      supertestWithoutAuth
        .get('/api/kibana/management/saved_objects/_find')
        .query({ type: TYPE, perPage: 50 })
        .set('cookie', as(user))
        .expect(200);

    const exportByType = async (user: { cookie: Cookie }): Promise<ExportedLine[]> => {
      const { text }: { text: string } = await supertestWithoutAuth
        .post('/api/saved_objects/_export')
        .set('kbn-xsrf', 'true')
        .set('cookie', as(user))
        .send({ type: [TYPE] })
        .expect(200);
      return text
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line) as ExportedLine);
    };

    before(async () => {
      for (const username of [ALLOWED_USER, DENIED_USER]) {
        await es.security.putUser({
          username,
          password: PASSWORD,
          // only the Saved Objects Management feature, in all spaces
          roles: ['kibana_savedobjects_editor'],
          refresh: 'wait_for',
        });
      }
      allowed = await login(supertestWithoutAuth, ALLOWED_USER, PASSWORD);
      denied = await login(supertestWithoutAuth, DENIED_USER, PASSWORD);
      expect(allowed.profileUid).to.be.ok();
      expect(denied.profileUid).to.be.ok();
    });

    beforeEach(seed);

    after(async () => {
      await es.deleteByQuery({
        // the default saved objects index, which holds this type
        index: '.kibana',
        query: { term: { type: TYPE } },
        refresh: true,
      });
      for (const username of [ALLOWED_USER, DENIED_USER]) {
        await es.security.deleteUser({ username });
      }
    });

    describe('user with Saved Objects Management privileges not allowed by the rule', () => {
      it('management _find omits the object and reports the filtered total', async () => {
        const { body } = await managementFind(denied);

        const ids = body.saved_objects.map(({ id }: { id: string }) => id).sort();
        expect(ids).to.eql([...PUBLIC_IDS].sort());
        expect(body.total).to.be(PUBLIC_IDS.length);
      });

      it('management _bulk_get reports the object as not found', async () => {
        const { body } = await supertestWithoutAuth
          .post('/api/kibana/management/saved_objects/_bulk_get')
          .set('kbn-xsrf', 'true')
          .set('cookie', as(denied))
          .send([
            { type: TYPE, id: PRIVATE_ID },
            { type: TYPE, id: PUBLIC_IDS[0] },
          ])
          .expect(200);

        expect(body[0].error.statusCode).to.be(404);
        expect(body[0].attributes).to.be(undefined);
        expect(body[1].error).to.be(undefined);
      });

      it('export by type omits the object', async () => {
        const lines = await exportByType(denied);

        const ids = lines.filter(({ type }) => type === TYPE).map(({ id }) => id);
        expect(ids.sort()).to.eql([...PUBLIC_IDS].sort());
        expect(lines[lines.length - 1].exportedCount).to.be(PUBLIC_IDS.length);
      });

      it('export by id reports the object exactly like one that does not exist', async () => {
        const exportById = (id: string) =>
          supertestWithoutAuth
            .post('/api/saved_objects/_export')
            .set('kbn-xsrf', 'true')
            .set('cookie', as(denied))
            .send({ objects: [{ type: TYPE, id }] })
            .expect(400);

        const { body: deniedBody } = await exportById(PRIVATE_ID);
        const { body: missingBody } = await exportById(MISSING_ID);

        expect(deniedBody.message).to.be(missingBody.message);
        expect(deniedBody.attributes.objects).to.eql([
          {
            ...missingBody.attributes.objects[0],
            id: PRIVATE_ID,
            error: {
              ...missingBody.attributes.objects[0].error,
              message: `Saved object [${TYPE}/${PRIVATE_ID}] not found`,
            },
          },
        ]);
        expect(deniedBody.attributes.objects[0].error.statusCode).to.be(404);
      });

      it('update is denied as not found and the object is unchanged', async () => {
        await supertestWithoutAuth
          .put(`/api/saved_objects/${TYPE}/${PRIVATE_ID}`)
          .set('kbn-xsrf', 'true')
          .set('cookie', as(denied))
          .send({ attributes: { private: false } })
          .expect(404);

        expect((await getInternal(PRIVATE_ID)).attributes.private).to.be(true);
      });

      it('delete is denied as not found, and bulk delete reports it as not found', async () => {
        await supertestWithoutAuth
          .delete(`/api/saved_objects/${TYPE}/${PRIVATE_ID}`)
          .set('kbn-xsrf', 'true')
          .set('cookie', as(denied))
          .expect(404);

        const { body: statuses } = await supertestWithoutAuth
          .post('/internal/kibana/management/saved_objects/_bulk_delete')
          .set('kbn-xsrf', 'true')
          .set('x-elastic-internal-origin', 'kibana')
          .set('cookie', as(denied))
          .send([{ type: TYPE, id: PRIVATE_ID }])
          .expect(200);
        expect(statuses[0].success).to.be(false);
        expect(statuses[0].error.statusCode).to.be(404);

        expect((await getInternal(PRIVATE_ID)).id).to.be(PRIVATE_ID);
      });

      it('import with overwrite is denied and the object is unchanged', async () => {
        const ndjson = JSON.stringify({
          type: TYPE,
          id: PRIVATE_ID,
          attributes: { title: 'hijacked', private: false, assignees: [] },
          references: [],
        });

        const { body } = await supertestWithoutAuth
          .post('/api/saved_objects/_import?overwrite=true')
          .set('kbn-xsrf', 'true')
          .set('cookie', as(denied))
          .attach('file', Buffer.from(ndjson, 'utf8'), 'export.ndjson')
          .expect(200);

        expect(body.success).to.be(false);
        expect(body.successCount).to.be(0);
        expect(body.errors[0].id).to.be(PRIVATE_ID);

        const stored = await getInternal(PRIVATE_ID);
        expect(stored.attributes.title).to.be('private');
        expect(stored.attributes.private).to.be(true);
      });
    });

    describe('user allowed by the rule', () => {
      it('management _find includes the object and its total', async () => {
        const { body } = await managementFind(allowed);

        expect(body.saved_objects.map(({ id }: { id: string }) => id)).to.contain(PRIVATE_ID);
        expect(body.total).to.be(PUBLIC_IDS.length + 1);
      });

      it('export by type includes the object', async () => {
        const lines = await exportByType(allowed);

        expect(lines.map(({ id }) => id)).to.contain(PRIVATE_ID);
      });

      it('can update the object', async () => {
        await supertestWithoutAuth
          .put(`/api/saved_objects/${TYPE}/${PRIVATE_ID}`)
          .set('kbn-xsrf', 'true')
          .set('cookie', as(allowed))
          .send({ attributes: { title: 'renamed' } })
          .expect(200);

        expect((await getInternal(PRIVATE_ID)).attributes.title).to.be('renamed');
      });
    });

    describe('internal client', () => {
      it('is not subject to access rules', async () => {
        const { body } = await supertest.get('/access_rules_test/internal/_find').expect(200);

        expect(body.saved_objects.map(({ id }: { id: string }) => id)).to.contain(PRIVATE_ID);
        expect(body.total).to.be(PUBLIC_IDS.length + 1);
        expect((await getInternal(PRIVATE_ID)).id).to.be(PRIVATE_ID);
      });
    });
  });
}
