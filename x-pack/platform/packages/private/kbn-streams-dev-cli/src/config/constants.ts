/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Fixed facts about a local Streams deployment. They mirror what the backend services
 * hard-code or what their Tilt setups create, so none of them is a user-facing option.
 */

/** Kibana manages a single unit per project, and the ingest collector stamps this id on every source request. */
export const UNIT_ID = 'default';

/** The cluster `make kind` creates in streams-controller and streams-config-distributor. */
export const DEFAULT_KUBE_CONTEXT = 'kind-streams';

export const NAMESPACES = {
  certManager: 'cert-manager',
  controller: 'streams-controller',
  distributor: 'streams-config-distributor',
  /** Where `<targetId>.es.svc.cluster.local` resolves, as the controller's URL format expects. */
  elasticsearch: 'es',
  indexCollector: 'motel-index-collector',
  ingestCollector: 'motel-ingest-collector',
  warpstream: 'warpstream',
} as const;

/** The controller deploys every unit's collector and puts it back when it goes missing. */
export const CONTROLLER_DEPLOYMENT_NAME = 'streams-controller';

/** ECP's project controller creates one namespace per project; locally the Tilt setups do. */
export const projectNamespace = (targetId: string): string => `project-${targetId}`;

/** The Secret holding the project's credential encryption key, mounted by Kibana and by every unit collector. */
export const ENCRYPTION_KEY_SECRET = 'streams-encryption-key';
export const ENCRYPTION_KEY_FILE_PREFIX = 'streams-encryption-key.';
export const CURRENT_KID_FILE = 'current-kid';

/** The distributor writes this on every StreamUnit; the source registry answers 503 while any unit lacks it. */
export const SOURCES_ANNOTATION = 'streams.k8s.elastic.co/sources';

/** The CA both Tilt setups issue every in-cluster certificate from. */
export const LOCAL_CA_SECRET = 'streams-local-ca';

/** The data stream user-facing unit and source metrics land in. */
export const STREAMS_METRICS_DATA_STREAM = 'metrics-streams.otel-default';

/** Ports the long-running processes listen on when started as the README describes. */
export const PORTS = {
  /** Not the distributor's default 8443, which local serverless Elasticsearch needs for UIAM. */
  distributor: 18443,
  /** `record` listens here and forwards to the distributor; Kibana points at it while recording. */
  recordingProxy: 18444,
  distributorTiltUi: 10350,
  controllerTiltUi: 10351,
  /** Local end of the port-forward to the ingest collector's public HTTP listener. */
  ingest: 14318,
  /** The ingest collector's public HTTP listener inside the cluster. */
  ingestService: 8443,
  elasticsearch: 9200,
  kibana: 5601,
} as const;

/** Where Kibana publishes units. */
export const DISTRIBUTOR_URL = `https://localhost:${PORTS.distributor}`;
/** Where Kibana publishes units while `record` runs. The proxy forwards to the distributor. */
export const RECORDING_PROXY_URL = `http://localhost:${PORTS.recordingProxy}`;

export const DEFAULTS = {
  elasticsearchUrl: `https://localhost:${PORTS.elasticsearch}`,
  kibanaUrl: `http://localhost:${PORTS.kibana}`,
  /** The operator user local serverless Elasticsearch ships with. */
  username: 'elastic_serverless',
  password: 'changeme',
} as const;

/** Images are published per commit as `git-<12 character sha>`; neither repository publishes `latest`. */
export const IMAGE_TAG_SHA_LENGTH = 12;
export const INGEST_COLLECTOR_IMAGE = 'docker.elastic.co/observability-ci/hosted-otel-collector';
