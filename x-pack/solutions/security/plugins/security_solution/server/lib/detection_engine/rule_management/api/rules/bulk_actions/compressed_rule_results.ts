/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { promisify } from 'util';
import { gunzip, gzip } from 'zlib';
import { chunk } from 'lodash';
import type { RuleAlertType } from '../../../../rule_schema';
import { internalRuleToAPIResponse } from '../../../logic/detection_rules_client/converters/internal_rule_to_api_response';

const gzipAsync = promisify(gzip);
const gunzipAsync = promisify(gunzip);

/**
 * Rules are converted and compressed in slices of this size. Keeping slices small bounds the
 * JSON string that exists at any moment (about 9 KB of JSON per rule).
 */
const RULES_PER_SLICE = 250;

/**
 * Keeps rules in their API response shape as compressed JSON, instead of as objects.
 *
 * A bulk action can return thousands of full rules. Holding them as objects, and then as one big
 * JSON string, takes several times the size of the response in memory. Here each slice of rules is
 * converted, serialized and compressed as soon as it is added, so the objects can be released. The
 * JSON array is rebuilt slice by slice when the response is sent.
 */
export class CompressedRuleResults {
  private readonly slices: Buffer[] = [];
  private rulesCount = 0;

  /** Number of rules added so far */
  public get count(): number {
    return this.rulesCount;
  }

  public async add(rules: RuleAlertType[]): Promise<void> {
    for (const slice of chunk(rules, RULES_PER_SLICE)) {
      const json = JSON.stringify(slice.map((rule) => internalRuleToAPIResponse(rule)));
      // Drop the brackets of the slice's array, so that slices can be joined into a single array.
      this.slices.push(await gzipAsync(json.slice(1, -1)));
      this.rulesCount += slice.length;
    }
  }

  /**
   * Yields the JSON array of all rules in chunks. Only one slice is decompressed at a time, so
   * this suits being piped into a response stream.
   */
  public async *toJsonArray(): AsyncGenerator<string | Buffer> {
    yield '[';
    for (const [index, compressedSlice] of this.slices.entries()) {
      if (index > 0) {
        yield ',';
      }
      yield await gunzipAsync(compressedSlice);
    }
    yield ']';
  }
}
