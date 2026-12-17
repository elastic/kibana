/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '../../connector_spec';
import type { Connection } from './client';
import { buildFilterGroup, editInputs, openctiRequest, toPage } from './client';
import { OBSERVABLE_ADD, OBSERVABLE_FIELD_PATCH, OBSERVABLES } from './queries';
import type {
  CreateObservableInput,
  GetObservablesInput,
  ObservableType,
  UpdateObservableInput,
} from './types';
import {
  CreateObservableInputSchema,
  GetObservablesInputSchema,
  HASH_LENGTHS,
  UpdateObservableInputSchema,
} from './types';

/** The stixCyberObservableAdd argument that carries the fields of each observable type. */
const OBSERVABLE_ARGUMENT: Record<ObservableType, string> = {
  'IPv4-Addr': 'IPv4Addr',
  'IPv6-Addr': 'IPv6Addr',
  'Domain-Name': 'DomainName',
  Url: 'Url',
  'Email-Addr': 'EmailAddr',
  StixFile: 'StixFile',
};

const HASH_KEYS = Object.keys(HASH_LENGTHS).map((algorithm) => `hashes.${algorithm}`);

export const observableActions: ConnectorSpec['actions'] = {
  createObservable: {
    isTool: true,
    // An upsert: it can change an existing observable with the same value or hash.
    scope: 'destroy',
    description:
      'Record an observable (an IP address, domain, URL, email address, or a file by its hashes) in OpenCTI with a score, for example an artifact from an alert. ' +
      'When the observable exists (same value, or for a file a matching hash), OpenCTI updates and returns it (same id): the score and description sent replace the stored ones and fields not sent stay, labels sent are added to the stored ones, and markings sent are added, except that a marking of a kind already set (such as TLP) replaces the stored one only when it is more restrictive. ' +
      'When the observable was written by an account with a higher confidence level, its score and description are kept without an error and only labels are added; compare the answer with what you sent. ' +
      'Returns the observable: id, standard_id, entity_type, observable_value, x_opencti_score, description, labels, markings, and for a file its name and hashes.',
    input: CreateObservableInputSchema,
    handler: async (ctx, input: CreateObservableInput) => {
      const fields = input.type === 'StixFile' ? { hashes: input.hashes } : { value: input.value };
      const data = await openctiRequest<{ stixCyberObservableAdd: Record<string, unknown> }>(
        ctx,
        'createObservable',
        OBSERVABLE_ADD,
        {
          type: input.type,
          [OBSERVABLE_ARGUMENT[input.type]]: fields,
          x_opencti_score: input.score,
          x_opencti_description: input.description,
          objectLabel: input.labelIds,
          objectMarking: input.markingIds,
          createdBy: input.createdBy,
        }
      );
      return data.stixCyberObservableAdd;
    },
  },

  getObservables: {
    isTool: true,
    scope: 'read',
    description:
      'Look up OpenCTI observables (IP addresses, domains, URLs, email addresses, files) by exact value, by file hash, by type, minimum score or labels, or by fuzzy full-text search, for example to check whether an alert artifact is already known and how it is scored. ' +
      'Filters combine with AND. Returns one page: observables (id, entity_type, observable_value, score, description, labels, markings, and for files the name and hashes), nextCursor for the next page (null on the last page) and total, the number of matches.',
    input: GetObservablesInputSchema,
    handler: async (ctx, input: GetObservablesInput) => {
      const filters = buildFilterGroup([
        ['ids', input.ids],
        ['value', input.value],
        [HASH_KEYS, input.hash],
        ['x_opencti_score', input.minScore, 'gte'],
        ['objectLabel', input.labels],
      ]);
      const data = await openctiRequest<{
        stixCyberObservables: Connection<Record<string, unknown>>;
      }>(ctx, 'getObservables', OBSERVABLES, {
        first: input.first,
        after: input.after,
        types: input.types,
        search: input.search,
        filters,
        orderBy: input.orderBy,
        orderMode: input.orderMode,
      });
      const { items, nextCursor, total } = toPage(data.stixCyberObservables);
      return { observables: items, nextCursor, total };
    },
  },

  updateObservable: {
    isTool: true,
    scope: 'destroy',
    description:
      'Change the score or description of an existing OpenCTI observable in place, so enrichment improves the record instead of adding a duplicate. Fields not sent stay as they are. ' +
      'Returns the observable id, value, score, description and updated_at after the change.',
    input: UpdateObservableInputSchema,
    handler: async (ctx, input: UpdateObservableInput) => {
      const data = await openctiRequest<{
        stixCyberObservableEdit: { fieldPatch: Record<string, unknown> };
      }>(ctx, 'updateObservable', OBSERVABLE_FIELD_PATCH, {
        id: input.id,
        input: editInputs({
          x_opencti_score: input.score,
          x_opencti_description: input.description,
        }),
      });
      return data.stixCyberObservableEdit.fieldPatch;
    },
  },
};
