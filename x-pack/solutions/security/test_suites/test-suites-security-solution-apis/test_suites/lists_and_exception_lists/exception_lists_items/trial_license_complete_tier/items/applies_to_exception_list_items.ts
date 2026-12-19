/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import expect from '@kbn/expect';
import { EXCEPTION_LIST_ITEM_URL, EXCEPTION_LIST_URL } from '@kbn/securitysolution-list-constants';
import { getCreateExceptionListMinimalSchemaMock } from '@kbn/lists-plugin/common/schemas/request/create_exception_list_schema.mock';
import {
  getImportExceptionsListSchemaMock,
  toNdJsonString,
} from '@kbn/lists-plugin/common/schemas/request/import_exceptions_schema.mock';

import { deleteAllExceptions } from '../../../utils';
import type { FtrProviderContext } from '../../../../../ftr_provider_context';

const LIST_ID = 'some-list-id';

const legacyItem = {
  description: 'An item that does not say what it applies to',
  entries: [{ field: 'host.name', operator: 'included', type: 'match', value: 'dc-01' }],
  item_id: 'legacy-item',
  list_id: LIST_ID,
  name: 'legacy item',
  type: 'simple',
};

const esqlEntries = [
  {
    field: 'target_host',
    operator: 'included',
    type: 'match',
    value: 'dc-01',
  },
  {
    field: 'src_ip',
    operator: 'excluded',
    type: 'match_any',
    value: ['10.0.0.1', '10.0.0.0/24'],
  },
  { field: 'score', operator: 'included', type: 'exists' },
];

const esqlItem = {
  ...legacyItem,
  applies_to: 'rule_result_fields',
  description: 'An item that applies to the ES|QL output columns',
  entries: esqlEntries,
  item_id: 'esql-item',
  name: 'esql item',
};

export default ({ getService }: FtrProviderContext) => {
  const supertest = getService('supertest');
  const log = getService('log');

  const createItem = (body: Record<string, unknown>) =>
    supertest.post(EXCEPTION_LIST_ITEM_URL).set('kbn-xsrf', 'true').send(body);
  const updateItem = (body: Record<string, unknown>) =>
    supertest.put(EXCEPTION_LIST_ITEM_URL).set('kbn-xsrf', 'true').send(body);
  const readItem = (itemId: string) =>
    supertest.get(`${EXCEPTION_LIST_ITEM_URL}?item_id=${itemId}&namespace_type=single`);

  describe('@ess applies_to of the exception list items', () => {
    beforeEach(async () => {
      await deleteAllExceptions(supertest, log);
      await supertest
        .post(EXCEPTION_LIST_URL)
        .set('kbn-xsrf', 'true')
        .send(getCreateExceptionListMinimalSchemaMock())
        .expect(200);
    });

    afterEach(async () => {
      await deleteAllExceptions(supertest, log);
    });

    describe('items that do not say what they apply to', () => {
      it('are created, read, updated and found as before, with no applies_to', async () => {
        const { body: created } = await createItem(legacyItem).expect(200);
        expect(created).not.to.have.property('applies_to');

        const { body: read } = await readItem('legacy-item').expect(200);
        expect(read).not.to.have.property('applies_to');

        const { body: updated } = await updateItem({
          ...legacyItem,
          description: 'updated',
        }).expect(200);
        expect(updated.description).to.eql('updated');
        expect(updated).not.to.have.property('applies_to');

        const { body: found } = await supertest
          .get(`${EXCEPTION_LIST_ITEM_URL}/_find?list_id=${LIST_ID}&namespace_type=single`)
          .expect(200);
        expect(found.data).to.have.length(1);
        expect(found.data[0]).not.to.have.property('applies_to');
      });

      it('reject applies_to "source_document_fields", because an item on the source documents leaves it out', async () => {
        await createItem({ ...legacyItem, applies_to: 'source_document_fields' }).expect(400);
      });

      it('reject an applies_to that does not exist', async () => {
        await createItem({ ...legacyItem, applies_to: 'document_level_filter' }).expect(400);
      });
    });

    describe('items that apply to the ES|QL output columns', () => {
      it('are created, read, found and updated', async () => {
        const { body: created } = await createItem(esqlItem).expect(200);
        expect(created.applies_to).to.eql('rule_result_fields');
        expect(created.entries).to.eql(esqlEntries);

        const { body: read } = await readItem('esql-item').expect(200);
        expect(read.applies_to).to.eql('rule_result_fields');
        expect(read.entries).to.eql(esqlEntries);

        const { body: found } = await supertest
          .get(`${EXCEPTION_LIST_ITEM_URL}/_find?list_id=${LIST_ID}&namespace_type=single`)
          .expect(200);
        expect(found.data[0].applies_to).to.eql('rule_result_fields');

        const { body: updated } = await updateItem({
          ...esqlItem,
          description: 'updated',
          entries: [esqlEntries[0]],
        }).expect(200);
        expect(updated.applies_to).to.eql('rule_result_fields');
        expect(updated.description).to.eql('updated');
        expect(updated.entries).to.eql([esqlEntries[0]]);
      });

      it('do not check the values against a type, because the rule reads the type of each column from its query', async () => {
        await createItem({
          ...esqlItem,
          item_id: 'untyped-esql-item',
          entries: [
            { field: 'src_ip', operator: 'included', type: 'match', value: 'bogus' },
            { field: 'count', operator: 'included', type: 'wildcard', value: '1*' },
            { field: 'ratio', operator: 'included', type: 'match', value: '1' },
          ],
        }).expect(200);
      });

      it('reject a wildcard that is longer than the compiler accepts', async () => {
        const { body } = await createItem({
          ...esqlItem,
          entries: [
            { field: 'name', operator: 'included', type: 'wildcard', value: 'a'.repeat(1001) },
          ],
        }).expect(400);

        expect(body.message).to.contain('a wildcard value cannot be longer than 1000 characters');
      });

      it('reject os_types, value lists and nested entries', async () => {
        const { body } = await createItem({
          ...esqlItem,
          entries: [
            { field: 'ip', list: { id: 'list', type: 'ip' }, operator: 'included', type: 'list' },
            {
              entries: [{ field: 'name', operator: 'included', type: 'match', value: 'x' }],
              field: 'process',
              type: 'nested',
            },
          ],
          os_types: ['linux'],
        }).expect(400);

        expect(body.message).to.contain('cannot have os_types');
        expect(body.message).to.contain('has the type "list"');
        expect(body.message).to.contain('has the type "nested"');
      });

      it('are not updated by a request without applies_to, as a client that does not know applies_to would send', async () => {
        await createItem(esqlItem).expect(200);

        const { applies_to: _appliesTo, ...withoutAppliesTo } = esqlItem;
        const { body: omitted } = await updateItem(withoutAppliesTo).expect(400);
        expect(omitted.message).to.contain(
          'it applies to "rule_result_fields". The request needs to send "applies_to" with that value, or null to make it apply to the source document fields'
        );

        const { body: read } = await readItem('esql-item').expect(200);
        expect(read.applies_to).to.eql('rule_result_fields');
        expect(read.entries).to.eql(esqlEntries);
      });

      it('change to the source documents when the update sends applies_to null', async () => {
        await createItem(esqlItem).expect(200);

        const { body: updated } = await updateItem({
          ...esqlItem,
          applies_to: null,
          entries: legacyItem.entries,
        }).expect(200);
        expect(updated).not.to.have.property('applies_to');

        const { body: read } = await readItem('esql-item').expect(200);
        expect(read).not.to.have.property('applies_to');
        expect(read.entries).to.eql(legacyItem.entries);
      });

      it('are made out of an item on the source documents when the update sends applies_to', async () => {
        await createItem(legacyItem).expect(200);

        const { body: updated } = await updateItem({
          ...esqlItem,
          item_id: 'legacy-item',
        }).expect(200);
        expect(updated.applies_to).to.eql('rule_result_fields');

        const { body: read } = await readItem('legacy-item').expect(200);
        expect(read.applies_to).to.eql('rule_result_fields');
        expect(read.entries).to.eql(esqlEntries);
      });

      it('check the entries for what the item applies to after the change', async () => {
        await createItem(legacyItem).expect(200);

        const { body } = await updateItem({
          ...esqlItem,
          entries: [
            {
              field: 'host.name',
              operator: 'included',
              type: 'list',
              list: { id: 'l', type: 'keyword' },
            },
          ],
          item_id: 'legacy-item',
        }).expect(400);
        expect(body.message).to.contain('has the type "list"');

        const { body: read } = await readItem('legacy-item').expect(200);
        expect(read).not.to.have.property('applies_to');
      });

      it('keep what they apply to when the list is duplicated', async () => {
        await createItem(esqlItem).expect(200);
        await createItem(legacyItem).expect(200);

        const { body: duplicated } = await supertest
          .post(
            `${EXCEPTION_LIST_URL}/_duplicate?list_id=${LIST_ID}&namespace_type=single&include_expired_exceptions=true`
          )
          .set('kbn-xsrf', 'true')
          .expect(200);

        const { body: found } = await supertest
          .get(
            `${EXCEPTION_LIST_ITEM_URL}/_find?list_id=${duplicated.list_id}&namespace_type=single`
          )
          .expect(200);
        const appliesTo = found.data.map(
          (item: { applies_to?: string }) => item.applies_to ?? 'not set'
        );
        expect(appliesTo.sort()).to.eql(['rule_result_fields', 'not set']);
      });
    });

    describe('import', () => {
      const importNdjson = (items: Array<Record<string, unknown>>) =>
        supertest
          .post(`${EXCEPTION_LIST_URL}/_import?overwrite=false`)
          .set('kbn-xsrf', 'true')
          .attach(
            'file',
            Buffer.from(
              toNdJsonString([getImportExceptionsListSchemaMock('imported-list'), ...items])
            ),
            'exceptions.ndjson'
          );

      it('imports an item that applies to the ES|QL output columns and keeps what it applies to', async () => {
        const { body } = await importNdjson([
          { ...esqlItem, item_id: 'imported-esql-item', list_id: 'imported-list' },
        ]).expect(200);
        expect(body.success).to.eql(true);
        expect(body.success_count_exception_list_items).to.eql(1);

        const { body: read } = await readItem('imported-esql-item').expect(200);
        expect(read.applies_to).to.eql('rule_result_fields');
        expect(read.entries).to.eql(esqlEntries);
      });

      it('reports an item that cannot be saved, and imports the others', async () => {
        const { body } = await importNdjson([
          {
            ...esqlItem,
            entries: [
              { field: 'name', operator: 'included', type: 'wildcard', value: 'a'.repeat(1001) },
            ],
            item_id: 'invalid-esql-item',
            list_id: 'imported-list',
          },
          { ...legacyItem, item_id: 'imported-legacy-item', list_id: 'imported-list' },
        ]).expect(200);

        expect(body.success).to.eql(false);
        expect(body.success_count_exception_list_items).to.eql(1);
        expect(body.errors).to.have.length(1);
        expect(body.errors[0].item_id).to.eql('invalid-esql-item');
        expect(body.errors[0].error.status_code).to.eql(400);
        expect(body.errors[0].error.message).to.contain(
          'a wildcard value cannot be longer than 1000 characters'
        );
      });
    });
  });
};
