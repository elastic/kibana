/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import expect from '@kbn/expect';
import { type Agent, FLEET_ELASTIC_AGENT_PACKAGE, AGENTS_INDEX } from '@kbn/fleet-plugin/common';

import { FtrProviderContext } from '../../../api_integration/ftr_provider_context';

export default function ({ getService }: FtrProviderContext) {
  const esArchiver = getService('esArchiver');
  const supertest = getService('supertest');
  const es = getService('es');
  let elasticAgentpkgVersion: string;

  // Failing: See https://github.com/elastic/kibana/issues/170690
  describe.skip('fleet_list_agent', () => {
    before(async () => {
      await esArchiver.loadIfNeeded('x-pack/platform/test/fixtures/es_archives/fleet/agents');
      const getPkRes = await supertest
        .get(`/api/fleet/epm/packages/${FLEET_ELASTIC_AGENT_PACKAGE}`)
        .set('kbn-xsrf', 'xxxx')
        .expect(200);
      elasticAgentpkgVersion = getPkRes.body.item.version;
      // Install latest version of the package
      await supertest
        .post(`/api/fleet/epm/packages/${FLEET_ELASTIC_AGENT_PACKAGE}/${elasticAgentpkgVersion}`)
        .send({
          force: true,
        })
        .set('kbn-xsrf', 'xxxx')
        .expect(200);
    });
    after(async () => {
      await esArchiver.unload('x-pack/platform/test/fixtures/es_archives/fleet/agents');
      await supertest
        .delete(`/api/fleet/epm/packages/${FLEET_ELASTIC_AGENT_PACKAGE}/${elasticAgentpkgVersion}`)
        .set('kbn-xsrf', 'xxxx');
      await es.transport.request({
        method: 'DELETE',
        path: `/_data_stream/metrics-elastic_agent.elastic_agent-default`,
      });
    });

    it('should return the list of agents when requesting as admin', async () => {
      const { body: apiResponse } = await supertest.get(`/api/fleet/agents`).expect(200);

      expect(apiResponse).to.have.keys('page', 'total', 'items', 'list');
      expect(apiResponse.total).to.eql(4);
    });

    it('should return 200 if the passed kuery is valid', async () => {
      await supertest
        .get(`/api/fleet/agent_status?kuery=fleet-agents.local_metadata.host.hostname:test`)
        .set('kbn-xsrf', 'xxxx')
        .expect(200);
    });

    it('should return 200 also if the passed kuery does not have prefix fleet-agents', async () => {
      await supertest
        .get(`/api/fleet/agent_status?kuery=local_metadata.host.hostname:test`)
        .set('kbn-xsrf', 'xxxx')
        .expect(200);
    });

    it('with enableStrictKQLValidation should return a 400 when given an invalid "kuery" value', async () => {
      await supertest.get(`/api/fleet/agents?kuery='test%3A'`).expect(400);
    });

    it('with enableStrictKQLValidation should return 400 if passed kuery has non existing parameters', async () => {
      await supertest
        .get(`/api/fleet/agents?kuery=fleet-agents.non_existent_parameter:healthy`)
        .set('kbn-xsrf', 'xxxx')
        .expect(400);
    });

    it('should accept a valid "kuery" value', async () => {
      const filter = encodeURIComponent('fleet-agents.access_api_key_id : "api-key-2"');
      const { body: apiResponse } = await supertest
        .get(`/api/fleet/agents?kuery=${filter}`)
        .expect(200);

      expect(apiResponse.total).to.eql(1);
      const agent = apiResponse.items[0];
      expect(agent.access_api_key_id).to.eql('api-key-2');
    });

    describe('free text kuery', () => {
      const agentId = 'agent-free-text-markers';

      before(async () => {
        await es.index({
          index: AGENTS_INDEX,
          id: agentId,
          refresh: 'wait_for',
          document: {
            type: 'PERMANENT',
            active: true,
            enrolled_at: new Date().toISOString(),
            last_checkin: new Date().toISOString(),
            policy_id: 'policy1',
            agent: { id: agentId, version: '9.0.0' },
            local_metadata: { host: { hostname: 'allowedmarkerhost' } },
            upgrade_details: {
              action_id: 'action-1',
              state: 'UPG_FAILED',
              target_version: '9.1.0',
              metadata: { reason: 'excludedmarkerreason' },
            },
          },
        });
      });

      after(async () => {
        await es.delete({ index: AGENTS_INDEX, id: agentId, refresh: 'wait_for' });
      });

      const searchAgentIds = async (kuery: string): Promise<string[]> => {
        const { body: apiResponse } = await supertest
          .get(`/api/fleet/agents?kuery=${encodeURIComponent(kuery)}`)
          .expect(200);
        return apiResponse.items.map(({ id }: Agent) => id);
      };

      it('should match free text on a queryable agent field', async () => {
        expect(await searchAgentIds('allowedmarkerhost')).to.eql([agentId]);
        expect(await searchAgentIds('allowedmarker*')).to.eql([agentId]);
      });

      it('should not match free text on a field outside the queryable agent fields', async () => {
        expect(await searchAgentIds('excludedmarkerreason')).to.eql([]);
        expect(await searchAgentIds('excludedmarker*')).to.eql([]);
      });
    });

    it('should return a 200 when given sort options', async () => {
      const { body: apiResponse } = await supertest
        .get(`/api/fleet/agents?sortField=last_checkin&sortOrder=desc`)
        .expect(200);
      expect(apiResponse.items.map((agent: { id: string }) => agent.id)).to.eql([
        'agent4',
        'agent3',
        'agent2',
        'agent1',
      ]);
    });

    it('should return agents in enrolled_at and hostname order when default sort options and same enrollment time', async () => {
      let { body: apiResponse } = await supertest.get(`/api/fleet/agents`).expect(200);
      expect(apiResponse.items.map((agent: { id: string }) => agent.id)).to.eql([
        'agent4',
        'agent1',
        'agent2',
        'agent3',
      ]);

      ({ body: apiResponse } = await supertest.get(`/api/fleet/agents`).expect(200));
      expect(apiResponse.items.map((agent: { id: string }) => agent.id)).to.eql([
        'agent4',
        'agent1',
        'agent2',
        'agent3',
      ]);
    });

    it('should return tags of all agents', async () => {
      const { body: apiResponse } = await supertest.get('/api/fleet/agents/tags').expect(200);
      expect(apiResponse.items).to.eql(['existingTag', 'tag1']);
    });

    it('should return metrics if available and called with withMetrics', async () => {
      const now = Date.now();
      // We need to create data points in precise time buckets to ensure the derivative works properly
      // 4 minutes ago (first data point for component1)
      const fourMinutesAgo = new Date(now - 4 * 60 * 1000);
      fourMinutesAgo.setSeconds(0, 0); // Set to exact minute boundary
      await es.index({
        index: 'metrics-elastic_agent.elastic_agent-default',
        refresh: 'wait_for',
        document: {
          '@timestamp': fourMinutesAgo.toISOString(),
          data_stream: {
            namespace: 'default',
            type: 'metrics',
            dataset: 'elastic_agent.elastic_agent',
          },
          elastic_agent: { id: 'agent1', process: 'elastic_agent' },
          component: { id: 'component1' },
          system: {
            process: {
              memory: {
                size: 25510920,
              },
              cpu: {
                total: {
                  value: 500, // Starting value
                },
              },
            },
          },
        },
      });

      // 3 minutes ago (second data point for component1)
      const threeMinutesAgo = new Date(now - 3 * 60 * 1000);
      threeMinutesAgo.setSeconds(0, 0); // Set to exact minute boundary
      await es.index({
        index: 'metrics-elastic_agent.elastic_agent-default',
        refresh: 'wait_for',
        document: {
          '@timestamp': threeMinutesAgo.toISOString(),
          data_stream: {
            namespace: 'default',
            type: 'metrics',
            dataset: 'elastic_agent.elastic_agent',
          },
          elastic_agent: { id: 'agent1', process: 'elastic_agent' },
          component: { id: 'component1' },
          system: {
            process: {
              memory: {
                size: 25510920,
              },
              cpu: {
                total: {
                  value: 1200, // Higher value to ensure derivative is positive
                },
              },
            },
          },
        },
      });

      // 1 minute ago (data point for component2) - same agent but different component
      const oneMinuteAgo = new Date(now - 1 * 60 * 1000);
      oneMinuteAgo.setSeconds(0, 0); // Set to exact minute boundary
      await es.index({
        index: 'metrics-elastic_agent.elastic_agent-default',
        refresh: 'wait_for',
        document: {
          '@timestamp': oneMinuteAgo.toISOString(),
          elastic_agent: { id: 'agent1', process: 'elastic_agent' },
          component: { id: 'component2' },
          data_stream: {
            namespace: 'default',
            type: 'metrics',
            dataset: 'elastic_agent.elastic_agent',
          },
          system: {
            process: {
              memory: {
                size: 25510920,
              },
              cpu: {
                total: {
                  value: 2500, // Even higher value
                },
              },
            },
          },
        },
      });

      const { body: apiResponse } = await supertest
        .get(`/api/fleet/agents?withMetrics=true`)
        .expect(200);

      expect(apiResponse).to.have.keys('page', 'total', 'items', 'list');
      expect(apiResponse.total).to.eql(4);

      const agent1: Agent = apiResponse.items.find((agent: any) => agent.id === 'agent1');
      //  As both of the indexed items have the same agent id, and each one has its own memory/cpu item, the metrics should include both values combined as each is now uniquely counted towards total memory/cpu usage
      expect(agent1.metrics?.memory_size_byte_avg).to.eql('51021840');
      expect(agent1.metrics?.cpu_avg).to.eql('0.01166');

      const agent2: Agent = apiResponse.items.find((agent: any) => agent.id === 'agent2');
      expect(agent2.metrics?.memory_size_byte_avg).equal(undefined);
      expect(agent2.metrics?.cpu_avg).equal(undefined);
    });

    it('should return a status summary if getStatusSummary provided', async () => {
      const { body: apiResponse } = await supertest
        .get('/api/fleet/agents?getStatusSummary=true&perPage=0')
        .set('kbn-xsrf', 'xxxx')
        .expect(200);

      expect(apiResponse.items).to.eql([]);

      expect(apiResponse.statusSummary).to.eql({
        degraded: 0,
        enrolling: 0,
        error: 0,
        inactive: 0,
        offline: 4,
        online: 0,
        unenrolled: 0,
        unenrolling: 0,
        updating: 0,
      });
    });

    it('should return correct status summary if showUpgradeable is provided', async () => {
      await es.update({
        id: 'agent1',
        refresh: 'wait_for',
        index: AGENTS_INDEX,
        body: {
          doc: {
            policy_revision_idx: 1,
            last_checkin: new Date().toISOString(),
            status: 'online',
            local_metadata: { elastic: { agent: { upgradeable: true, version: '0.0.0' } } },
          },
        },
      });
      // 1 agent inactive
      await es.update({
        id: 'agent4',
        refresh: 'wait_for',
        index: AGENTS_INDEX,
        body: {
          doc: {
            policy_id: 'policy-inactivity-timeout',
            policy_revision_idx: 1,
            last_checkin: new Date(Date.now() - 1000 * 60).toISOString(), // policy timeout 1 min
            status: 'online',
            local_metadata: { elastic: { agent: { upgradeable: true, version: '0.0.0' } } },
          },
        },
      });

      const { body: apiResponse } = await supertest
        .get('/api/fleet/agents?getStatusSummary=true&perPage=5&showUpgradeable=true')
        .set('kbn-xsrf', 'xxxx')
        .expect(200);

      expect(apiResponse.statusSummary).to.eql({
        degraded: 0,
        enrolling: 0,
        error: 0,
        inactive: 0,
        offline: 0,
        online: 2,
        unenrolled: 0,
        unenrolling: 0,
        updating: 0,
      });
    });
  });
}
