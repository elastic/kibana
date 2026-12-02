/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export type TrendMetric =
  | 'totalFqs'
  | 'totalQueries'
  | 'cancelledQueries'
  | 'dataSourcesAdded'
  | 'uniqueDataSources'
  | 'datasetsAdded'
  | 'uniqueDatasets';

export const TREND_METRIC_LABELS: Record<TrendMetric, string> = {
  totalFqs: 'Total FQS',
  totalQueries: 'Total queries',
  cancelledQueries: 'Cancelled queries',
  dataSourcesAdded: 'Data sources added',
  uniqueDataSources: 'Unique data sources',
  datasetsAdded: 'Datasets added',
  uniqueDatasets: 'Unique datasets',
};

export const TREND_METRICS: TrendMetric[] = [
  'totalFqs',
  'totalQueries',
  'cancelledQueries',
  'dataSourcesAdded',
  'uniqueDataSources',
  'datasetsAdded',
  'uniqueDatasets',
];

export interface StatValue {
  value: number;
  change: number;
}

export interface UsageSummaryStats {
  totalFqs: StatValue;
  totalQueries: StatValue;
  cancelledQueries: StatValue;
  newDataSources: StatValue;
  uniqueDataSources: StatValue;
  newDatasets: StatValue;
  uniqueDatasets: StatValue;
}

export interface TrendDataPoint {
  timestamp: number;
  value: number;
}

export interface FqsByDatasetRow {
  dataset: string;
  dataSource: string;
  fqs: number;
  queryCount: number;
  cancelledCount: number;
  avgFqsPerQuery: number;
  trend: number;
}

export interface FqsByDataSourceRow {
  dataSource: string;
  type: string;
  datasetCount: number;
  fqs: number;
  queryCount: number;
  cancelledCount: number;
  trend: number;
}

export interface TopQueryRow {
  rank: number;
  query: string;
  dataset: string;
  dataSource: string;
  user: string;
  fqs: number;
  executedAt: string;
}

const hashString = (str: string): number => {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    const char = str.charCodeAt(i);
    // eslint-disable-next-line no-bitwise
    hash = ((hash << 5) - hash + char) | 0;
  }
  return Math.abs(hash) || 1;
};

const createRng = (seed: number): (() => number) => {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return s / 2147483647;
  };
};

const randomInt = (rng: () => number, min: number, max: number): number =>
  Math.floor(rng() * (max - min + 1)) + min;

const DATASETS = [
  'web_access_logs',
  'clickstream_events',
  'iot_sensor_readings',
  'financial_transactions',
  'user_activity_audit',
  'product_inventory',
  'shipping_manifests',
  'ad_impressions',
];

const DATA_SOURCES = [
  { name: 'prod-s3-datalake', type: 'Amazon S3' },
  { name: 'analytics-s3-bucket', type: 'Amazon S3' },
  { name: 'logs-archive-s3', type: 'Amazon S3' },
  { name: 'partner-data-s3', type: 'Amazon S3' },
];

const USERS = [
  'admin@acme.co',
  'analyst@acme.co',
  'data-eng@acme.co',
  'bi-service@acme.co',
  'jsmith@acme.co',
];

const SAMPLE_QUERIES = [
  'FROM web_access_logs | WHERE status_code >= 500 | STATS count = COUNT(*) BY host',
  'FROM clickstream_events | WHERE event_type = "purchase" | STATS total = SUM(amount) BY region',
  'FROM iot_sensor_readings | WHERE temperature > 95 | STATS avg_temp = AVG(temperature) BY sensor_id',
  'FROM financial_transactions | STATS daily_volume = SUM(amount) BY DATE_TRUNC(1 day, @timestamp)',
  'FROM user_activity_audit | WHERE action = "login_failed" | STATS attempts = COUNT(*) BY user_id',
  'FROM product_inventory | WHERE stock_level < 10 | SORT stock_level ASC | LIMIT 100',
  'FROM shipping_manifests | WHERE delivery_status = "delayed" | STATS count = COUNT(*) BY carrier',
  'FROM ad_impressions | STATS ctr = AVG(click_through_rate) BY campaign_id | SORT ctr DESC',
  'FROM web_access_logs | STATS p99_latency = PERCENTILE(response_time, 99) BY endpoint',
  'FROM clickstream_events | WHERE session_duration > 1800 | STATS engaged_users = COUNT_DISTINCT(user_id)',
];

const METRIC_SCALES: Record<TrendMetric, { base: number; variance: number }> = {
  totalFqs: { base: 4500, variance: 2000 },
  totalQueries: { base: 320, variance: 150 },
  cancelledQueries: { base: 12, variance: 8 },
  dataSourcesAdded: { base: 1, variance: 2 },
  uniqueDataSources: { base: 3, variance: 2 },
  datasetsAdded: { base: 2, variance: 3 },
  uniqueDatasets: { base: 6, variance: 3 },
};

const getFilterRatio = (filter: string): number => {
  if (!filter) return 1;
  const matchingDatasets = DATASETS.filter((d) => d.toLowerCase().includes(filter));
  const matchingDataSources = DATA_SOURCES.filter((d) => d.name.toLowerCase().includes(filter));
  const totalItems = DATASETS.length + DATA_SOURCES.length;
  const matchingItems = matchingDatasets.length + matchingDataSources.length;
  return matchingItems > 0 ? matchingItems / totalItems : 0.05;
};

export const generateSummary = (start: string, end: string, filter = ''): UsageSummaryStats => {
  const seed = hashString(`${start}-${end}-summary`);
  const rng = createRng(seed);
  const ratio = getFilterRatio(filter);

  const makeStat = (base: number, variance: number): StatValue => ({
    value: Math.round(randomInt(rng, base - variance, base + variance) * ratio),
    change: Math.round((rng() * 60 - 20) * 10) / 10,
  });

  return {
    totalFqs: makeStat(12400, 5000),
    totalQueries: makeStat(850, 400),
    cancelledQueries: makeStat(23, 15),
    newDataSources: makeStat(2, 2),
    uniqueDataSources: makeStat(3, 2),
    newDatasets: makeStat(3, 3),
    uniqueDatasets: makeStat(6, 3),
  };
};

export const generateTrendData = (
  start: string,
  end: string,
  metric: TrendMetric,
  filter = ''
): TrendDataPoint[] => {
  const seed = hashString(`${start}-${end}-trend-${metric}`);
  const rng = createRng(seed);
  const ratio = getFilterRatio(filter);

  const now = Date.now();
  const bucketCount = 24;
  const bucketMs = 60 * 60 * 1000; // 1 hour
  const startMs = now - bucketCount * bucketMs;
  const { base, variance } = METRIC_SCALES[metric];

  const points: TrendDataPoint[] = [];
  for (let i = 0; i < bucketCount; i++) {
    points.push({
      timestamp: startMs + i * bucketMs,
      value: Math.max(0, Math.round(randomInt(rng, base - variance, base + variance) * ratio)),
    });
  }
  return points;
};

export const generateFqsByDataset = (start: string, end: string): FqsByDatasetRow[] => {
  const seed = hashString(`${start}-${end}-fqs-dataset`);
  const rng = createRng(seed);

  return DATASETS.map((dataset) => {
    const fqs = randomInt(rng, 200, 5000);
    const queryCount = randomInt(rng, 10, 300);
    return {
      dataset,
      dataSource: DATA_SOURCES[randomInt(rng, 0, DATA_SOURCES.length - 1)].name,
      fqs,
      queryCount,
      cancelledCount: randomInt(rng, 0, Math.max(1, Math.round(queryCount * 0.15))),
      avgFqsPerQuery: Math.round((fqs / queryCount) * 10) / 10,
      trend: Math.round((rng() * 50 - 15) * 10) / 10,
    };
  }).sort((a, b) => b.fqs - a.fqs);
};

export const generateFqsByDataSource = (start: string, end: string): FqsByDataSourceRow[] => {
  const seed = hashString(`${start}-${end}-fqs-datasource`);
  const rng = createRng(seed);

  return DATA_SOURCES.map(({ name, type }) => {
    const queryCount = randomInt(rng, 50, 800);
    return {
      dataSource: name,
      type,
      datasetCount: randomInt(rng, 1, 5),
      fqs: randomInt(rng, 1000, 15000),
      queryCount,
      cancelledCount: randomInt(rng, 0, Math.max(1, Math.round(queryCount * 0.12))),
      trend: Math.round((rng() * 40 - 10) * 10) / 10,
    };
  }).sort((a, b) => b.fqs - a.fqs);
};

export const generateTopQueries = (start: string, end: string): TopQueryRow[] => {
  const seed = hashString(`${start}-${end}-top-queries`);
  const rng = createRng(seed);

  const now = Date.now();
  const dayMs = 24 * 60 * 60 * 1000;

  return SAMPLE_QUERIES.map((query) => ({
    rank: 0,
    query,
    dataset: DATASETS[randomInt(rng, 0, DATASETS.length - 1)],
    dataSource: DATA_SOURCES[randomInt(rng, 0, DATA_SOURCES.length - 1)].name,
    user: USERS[randomInt(rng, 0, USERS.length - 1)],
    fqs: randomInt(rng, 100, 3000),
    executedAt: new Date(now - randomInt(rng, 0, dayMs)).toISOString(),
  }))
    .sort((a, b) => b.fqs - a.fqs)
    .map((row, i) => ({ ...row, rank: i + 1 }));
};
