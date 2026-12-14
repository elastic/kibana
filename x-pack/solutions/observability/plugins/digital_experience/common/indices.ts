/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { OTEL_LOGS_INDEX, OTEL_REPLAY_LOGS_INDEX, OTEL_TRACES_INDEX } from './otel_data';
import {
  MOBILE_CRASH_GROUPS_READ_PATTERN,
  MOBILE_SESSIONS_READ_PATTERN,
  SESSIONS_INDEX_PATTERN,
} from './sessions';

/** What the settings choose: which remote clusters the views search besides this one. */
export interface RemoteClustersSettings {
  /** Search every remote cluster, whichever are added later. */
  useAllRemoteClusters: boolean;
  /** The aliases of the remote clusters to search when not all of them are. */
  selectedRemoteClusters: string[];
}

export const DEFAULT_REMOTE_CLUSTERS_SETTINGS: RemoteClustersSettings = {
  useAllRemoteClusters: false,
  selectedRemoteClusters: [],
};

/**
 * A remote cluster of this cluster's settings, and whether it reports itself as connected. That is
 * not whether it is up: Elasticsearch connects to a remote cluster when a search first needs it,
 * and again after the connection drops, so an idle cluster reads as not connected.
 */
export interface RemoteCluster {
  name: string;
  isConnected: boolean;
}

/** The most remote clusters the settings select, as the picker and the route bound them. */
export const MAX_SELECTED_REMOTE_CLUSTERS = 100;
export const REMOTE_CLUSTER_NAME_MAX_LENGTH = 256;

/**
 * What a remote cluster alias may be made of: a name is written into an index expression, where a
 * comma, a wildcard, a colon or a leading `-` would search something else than that cluster.
 */
export const REMOTE_CLUSTER_NAME_PATTERN = /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/;

/**
 * The remote cluster aliases the views search: `*` for all of them, else the selected ones this
 * cluster still has, as an alias it no longer has fails the whole search. A cluster that is down
 * stays in: the search skips it (`skip_unavailable`), and searching is what reconnects an idle one.
 * With the clusters unknown, every selected one is searched.
 */
export const getRemoteClusterAliases = (
  { useAllRemoteClusters, selectedRemoteClusters }: RemoteClustersSettings,
  remoteClusters?: readonly RemoteCluster[]
): string[] => {
  if (useAllRemoteClusters) {
    return ['*'];
  }
  if (!remoteClusters) {
    return selectedRemoteClusters;
  }
  const known = new Set(remoteClusters.map(({ name }) => name));
  return selectedRemoteClusters.filter((name) => known.has(name));
};

/**
 * The index expressions every view reads, each a comma-separated list that an ES|QL `FROM` and the
 * `index` of a search take alike. They name this cluster's indices first, then the same patterns
 * on every remote cluster of the setting.
 */
export interface DigitalExperienceIndices {
  /** The OTel logs, replay records included. */
  logs: string;
  /** The OTel traces. */
  traces: string;
  /** The session replay records. */
  replay: string;
  /** The OTel logs without the replay records, for what counts what users did. */
  telemetryLogs: string;
  /** The browser session summaries of every version. */
  browserSessions: string;
  /** The mobile session summaries of this version, so a rebuild never counts a session twice. */
  mobileSessions: string;
  /** The mobile crash and freeze group summaries of this version. */
  mobileCrashGroups: string;
  /** The remote cluster aliases the expressions add; empty when only this cluster is searched. */
  remoteClusters: readonly string[];
  /**
   * Set under cross-project search, which searches the space's projects by routing, with no
   * `cluster:` prefix on the expressions: they are this project's, and the searches still reach
   * the others.
   */
  isCrossProjectSearch?: boolean;
}

const onEveryCluster = (pattern: string, remoteClusters: readonly string[]): string[] => [
  pattern,
  ...remoteClusters.map((alias) => `${alias}:${pattern}`),
];

const expression = (pattern: string, remoteClusters: readonly string[]): string =>
  onEveryCluster(pattern, remoteClusters).join(',');

/** `pattern`, without what `excluded` matches, on this cluster and on every remote one. */
const expressionWithout = (
  pattern: string,
  excluded: string,
  remoteClusters: readonly string[]
): string =>
  [
    ...onEveryCluster(pattern, remoteClusters),
    ...onEveryCluster(excluded, remoteClusters).map((name) => `-${name}`),
  ].join(',');

/** The index expressions over this cluster and the given remote clusters. */
export const resolveIndices = (
  remoteClusters: readonly string[] = []
): DigitalExperienceIndices => ({
  logs: expression(OTEL_LOGS_INDEX, remoteClusters),
  traces: expression(OTEL_TRACES_INDEX, remoteClusters),
  replay: expression(OTEL_REPLAY_LOGS_INDEX, remoteClusters),
  telemetryLogs: expressionWithout(OTEL_LOGS_INDEX, OTEL_REPLAY_LOGS_INDEX, remoteClusters),
  browserSessions: expression(SESSIONS_INDEX_PATTERN, remoteClusters),
  mobileSessions: expression(MOBILE_SESSIONS_READ_PATTERN, remoteClusters),
  mobileCrashGroups: expression(MOBILE_CRASH_GROUPS_READ_PATTERN, remoteClusters),
  remoteClusters,
});

/** Whether the indices search the remote cluster `alias`, by name or by all of them. */
export const searchesCluster = (
  { remoteClusters }: Pick<DigitalExperienceIndices, 'remoteClusters'>,
  alias: string
): boolean => remoteClusters.includes('*') || remoteClusters.includes(alias);

/** Whether a pattern of an index expression already names a cluster, as `eu-west:traces-*` does. */
const isQualifiedPattern = (pattern: string): boolean => pattern.replace(/^-/, '').includes(':');

const patternsOf = (indexExpression: string): string[] =>
  indexExpression
    .split(',')
    .map((pattern) => pattern.trim())
    .filter((pattern) => pattern.length > 0);

/**
 * An index expression, a comma-separated list of patterns that may exclude some with `-`, with the
 * same patterns on every remote cluster after it, an exclusion on each too. Used for indices that
 * are configured for this cluster alone, e.g. those APM reads backend spans from. A pattern that
 * names a cluster already (APM can be configured for cross-cluster search) is kept as it is and
 * not named again.
 */
export const addRemoteClusters = (
  indexExpression: string,
  remoteClusters: readonly string[]
): string => {
  const patterns = patternsOf(indexExpression);
  const unqualified = patterns.filter((pattern) => !isQualifiedPattern(pattern));
  const onRemote = (pattern: string, alias: string) =>
    pattern.startsWith('-') ? `-${alias}:${pattern.slice(1)}` : `${alias}:${pattern}`;
  return [
    ...new Set([
      ...patterns,
      ...remoteClusters.flatMap((alias) => unqualified.map((pattern) => onRemote(pattern, alias))),
    ]),
  ].join(',');
};

/** The sources of an index expression, one per comma-separated entry, for a query composer. */
export const toSources = (indexExpression: string): string[] => indexExpression.split(',');

/** The indices under cross-project search: this project's, searched across the space's projects. */
export const CROSS_PROJECT_INDICES: DigitalExperienceIndices = {
  ...resolveIndices(),
  isCrossProjectSearch: true,
};

/** The indices of this cluster alone: what the views read without remote clusters set. */
export const LOCAL_INDICES: DigitalExperienceIndices = resolveIndices();

/** What the settings route answers: the saved settings, and the remote clusters to choose from. */
export interface RemoteClustersSettingsResponse {
  settings: RemoteClustersSettings;
  /**
   * The remote clusters of this cluster, with whether each is connected now; left out when they
   * can't be read, which resolves the selection as every selected cluster being there.
   */
  remoteClusters?: RemoteCluster[];
  /**
   * Whether cross-project search is on: the projects of the space are searched by routing, so the
   * settings choose nothing.
   */
  isCrossProjectSearch: boolean;
}

export type RemoteClusterProblem = 'removed' | 'unreachable' | 'failed';

/** One remote cluster the views search, and whether they can use it. */
export interface RemoteClusterStatus {
  name: string;
  /** Whether this cluster is connected to it; a selected cluster that was removed is not. */
  isConnected: boolean;
  /**
   * Why the cluster's data is missing, for the ones that are not connected: `removed` for a
   * selected cluster this cluster does not have any more, `unreachable` for one the search skipped,
   * `failed` for one the search reached but could not read, e.g. for lack of a privilege. `null`
   * for a cluster that is searched.
   */
  problem: RemoteClusterProblem | null;
  /**
   * Whether it has session summaries, which only a cluster running the summaries task has. `null`
   * when that is not known: the cluster was not searched, or the probe failed, e.g. for lack of a
   * privilege, which says nothing of whether the summaries are there.
   */
  hasSessionSummaries: boolean | null;
}

/** What the status route answers: the remote clusters the views search, each with its status. */
export interface RemoteClustersStatusResponse {
  clusters: RemoteClusterStatus[];
}

/**
 * The cluster an index name of a cross-cluster search result belongs to (`eu-west` of
 * `eu-west:digital-experience-sessions-browser-1-...`), or `undefined` for this cluster's own.
 */
export const clusterOfIndex = (index: string): string | undefined => {
  const separator = index.indexOf(':');
  return separator > 0 ? index.slice(0, separator) : undefined;
};

/**
 * The indices a session's records are read from: those of the cluster it lives on, or when it has
 * none named, its own cluster's alone (the projects of the space under cross-project search),
 * whatever other clusters the space searches, as one of them being down must not fail it.
 */
export const indicesOfSession = (
  indices: DigitalExperienceIndices,
  cluster?: string | null
): DigitalExperienceIndices => {
  if (cluster) {
    return resolveClusterIndices(cluster);
  }
  return indices.isCrossProjectSearch ? indices : LOCAL_INDICES;
};

/**
 * The indices of one cluster alone, to read what a session found on it holds: this cluster's when
 * no alias is given, else the remote cluster's.
 */
export const resolveClusterIndices = (alias?: string): DigitalExperienceIndices => {
  if (alias === undefined) {
    return LOCAL_INDICES;
  }
  const on = (pattern: string): string => `${alias}:${pattern}`;
  return {
    logs: on(OTEL_LOGS_INDEX),
    traces: on(OTEL_TRACES_INDEX),
    replay: on(OTEL_REPLAY_LOGS_INDEX),
    telemetryLogs: `${on(OTEL_LOGS_INDEX)},-${on(OTEL_REPLAY_LOGS_INDEX)}`,
    browserSessions: on(SESSIONS_INDEX_PATTERN),
    mobileSessions: on(MOBILE_SESSIONS_READ_PATTERN),
    mobileCrashGroups: on(MOBILE_CRASH_GROUPS_READ_PATTERN),
    remoteClusters: [alias],
  };
};
