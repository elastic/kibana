/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import expect from '@kbn/expect';
import { ENVIRONMENT_ALL_VALUE } from '@kbn/apm-plugin/common/environment_filter_values';
import archives_metadata from '../../../../apm_api_integration/common/fixtures/es_archiver/archives_metadata';
import type { DeploymentAgnosticFtrProviderContext } from '../../../ftr_provider_context';
import { ARCHIVER_ROUTES } from '../constants/archiver';

export default function ApiTest({ getService }: DeploymentAgnosticFtrProviderContext) {
  const apmApiClient = getService('apmApi');
  const esArchiver = getService('esArchiver');
  const es = getService('es');

  const archiveName = '8.0.0';
  const { start, end } = archives_metadata[archiveName];

  describe('Agent name', () => {
    describe('when data is not loaded', () => {
      it('handles the empty state', async () => {
        const response = await apmApiClient.readUser({
          endpoint: 'GET /internal/apm/services/{serviceName}/agent',
          params: {
            path: { serviceName: 'opbeans-node' },
            query: {
              environment: ENVIRONMENT_ALL_VALUE,
              start,
              end,
            },
          },
        });

        expect(response.status).to.be(200);
        expect(response.body).to.eql({});
      });
    });

    describe('when data is loaded', () => {
      before(async () => {
        await esArchiver.load(ARCHIVER_ROUTES[archiveName]);
      });
      after(async () => {
        await esArchiver.unload(ARCHIVER_ROUTES[archiveName]);
      });

      it('returns the agent name', async () => {
        const response = await apmApiClient.readUser({
          endpoint: 'GET /internal/apm/services/{serviceName}/agent',
          params: {
            path: { serviceName: 'opbeans-node' },
            query: {
              environment: ENVIRONMENT_ALL_VALUE,
              start,
              end,
            },
          },
        });

        expect(response.status).to.be(200);

        expect(response.body).to.eql({
          agentName: 'nodejs',
          runtimeName: 'node',
          runtimeVersion: '12.18.3',
        });
      });
    });

    describe('when an idle OTel service only has an unknown service summary and SDK metrics', () => {
      const serviceName = 'synth-otel-idle-agent';
      // Recent timestamps keep the documents inside retention and the time-series write window of the data streams
      const otelEnd = Date.now();
      const otelStart = otelEnd - 15 * 60 * 1000;

      before(async () => {
        const resource = {
          'resource.attributes.service.name': serviceName,
          'resource.attributes.deployment.environment': 'production',
        };

        // SDK metrics have no `processor.event`
        await es.index({
          index: 'metrics-generic.otel-default',
          document: {
            '@timestamp': new Date(otelStart + 60 * 1000).toISOString(),
            ...resource,
            'resource.attributes.telemetry.sdk.name': 'opentelemetry',
            'resource.attributes.telemetry.sdk.language': 'dotnet',
            'resource.attributes.telemetry.distro.name': 'elastic',
            'resource.attributes.process.runtime.name': '.NET Framework',
            'resource.attributes.process.runtime.version': '4.8.1',
          },
        });

        // The newest document is an `unknown` service summary written while the service is idle
        await es.index({
          index: 'metrics-service_summary.1m.otel-default',
          document: {
            '@timestamp': new Date(otelStart + 10 * 60 * 1000).toISOString(),
            ...resource,
            'agent.name': 'unknown',
            'metricset.name': 'service_summary',
            'metricset.interval': '1m',
            'processor.event': 'metric',
          },
        });

        await es.indices.refresh({
          index: ['metrics-generic.otel-default', 'metrics-service_summary.1m.otel-default'],
        });
      });

      after(async () => {
        await es.deleteByQuery({
          index: ['metrics-generic.otel-default*', 'metrics-service_summary.1m.otel-default*'],
          query: { term: { 'resource.attributes.service.name': serviceName } },
          refresh: true,
          conflicts: 'proceed',
        });
      });

      it('resolves the agent and runtime from the SDK metrics', async () => {
        const response = await apmApiClient.readUser({
          endpoint: 'GET /internal/apm/services/{serviceName}/agent',
          params: {
            path: { serviceName },
            query: {
              environment: ENVIRONMENT_ALL_VALUE,
              start: new Date(otelStart).toISOString(),
              end: new Date(otelEnd).toISOString(),
            },
          },
        });

        expect(response.status).to.be(200);
        expect(response.body.agentName).to.be('opentelemetry/dotnet/elastic');
        expect(response.body.runtimeName).to.be('.NET Framework');
        expect(response.body.runtimeVersion).to.be('4.8.1');
      });
    });
  });
}
