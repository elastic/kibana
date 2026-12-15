/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export const GRAPH_DAILY_JOB_MAINTAINER_ID = 'ea-graph-daily-job' as const;

/**
 * How the graph daily job reads the graph. `passes` leaves it in Elasticsearch: the job walks back
 * from the crown jewels hop by hop for A2, A3 and A7, and reads every entity's relationship arrays
 * again on each pass for A4, A5, A6 and A8. `memory` reads the whole graph into Kibana's memory
 * once and runs every algorithm there. `bounded` is `passes` holding less in Kibana at a time: it
 * writes each entity's crown jewel results as soon as they are known and frees them before the
 * passes, writes in smaller requests, and records what Kibana's container holds as it goes. Only
 * when the job is configured to keep some of the container free does it stop itself, with an
 * outcome of its own, in place of being killed.
 */
export const GRAPH_DAILY_JOB_MODES = ['passes', 'memory', 'bounded'] as const;
export type GraphDailyJobMode = (typeof GRAPH_DAILY_JOB_MODES)[number];
export const GRAPH_DAILY_JOB_DEFAULT_MODE: GraphDailyJobMode = 'passes';

/** The advanced setting choosing the graph daily job's mode in a space, read at the start of each run. */
export const GRAPH_DAILY_JOB_MODE_SETTING = 'securitySolution:graphDailyJobMode' as const;
