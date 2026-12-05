#!/usr/bin/env node
/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * POC, shared-memory reuse and correction probe. Not product code.
 *
 * Takes back what Context Engine learned from an Alert Triage decision that was revoked or expired.
 * Nothing in the product does this: revoking a decision only soft-deletes the decision, forgetting
 * its memory leaves the knowledge in place, and maintenance counts a session memory as always present.
 *
 * It only acts on a decision that is no longer active, and:
 *   - forgets every session memory learned from the decision, through Context Engine's `_forget` route;
 *   - soft-deletes, through Context Engine's KI route, every item in the named AI indices whose only
 *     sources are those memories. The route also deletes the item's relationships. Deleted items
 *     drop out of Recall and AI index queries, and can be restored;
 *   - leaves alone, and reports, an item that was also learned from other memories: removing only this
 *     decision's part of it is a rewrite, which needs a model.
 *
 * An item a person edited is retracted too, and reported, because its only source was the decision.
 *
 * Usage:
 *   node x-pack/solutions/security/plugins/alertzero/scripts/poc_retract_learned_from_decision.js \
 *     --decision fp-decision-<hash> --ai-index <id>[,<id>...] [--space default] [--dry-run]
 *
 * Local stacks only: it uses the development login (`ES_USERNAME` / `ES_PASSWORD`, default
 * elastic / changeme) for both Elasticsearch and Kibana.
 */

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = args.indexOf(name);
  return i !== -1 && args[i + 1] ? args[i + 1] : fallback;
};
const DECISION_ID = flag('--decision', '');
const AI_INDICES = flag('--ai-index', '')
  .split(',')
  .map((id) => id.trim())
  .filter(Boolean);
const SPACE = flag('--space', 'default');
const KIBANA_URL = flag('--kibana', 'http://localhost:5601/kbn');
const ES_URL = flag('--es', 'http://localhost:9200');
const DRY_RUN = args.includes('--dry-run');

const DECISIONS_INDEX = '.ai-index-idx-security-triage-decisions';
const SESSION_MEMORY_DATA_STREAM = '.context-engine-session-memory';
const SESSION_MEMORY_URI_PREFIX = 'session-memory://';
const MEMORY_SOURCE = 'alertzero.alert_triage.decision';
const EDITED_BY_ATTRIBUTE = 'memory.edited_by';
const SPACE_PREFIX = SPACE === 'default' ? '' : `/s/${SPACE}`;
const AUTH = `Basic ${Buffer.from(
  `${process.env.ES_USERNAME ?? 'elastic'}:${process.env.ES_PASSWORD ?? 'changeme'}`
).toString('base64')}`;

const request = async (url, { method = 'GET', body, headers = {} } = {}) => {
  const response = await fetch(url, {
    method,
    headers: { Authorization: AUTH, 'Content-Type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  const json = text ? JSON.parse(text) : {};
  if (!response.ok) {
    throw new Error(`${method} ${url} -> ${response.status}: ${text.slice(0, 500)}`);
  }
  return json;
};

const es = (path, options) => request(`${ES_URL}${path}`, options);

const kibana = (path, { version = '2023-10-31', ...options } = {}) =>
  request(`${KIBANA_URL}${SPACE_PREFIX}${path}`, {
    ...options,
    headers: {
      'kbn-xsrf': 'poc',
      'x-elastic-internal-origin': 'kibana',
      'elastic-api-version': version,
      ...options.headers,
    },
  });

const esqlString = (value) => JSON.stringify(value);

const assertDecisionInactive = async () => {
  const { _source: decision } = await es(`/${DECISIONS_INDEX}/_doc/${DECISION_ID}`);
  const lifecycle = decision?.governance?.lifecycle?.status ?? 'active';
  const expired =
    decision?.expires_at !== undefined && Date.parse(decision.expires_at) <= Date.now();
  if (lifecycle === 'active' && !expired) {
    throw new Error(
      `${DECISION_ID} is still active; only a revoked or expired decision is retracted`
    );
  }
  return expired && lifecycle === 'active' ? 'expired' : lifecycle;
};

/** Every session memory learned from the decision, forgotten ones included. */
const findDecisionMemories = async () => {
  const response = await es(`/${SESSION_MEMORY_DATA_STREAM}/_search`, {
    method: 'POST',
    // The session memory store is a system data stream: reads must say they come from Kibana.
    headers: { 'X-elastic-product-origin': 'kibana' },
    body: {
      size: 100,
      query: {
        bool: {
          filter: [
            { term: { space: SPACE } },
            { term: { 'attributes.source': MEMORY_SOURCE } },
            { term: { 'attributes.decision_id': DECISION_ID } },
          ],
        },
      },
      _source: ['id'],
    },
  });
  return [...new Set(response.hits.hits.map(({ _source }) => _source.id))];
};

const readKi = async (aiIndexId, kiId) => {
  const { document } = await kibana(
    `/internal/context_engine/ai_index/${aiIndexId}/kis/${encodeURIComponent(kiId)}?index=${encodeURIComponent(`ai-index-idx-${aiIndexId}`)}`,
    { version: '1' }
  );
  return document;
};

/** The active items of an AI index that cite any of the memories. */
const findCitingKiIds = async (aiIndexId, memoryIds) => {
  const { columns, values } = await kibana('/api/context_engine/ai_index/_query', {
    method: 'POST',
    body: {
      query: [
        `FROM ai-index-idx-${aiIndexId}`,
        '| MV_EXPAND references.uri',
        `| WHERE references.uri IN (${memoryIds.map((id) => esqlString(`${SESSION_MEMORY_URI_PREFIX}${id}`)).join(', ')})`,
        '| STATS BY id',
        '| LIMIT 1000',
      ].join('\n'),
    },
  });
  const idColumn = columns.findIndex(({ name }) => name === 'id');
  return values.map((row) => row[idColumn]);
};

const derivedFrom = (ki) =>
  (ki.references ?? []).filter(({ relation }) => relation === 'derived_from').map(({ uri }) => uri);

const run = async () => {
  if (!DECISION_ID || AI_INDICES.length === 0) {
    throw new Error('--decision and --ai-index are required');
  }
  const status = await assertDecisionInactive();
  const memoryIds = await findDecisionMemories();
  console.log(
    `Decision ${DECISION_ID} is ${status}. Memories learned from it: ${memoryIds.join(', ') || 'none'}`
  );
  if (memoryIds.length === 0) return;

  if (!DRY_RUN) {
    const { results } = await kibana('/api/context_engine/memory/_forget', {
      method: 'POST',
      body: { ids: memoryIds },
    });
    for (const { id, outcome } of results) console.log(`  memory ${id}: ${outcome}`);
  }

  const decisionUris = new Set(memoryIds.map((id) => `${SESSION_MEMORY_URI_PREFIX}${id}`));
  for (const aiIndexId of AI_INDICES) {
    console.log(`\nAI index ${aiIndexId}`);
    const kiIds = await findCitingKiIds(aiIndexId, memoryIds);
    // Facts and entities first: deleting one also deletes its relationships.
    kiIds.sort(
      (a, b) => Number(a.startsWith('relationship-')) - Number(b.startsWith('relationship-'))
    );
    for (const kiId of kiIds) {
      // A relationship is deleted with its ends, and the KI route then reads it as missing.
      const ki = await readKi(aiIndexId, kiId).catch((error) => {
        if (String(error).includes('-> 404')) return undefined;
        throw error;
      });
      if (!ki) {
        console.log(`  ${kiId}: already deleted with the items it links`);
        continue;
      }
      if ((ki.governance?.lifecycle?.status ?? 'active') !== 'active') {
        console.log(`  ${kiId}: already ${ki.governance.lifecycle.status}`);
        continue;
      }
      const otherSources = derivedFrom(ki).filter((uri) => !decisionUris.has(uri));
      if (otherSources.length > 0) {
        console.log(
          `  ${kiId}: kept, also learned from ${otherSources.join(', ')}; needs a rewrite`
        );
        continue;
      }
      const edited =
        ki.attributes?.[EDITED_BY_ATTRIBUTE] !== undefined ? ' (a person edited it)' : '';
      if (DRY_RUN) {
        console.log(`  ${kiId}: would be retracted${edited}`);
        continue;
      }
      await kibana(
        `/internal/context_engine/ai_index/${aiIndexId}/kis/${encodeURIComponent(kiId)}?index=${encodeURIComponent(`ai-index-idx-${aiIndexId}`)}`,
        { method: 'DELETE', version: '1' }
      );
      console.log(`  ${kiId}: retracted${edited}`);
    }
  }
};

run().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
