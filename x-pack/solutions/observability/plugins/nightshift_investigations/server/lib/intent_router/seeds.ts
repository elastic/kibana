/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createHash } from 'crypto';
import type { Intent } from './deciders/types';

export interface IntentSeed {
  intent: Intent;
  text: string;
}

const ASK_SEEDS = [
  'what does p99 latency mean in the APM service overview?',
  'how do I write an ES|QL query that counts errors per service?',
  'where can I find the SLOs for the checkout service?',
  'which index holds the Kubernetes container logs?',
  'can you explain what a burn rate alert is?',
  'how do I silence an alert rule for the weekend?',
  'what is the difference between a log rate spike and a log pattern change?',
  'who owns the payments service?',
  'how many hosts are reporting metrics right now?',
  'what fields are available in the traces data stream?',
  'give me a query to list the top 10 slowest endpoints in the last hour',
  'how do I add a Slack connector to an alert rule?',
  'what is the retention period for our logs?',
  'is there a dashboard for JVM memory usage?',
  'what does the "degraded" health status mean on a data stream?',
  'how do I filter logs by trace id in Discover?',
  'what version of the agent is the frontend service using?',
  'can you summarize what this rule checks for?',
  'how do I create an SLO based on a custom KQL query?',
  'what are knowledge indicators in Nightshift?',
  'show me how to group errors by message in ES|QL',
  'what time zone are alert timestamps shown in?',
  'how often does the latency threshold rule run?',
  'what is the average response time of the cart service this week?',
  'how do I export a dashboard as PDF?',
  'what does this error message mean: connection reset by peer?',
  'list the services that send traces to this cluster',
  'how do I configure log sampling in the OpenTelemetry collector?',
  'can you help me understand this stack trace?',
  'what is the quota for manual investigations?',
  'how do I add a runbook link to an alert?',
  'what is an episode in alerting?',
  'which alerts fired yesterday for the search service?',
  'how do I convert this KQL filter to ES|QL?',
  'what does the anomaly score in ML jobs represent?',
  'is the billing service healthy right now?',
  'how many errors did the notification service log in the last 24 hours?',
  'what is the current CPU usage on the ingest nodes?',
  'did the webhook delivery alert fire this week?',
  'what is the memory usage of the catalog service today?',
  'are the image resizer pods all running?',
  'what was the throughput of the ledger service yesterday?',
  'is the session store replicating normally?',
  'how long do queries to the geo-lookup service usually take?',
  'were any deploys rolled out to the profile service today?',
  'what is the cache hit ratio on the CDN this week?',
  'why do we keep traces for only 7 days?',
] as const;

const INVESTIGATE_SEEDS = [
  'checkout is throwing 500s since 10 minutes ago, can you look into it?',
  'investigate the latency alert on the payments service',
  'why did error rates spike on the frontend after the last deploy?',
  'the cart service has been down since 3am, find out what happened',
  'please dig into this alert and tell me the root cause',
  'something is wrong with the search API, response times doubled',
  'can you investigate why pods keep restarting in the orders namespace?',
  'we are seeing timeouts between the gateway and the auth service, investigate',
  'find the root cause of the database connection pool exhaustion',
  'look into the memory leak on the recommendation service',
  'there is an outage on the mobile API, start an investigation',
  'investigate this incident: users cannot log in',
  'error budget for the checkout SLO is burning fast, what is going on?',
  'the nightly batch job failed again, can you find out why?',
  'investigate the disk usage alert on the logging cluster',
  'Kafka consumer lag keeps growing on the events topic, dig into it',
  'p99 latency regressed after the 2.4 release, investigate',
  'what caused the spike of 503s on the load balancer this morning?',
  'can you look at why throughput dropped to zero on the ingest service?',
  'we got paged for high CPU on the api nodes, investigate please',
  'run an investigation on the failed health checks for the billing service',
  'the inventory service is returning stale data since yesterday, find out why',
  'investigate the TLS handshake errors that started an hour ago',
  'something broke the payment flow in production, can you dig in?',
  'please investigate the alert that just fired for the order service',
  'why are traces missing from the shipping service since the upgrade?',
  'investigate why the error rate on login doubled after the config change',
  'customers report slow page loads in EU, look into it',
  'the queue depth alert keeps firing, find the root cause',
  'look into the OOM kills on the worker pool',
  'investigate the anomaly detected on the transaction duration',
  'DNS resolution failures are causing errors across services, investigate',
  'help me find out why the deploy caused a latency regression',
  'can you investigate this incident and post the findings in this thread?',
  'there is a sudden drop in logs from the edge cluster, dig into it',
  'the billing service looks unhealthy, find out what is wrong',
  'the notification service started logging thousands of errors, look into it',
  'why is CPU pinned at 100% on the ingest nodes?',
  'the webhook delivery alert keeps firing, dig into it',
  'memory on the catalog service keeps climbing, investigate',
  'image resizer pods are crash looping, find out why',
  'what made throughput fall on the ledger service this afternoon?',
  'session store replication is lagging behind, figure out why',
  'geo-lookup queries got much slower today, why?',
  'the profile service broke right after the deploy this morning, investigate',
  'the CDN cache hit ratio collapsed this morning, look into what happened',
  'why are traces older than an hour missing from the feature flag service?',
] as const;

export const INTENT_SEEDS: readonly IntentSeed[] = [
  ...ASK_SEEDS.map((text) => ({ intent: 'ask' as const, text })),
  ...INVESTIGATE_SEEDS.map((text) => ({ intent: 'investigate' as const, text })),
];

/** Changes whenever a seed changes, so stale examples are replaced. */
export const SEED_VERSION = createHash('sha256')
  .update(JSON.stringify(INTENT_SEEDS))
  .digest('hex')
  .slice(0, 16);

export const seedId = ({ intent, text }: IntentSeed): string =>
  createHash('sha256').update(`${intent}\n${text}`).digest('hex');
