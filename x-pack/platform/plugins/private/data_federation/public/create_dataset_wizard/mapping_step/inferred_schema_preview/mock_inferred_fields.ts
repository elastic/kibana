/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DatasetMappingFieldType } from '../../../../common';

export interface InferredField {
  name: string;
  inferredType: DatasetMappingFieldType;
}

const CSV_FIELDS: InferredField[] = [
  { name: 'order_id', inferredType: 'keyword' },
  { name: 'customer_name', inferredType: 'keyword' },
  { name: 'email', inferredType: 'keyword' },
  { name: 'order_date', inferredType: 'date' },
  { name: 'total_amount', inferredType: 'double' },
  { name: 'quantity', inferredType: 'integer' },
  { name: 'is_shipped', inferredType: 'boolean' },
  { name: 'shipping_address', inferredType: 'keyword' },
  { name: 'zip_code', inferredType: 'keyword' },
  { name: 'ip_address', inferredType: 'ip' },
];

const TSV_FIELDS: InferredField[] = [
  { name: 'event_id', inferredType: 'keyword' },
  { name: 'timestamp', inferredType: 'date' },
  { name: 'user_id', inferredType: 'keyword' },
  { name: 'action', inferredType: 'keyword' },
  { name: 'duration_ms', inferredType: 'long' },
  { name: 'status_code', inferredType: 'integer' },
  { name: 'is_error', inferredType: 'boolean' },
  { name: 'source_ip', inferredType: 'ip' },
];

const NDJSON_FIELDS: InferredField[] = [
  { name: 'id', inferredType: 'keyword' },
  { name: 'created_at', inferredType: 'date' },
  { name: 'message', inferredType: 'keyword' },
  { name: 'level', inferredType: 'keyword' },
  { name: 'request_duration', inferredType: 'double' },
  { name: 'response_code', inferredType: 'integer' },
  { name: 'is_authenticated', inferredType: 'boolean' },
  { name: 'client_ip', inferredType: 'ip' },
  { name: 'bytes_sent', inferredType: 'long' },
];

const PARQUET_FIELDS: InferredField[] = [
  { name: 'transaction_id', inferredType: 'keyword' },
  { name: 'event_time', inferredType: 'date' },
  { name: 'amount', inferredType: 'double' },
  { name: 'currency_code', inferredType: 'keyword' },
  { name: 'merchant_id', inferredType: 'long' },
  { name: 'is_fraud', inferredType: 'boolean' },
  { name: 'cardholder_country', inferredType: 'keyword' },
  { name: 'score', inferredType: 'double' },
  { name: 'processed_at', inferredType: 'date' },
];

const ORC_FIELDS: InferredField[] = [
  { name: 'record_id', inferredType: 'long' },
  { name: 'ingestion_time', inferredType: 'date' },
  { name: 'sensor_name', inferredType: 'keyword' },
  { name: 'reading_value', inferredType: 'double' },
  { name: 'unit', inferredType: 'keyword' },
  { name: 'is_anomaly', inferredType: 'boolean' },
  { name: 'location_lat', inferredType: 'double' },
  { name: 'location_lon', inferredType: 'double' },
];

// Extra fields appended to every format so long lists can be exercised in the prototype.
const EXTRA_FIELDS: InferredField[] = [
  { name: 'region', inferredType: 'keyword' },
  { name: 'country', inferredType: 'keyword' },
  { name: 'city', inferredType: 'keyword' },
  { name: 'postal_code', inferredType: 'keyword' },
  { name: 'user_agent', inferredType: 'keyword' },
  { name: 'session_id', inferredType: 'keyword' },
  { name: 'referrer', inferredType: 'keyword' },
  { name: 'campaign', inferredType: 'keyword' },
  { name: 'category', inferredType: 'keyword' },
  { name: 'sub_category', inferredType: 'keyword' },
  { name: 'sku', inferredType: 'keyword' },
  { name: 'discount_rate', inferredType: 'double' },
  { name: 'tax_amount', inferredType: 'double' },
  { name: 'latitude', inferredType: 'double' },
  { name: 'longitude', inferredType: 'double' },
  { name: 'retry_count', inferredType: 'integer' },
  { name: 'page_views', inferredType: 'integer' },
  { name: 'file_size_bytes', inferredType: 'long' },
  { name: 'updated_at', inferredType: 'date' },
  { name: 'deleted_at', inferredType: 'date' },
  { name: 'is_active', inferredType: 'boolean' },
  { name: 'is_verified', inferredType: 'boolean' },
  { name: 'gateway_ip', inferredType: 'ip' },
  { name: 'notes', inferredType: 'keyword' },
  { name: 'version', inferredType: 'keyword' },
];

const withExtraFields = (fields: InferredField[]): InferredField[] => {
  const existing = new Set(fields.map((f) => f.name));
  return [...fields, ...EXTRA_FIELDS.filter((f) => !existing.has(f.name))];
};

const FIELDS_BY_FORMAT: Record<string, InferredField[]> = {
  csv: withExtraFields(CSV_FIELDS),
  tsv: withExtraFields(TSV_FIELDS),
  ndjson: withExtraFields(NDJSON_FIELDS),
  parquet: withExtraFields(PARQUET_FIELDS),
  orc: withExtraFields(ORC_FIELDS),
};

export const getMockInferredFields = (format: string): InferredField[] =>
  FIELDS_BY_FORMAT[format] ?? FIELDS_BY_FORMAT.csv;
