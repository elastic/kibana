/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock } from '@kbn/core-http-server-mocks';
import type { LearnedIn } from '../../common/learned_in';
import type { ScanFeedInput } from './scan_feed';
import type { ScanProgress } from './scan_jobs';
import { setupOwnership } from '../ownership/ownership_test_utils';
import { setupWikiStore } from '../wiki/wiki_store_test_utils';
import { toWikiPageId } from '../wiki/page_store';
import { scanOwnership, scanWikiStore } from './scan_writes';

const request = httpServerMock.createKibanaRequest();

const scanOf = (id: string): LearnedIn => ({
  kind: 'scan',
  id,
  label: `GitHub scan · 9 Dec`,
  at: '2026-12-09T10:00:00.000Z',
});

const fakeProgress = (scanId = 'scan-1') => {
  const fed: ScanFeedInput[] = [];
  const wiki: Array<[string, string]> = [];
  const controller = new AbortController();
  const progress: ScanProgress = {
    scanId,
    source: 'github',
    learnedIn: scanOf(scanId),
    update: jest.fn(),
    markTruncated: jest.fn(),
    note: jest.fn(),
    feed: (node) => fed.push(node),
    wikiEntry: (id, change) => wiki.push([id, change]),
    signal: controller.signal,
  };
  return { progress, fed, wiki, controller };
};

describe('scan writes: ownership', () => {
  it('marks what a scan creates with the scan, then what a later scan changes as updated', async () => {
    const { client } = setupOwnership();
    const first = fakeProgress('scan-1');

    await scanOwnership(client, first.progress).observeMany(request, [
      { entity: 'service', name: 'autoops', source: 'GitHub' },
    ]);
    let service = await client.getService(request, 'autoops');
    expect(service.learned_in).toEqual(scanOf('scan-1'));
    expect(service.learned_in_changes).toEqual([{ ...scanOf('scan-1'), change: 'created' }]);
    expect(first.fed).toEqual([{ id: 'service:autoops', kind: 'service', name: 'autoops' }]);

    // Seen again by the next scan with nothing new: the record keeps the scan that made it.
    const second = fakeProgress('scan-2');
    await scanOwnership(client, second.progress).observeMany(request, [
      { entity: 'service', name: 'autoops', source: 'GitHub' },
    ]);
    service = await client.getService(request, 'autoops');
    expect(service.learned_in?.id).toBe('scan-1');

    // A third scan finds its owner: the service is updated by it, and the team created by it.
    const third = fakeProgress('scan-3');
    await scanOwnership(client, third.progress).observeMany(request, [
      {
        entity: 'service',
        name: 'autoops',
        field: 'owner',
        value: 'Opex',
        source: 'GitHub',
        evidence: 'CODEOWNERS',
      },
    ]);
    service = await client.getService(request, 'autoops');
    expect(service.learned_in?.id).toBe('scan-3');
    expect(service.learned_in_changes?.map(({ id, change }) => [id, change])).toEqual([
      ['scan-1', 'created'],
      ['scan-3', 'updated'],
    ]);
    expect(service.meta?.owner?.observation?.learned_in?.id).toBe('scan-3');
    const team = await client.getTeam(request, 'opex');
    expect(team.learned_in_changes).toEqual([{ ...scanOf('scan-3'), change: 'created' }]);
    expect(third.fed).toEqual([
      { id: 'team:opex', kind: 'team', name: 'Opex', service_ids: ['service:autoops'] },
      { id: 'service:autoops', kind: 'service', name: 'autoops', owner_team_id: 'team:opex' },
    ]);
  });

  it('marks imported teams and their services, created then updated, and suggestions carry the scan', async () => {
    const { client } = setupOwnership();
    await client.upsertTeam(request, undefined, { name: 'Payments', slack_channel: '#pay' });
    const scan = fakeProgress('scan-1');

    await scanOwnership(client, scan.progress).importTeams(request, [
      {
        name: 'Payments',
        slack_channel: '#payments-oncall',
        services: ['checkout'],
        source: 'PagerDuty',
      },
      { name: 'Search', source: 'PagerDuty' },
    ]);

    const payments = await client.getTeam(request, 'payments');
    expect(payments.learned_in_changes).toEqual([{ ...scanOf('scan-1'), change: 'updated' }]);
    expect(payments.suggestions?.[0]).toMatchObject({
      value: '#payments-oncall',
      learned_in: scanOf('scan-1'),
    });
    expect((await client.getTeam(request, 'search')).learned_in_changes).toEqual([
      { ...scanOf('scan-1'), change: 'created' },
    ]);
    expect((await client.getService(request, 'checkout')).learned_in_changes).toEqual([
      { ...scanOf('scan-1'), change: 'created' },
    ]);
    expect(scan.fed.map(({ id }) => id)).toEqual([
      'team:payments',
      'service:checkout',
      'team:search',
    ]);
  });

  it('feeds a big team import in steps, not all at the end', async () => {
    const { client } = setupOwnership();
    const scan = fakeProgress('scan-1');
    const seenPerWrite: number[] = [];
    const spied = {
      ...client,
      importTeams: async (...args: Parameters<typeof client.importTeams>) => {
        seenPerWrite.push(scan.fed.length);
        return client.importTeams(...args);
      },
    };
    const teams = Array.from({ length: 45 }, (_, i) => ({
      name: `Team ${i}`,
      source: 'PagerDuty',
    }));

    await scanOwnership(spied, scan.progress).importTeams(request, teams);

    // Three writes (20 + 20 + 5); each is on the map before the next one starts.
    expect(seenPerWrite).toEqual([0, 20, 40]);
    expect(scan.fed).toHaveLength(45);
  });

  it('leaves what a person adds without Learned in', async () => {
    const { client } = setupOwnership();
    await client.upsertTeam(request, undefined, { name: 'Payments' });
    const team = await client.getTeam(request, 'payments');
    expect(team.learned_in).toBeUndefined();
    expect(team.learned_in_changes).toBeUndefined();
  });

  it('refuses to write once the scan was stopped', async () => {
    const { client, stored } = setupOwnership();
    const scan = fakeProgress();
    scan.controller.abort();

    await expect(
      scanOwnership(client, scan.progress).observeMany(request, [
        { entity: 'service', name: 'autoops', source: 'GitHub' },
      ])
    ).rejects.toThrow();
    expect(stored()).toBeUndefined();
  });
});

describe('scan writes: wiki', () => {
  it('creates a page as new from the scan and counts it, feeding an incident to the map', async () => {
    const wiki = setupWikiStore();
    const scan = fakeProgress();

    const page = await scanWikiStore(wiki.store, scan.progress).create({
      entityType: 'postmortem',
      slug: 'rootly-incident-10',
      title: 'Outage 10',
      content: 'What happened',
      status: 'tentative',
    });

    expect(page?.learned_in).toEqual(scanOf('scan-1'));
    expect(page?.learned_in_changes).toEqual([{ ...scanOf('scan-1'), change: 'created' }]);
    expect(scan.wiki).toEqual([[page!.id, 'created']]);
    expect(scan.fed).toEqual([
      {
        id: `incident:${page!.id}`,
        kind: 'incident',
        name: 'Outage 10',
        entity_type: 'postmortem',
      },
    ]);
  });

  it('updates a page an investigation wrote, keeping that investigation in its history', async () => {
    const wiki = setupWikiStore();
    const id = toWikiPageId('service', 'checkout');
    wiki.seed(id, {
      '@timestamp': '2026-12-01T00:00:00.000Z',
      type: 'service',
      title: 'Checkout',
      content: 'Talks to Redis.',
      tags: ['wiki', 'service'],
      attributes: {
        status: 'established',
        corroborations: 2,
        slug: 'checkout',
        space_id: 'default',
        conversation_id: 'conv-1',
        authored_by: ['conv-1'],
      },
    });
    const scan = fakeProgress();
    const existing = (await wiki.store.get(id))!;

    await scanWikiStore(wiki.store, scan.progress).upsert({
      entityType: 'service',
      slug: 'checkout',
      title: existing.title,
      content: existing.content,
      status: existing.status,
      sources: ['rootly'],
    });

    const page = (await wiki.store.get(id))!;
    expect(page.learned_in).toEqual(scanOf('scan-1'));
    expect(
      page.learned_in_changes?.map(({ kind, id: runId, change }) => [kind, runId, change])
    ).toEqual([
      ['investigation', 'conv-1', 'created'],
      ['scan', 'scan-1', 'updated'],
    ]);
    expect(scan.wiki).toEqual([[id, 'updated']]);
    expect(scan.fed).toEqual([
      {
        id: `wiki:${id}`,
        kind: 'wiki_entry',
        name: 'Checkout',
        // The page's own type, so the map shows it as that type.
        entity_type: 'service',
        service_ids: ['service:checkout'],
      },
    ]);
  });
});
