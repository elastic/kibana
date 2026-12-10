/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Team } from '@kbn/nightshift-investigations-plugin/common';
import {
  UNOWNED_CLUSTER,
  buildKnowledgeGraph,
  matchesQuery,
  nameKey,
  pageNodeId,
  serviceNodeId,
  teamNodeId,
} from './knowledge_graph';
import { memoryNodeId, treeNodeId } from './knowledge_graph';
import type { DecisionTreeSummary } from '../decision_trees/types';
import type { MemorySummary } from '../memory/types';
import type { WikiPageSummary } from './types';

const team = (overrides: Partial<Team> & Pick<Team, 'slug' | 'name'>): Team => ({
  status: 'suggested',
  aliases: [],
  services: [],
  history: [],
  ...overrides,
});

const page = (overrides: Partial<WikiPageSummary> & Pick<WikiPageSummary, 'id' | 'title'>) =>
  ({
    entity_type: 'topic',
    status: 'tentative',
    corroborations: 0,
    updated_at: '2026-12-01T00:00:00.000Z',
    ...overrides,
  }) as WikiPageSummary;

const teams: Team[] = [
  team({
    slug: 'sre',
    name: 'SRE',
    status: 'confirmed',
    services: [
      { name: 'shipping', status: 'confirmed' },
      { name: 'Ingress Proxy', status: 'suggested', source: 'PagerDuty' },
    ],
    history: [{ at: '2026-12-05T00:00:00.000Z', by: 'ana', change: 'confirmed shipping' }],
  }),
  team({
    slug: 'cloud',
    name: 'Cloud',
    services: [{ name: 'ingress-proxy', status: 'suggested' }],
  }),
];

describe('buildKnowledgeGraph', () => {
  const graph = buildKnowledgeGraph({
    teams,
    serviceCounts: [
      { service: 'shipping', count: 4 },
      { service: 'checkout', count: 2 },
    ],
    pages: [
      page({ id: 'wiki_service_ingress-proxy', title: 'ingress-proxy', entity_type: 'service' }),
      page({ id: 'wiki_team_opex', title: 'Opex', entity_type: 'team', status: 'established' }),
      page({
        id: 'wiki_alert_latency',
        title: 'Shipping latency',
        entity_type: 'alert',
        description: 'Fires when shipping slows down',
        conversation_id: 'conv-1',
      }),
      page({ id: 'wiki_topic_old', title: 'Old', status: 'archived' }),
    ],
  });

  it('joins services written differently into one node', () => {
    expect(nameKey('Ingress Proxy')).toBe(nameKey('ingress-proxy'));
    expect(graph.nodes.filter((node) => node.kind === 'service').map((n) => n.id)).toEqual(
      expect.arrayContaining([serviceNodeId('shipping'), serviceNodeId('ingress-proxy')])
    );
    expect(graph.byId.get(serviceNodeId('ingress-proxy'))?.pageId).toBe(
      'wiki_service_ingress-proxy'
    );
  });

  it('places a service with its owner and marks confirmed ownership', () => {
    const shipping = graph.byId.get(serviceNodeId('shipping'))!;
    expect(shipping.cluster).toBe(teamNodeId('sre'));
    expect(shipping.certainty).toBe('confirmed');
    expect(shipping.investigations).toBe(4);
    expect(graph.edges.find((edge) => edge.target === shipping.id)?.certainty).toBe('confirmed');
    // Both suggested owners are linked; the service is not confirmed.
    expect(graph.neighbours.get(serviceNodeId('ingress-proxy'))).toEqual(
      new Set([teamNodeId('sre'), teamNodeId('cloud')])
    );
    expect(graph.byId.get(serviceNodeId('ingress-proxy'))?.certainty).toBe('unconfirmed');
  });

  it('keeps services nobody owns in their own cluster', () => {
    expect(graph.byId.get(serviceNodeId('checkout'))?.cluster).toBe(UNOWNED_CLUSTER);
  });

  it('draws a node for every service record, owner or not, except dismissed ones', () => {
    const withRecords = buildKnowledgeGraph({
      teams: [],
      serviceCounts: [],
      pages: [],
      services: [
        { id: 'a', name: 'telemetry-only', status: 'suggested', source: 'Elasticsearch data' },
        { id: 'b', name: 'github-only', status: 'suggested', source: 'GitHub' },
        { id: 'c', name: 'accepted-one', status: 'accepted' },
        { id: 'd', name: 'gone', status: 'dismissed' },
        { id: 'e', name: 'phantom', status: 'suggested', no_record: true },
      ],
    });
    expect(withRecords.byId.get(serviceNodeId('telemetry-only'))).toMatchObject({
      state: 'known',
      cluster: UNOWNED_CLUSTER,
    });
    expect(withRecords.byId.get(serviceNodeId('github-only'))).toMatchObject({
      state: 'suggested',
    });
    expect(withRecords.byId.get(serviceNodeId('accepted-one'))).toMatchObject({
      state: 'confirmed',
      certainty: 'confirmed',
    });
    expect(withRecords.byId.has(serviceNodeId('gone'))).toBe(false);
    expect(withRecords.byId.has(serviceNodeId('phantom'))).toBe(false);
  });

  it('adds teams that only exist as wiki pages, established ones as confirmed', () => {
    expect(graph.byId.get(teamNodeId('opex'))).toMatchObject({
      label: 'Opex',
      certainty: 'confirmed',
    });
  });

  it('links other knowledge to the services it names and skips archived pages', () => {
    const alert = graph.byId.get(pageNodeId('wiki_alert_latency'))!;
    expect(graph.neighbours.get(alert.id)).toEqual(new Set([serviceNodeId('shipping')]));
    expect(alert.cluster).toBe(teamNodeId('sre'));
    expect(alert.conversationId).toBe('conv-1');
    expect(graph.byId.has(pageNodeId('wiki_topic_old'))).toBe(false);
  });

  it('searches every word across name, kind and description', () => {
    const alert = graph.byId.get(pageNodeId('wiki_alert_latency'))!;
    expect(matchesQuery(alert, 'alert slows')).toBe(true);
    expect(matchesQuery(alert, 'alert checkout')).toBe(false);
  });

  describe('memory pages and decision trees', () => {
    const memory = (id: string, title: string, context?: string) =>
      ({
        id,
        title,
        context,
        tags: ['memory'],
        archived: false,
        conversation_id: 'conv-9',
        updated_at: '2026-12-06T00:00:00.000Z',
      }) as unknown as MemorySummary;
    const tree = (symptom: string, title: string, status = 'tentative') =>
      ({
        tree_id: `symptom:${symptom}`,
        symptom,
        title,
        status,
        version: 2,
        node_count: 21,
        edge_count: 20,
        learning_count: 0,
        updated_at: '2026-12-07T00:00:00.000Z',
      }) as unknown as DecisionTreeSummary;
    const withKnowledge = buildKnowledgeGraph({
      teams,
      pages: [],
      serviceCounts: [
        { service: 'shipping', count: 4 },
        { service: 'checkout', count: 2 },
      ],
      memories: [
        memory('m1', 'EKS clusters', 'The ingress proxy runs on three clusters.'),
        { ...memory('m2', 'Old note'), archived: true },
      ],
      trees: [
        tree('shipping-get-quote-failure-alert', 'Shipping Get Quote Failure Alert'),
        tree('checkout-placeorder-failure', 'Checkout Placeorder Failure Alert', 'established'),
      ],
    });

    it('adds them as their own kinds and skips archived memories', () => {
      expect(withKnowledge.byId.get(memoryNodeId('m1'))).toMatchObject({
        kind: 'memory',
        certainty: 'learned',
        conversationId: 'conv-9',
      });
      expect(withKnowledge.byId.has(memoryNodeId('m2'))).toBe(false);
      expect(withKnowledge.byId.get(treeNodeId('checkout-placeorder-failure'))).toMatchObject({
        kind: 'decision_tree',
        certainty: 'confirmed',
        description: 'checkout-placeorder-failure · 21 steps',
      });
    });

    it('links trees to the services their title names and memories to services in their text', () => {
      expect(withKnowledge.neighbours.get(treeNodeId('shipping-get-quote-failure-alert'))).toEqual(
        new Set([serviceNodeId('shipping')])
      );
      expect(withKnowledge.neighbours.get(memoryNodeId('m1'))).toEqual(
        new Set([serviceNodeId('ingress-proxy')])
      );
      expect(withKnowledge.byId.get(treeNodeId('shipping-get-quote-failure-alert'))?.cluster).toBe(
        teamNodeId('sre')
      );
    });

    it('finds them by kind words', () => {
      const node = withKnowledge.byId.get(treeNodeId('shipping-get-quote-failure-alert'))!;
      expect(matchesQuery(node, 'runbook shipping')).toBe(true);
    });
  });
});
