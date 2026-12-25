'use strict';
// Loads the Insights_Testing alert dataset (security-team#20887: 8 attack episodes, 95 alert documents) into a stack,
// in ONE logsdb index per episode, and creates the detection rule that turns the documents into alerts.
// Derived from .columnar_test/insights_load.js of the columnar-index-mode worktree, restricted to the logsdb variant
// (no logsdb_columnar index, alerts only: the data/events files ep<N>data.ndjson are not loaded, AD does not read them).
//
//   node load_insights_logsdb.js [--dry-run] [--reset] [--mapping original|adapted] [--no-wait] [--wait-seconds 300]
// Env: ES_URL, KBN_URL, ES_USER, ES_PASSWORD (no defaults, nothing is read from files), INSIGHTS_DIR (default ~/Downloads/Insights_Testing).
// For a local stack with dev certificates: NODE_EXTRA_CA_CERTS=<repo>/src/platform/packages/shared/kbn-dev-utils/certs/ca.crt
//
// SAME as insights_import.sh: the ingest pipeline insights_pipeline (reused when it exists and is identical), the alert
// documents (loaded in file order through that pipeline), and the rule parameters taken from endpoint_alert.ndjson:
// rule_name_override 'message', severity_mapping and risk_score_mapping on event.severity / event.risk_score,
// timestamp_override 'event.ingested', max_signals 10000, query, language, name, description, tags, license, author.
// DIFFERS from it (each on purpose):
//   - index names insights-alerts-l-ep<N> (no date suffix) so that the episode is the end of the name and the rule and the
//     scorer cannot see an earlier load; index.mode logsdb (the import script creates standard indices); no
//     number_of_shards / number_of_replicas override (the import script sets none either).
//   - rule index pattern insights-alerts-l-* (the file has insights-alerts-*), a fixed rule_id of this loader (the file's
//     rule_id is the one the import script's rule gets, so a reset here can never delete that rule), schedule 1m with
//     look-back now-2h instead of 5m / now-600s (the documents are indexed BEFORE the rule is created here, the import
//     script creates the rule first; the 2 h look-back makes the first execution see all of them), enabled immediately.
//   - mapping: --mapping original (default) sends mapping.json unchanged, as the import script does. --mapping adapted
//     applies the columnar test's adaptation: (1) every `doc_values` key is removed (7 keyword fields with doc_values:false
//     such as process.Ext.memory_region.strings), (2) 7 `enabled:false` objects become `flattened`
//     (*.Ext.malware_classification.features, Target.process.thread.Ext.call_stack, Endpoint.policy.applied.artifacts), (3) 3
//     nested fields inside a nested field become plain objects (32 outer nested fields are kept). The counts are printed
//     by --dry-run. Why it exists: the columnar test needed it for logsdb_columnar; whether plain logsdb needs it is NOT
//     verified here (logsdb uses synthetic _source, which in Elasticsearch generally requires doc values for keyword
//     fields; if index creation fails with the original mapping, the error is printed and --mapping adapted is the fallback).
//     Of the 140 default AD allow-list fields only one is touched by the adaptation
//     (process.Ext.memory_region.malware_signature.primary.matches loses doc_values:false), read from the code, not measured.
//   - second runs: the loader refuses to write over an earlier load (indices, alerts, rule, different pipeline) and says what it
//     found; --reset removes only what this loader creates (its rule, insights-alerts-l-ep* indices, alerts whose
//     kibana.alert.ancestors.index matches insights-alerts-l-*) and loads again. An ENABLED rule named 'Endpoint Security
//     [Insights]' that is not this loader's (for example from insights_import.sh, index insights-alerts-*) also matches these
//     indices and would create a second set of alerts with other rule names: the loader refuses until you disable or delete it.
//   - after loading it waits for the alerts and checks them (95 alerts, one rule, per-episode counts, severity and distinct
//     rule names computed from the files: 85 critical + 10 high and 33 distinct names for this dataset).
// Not run against a stack by the author (no stack was used): only --dry-run and a throwaway HTTP mock were exercised.

const fs = require('fs');
const os = require('os');
const path = require('path');
const readline = require('readline');

const EPISODES = [1, 2, 3, 4, 5, 6, 7, 8];
const EXPECTED_DOCS = { 1: 9, 2: 11, 3: 32, 4: 16, 5: 5, 6: 5, 7: 6, 8: 11 }; // lines of ep<N>alerts.ndjson, 95 in total
// INSIGHTS_COPY (default l) loads a second, independent copy of the dataset under insights-alerts-<copy>-ep<N> with its own rule,
// for tests that need more than 95 alerts (W2 in note 06). The copies hold identical content, so a model can see the same attack twice.
const COPY = process.env.INSIGHTS_COPY || 'l';
const COPY_RULE_IDS = { l: '90de36ff-51f8-44ec-9e94-fdab94df172f', m: '90de36ff-51f8-44ec-9e94-fdab94df1731' };
if (!COPY_RULE_IDS[COPY]) throw new Error(`INSIGHTS_COPY must be one of ${Object.keys(COPY_RULE_IDS).join(', ')}`);
const INDEX_PREFIX = `insights-alerts-${COPY}-ep`;
const INDEX_PATTERN = `insights-alerts-${COPY}-*`;
const ALERTS_INDEX_PATTERN = '.alerts-security.alerts-*';
const PIPELINE = 'insights_pipeline';
const RULE_ID = COPY_RULE_IDS[COPY]; // the loader's own rule id (not the one of endpoint_alert.ndjson)
const RULE_NAME = COPY === 'l' ? 'Endpoint Security [Insights]' : `Endpoint Security [Insights ${COPY}]`;
const PIPELINE_BODY = {
  description: 'Ingest pipeline created by script',
  processors: [
    { date: { field: '@timestamp', formats: ['ISO8601'], output_format: "yyyy-MM-dd'T'HH:mm:ss.SSSSSSSSSXXX" } },
    { set: { field: 'event.ingested', value: '{{_ingest.timestamp}}' } },
    { set: { field: '@timestamp', value: '{{_ingest.timestamp}}' } },
  ],
};
const RULE_FIELDS_FROM_FILE = [
  'type', 'name', 'description', 'risk_score', 'severity', 'tags', 'author', 'license', 'false_positives', 'references',
  'threat', 'rule_name_override', 'timestamp_override', 'timestamp_override_fallback_disabled', 'severity_mapping',
  'risk_score_mapping', 'max_signals', 'query', 'language', 'filters', 'to',
];

// ---- arguments
const argv = process.argv.slice(2);
const has = (name) => argv.includes(name);
const valueOf = (name, fallback) => {
  const at = argv.indexOf(name);
  return at === -1 ? fallback : argv[at + 1];
};
const KNOWN_FLAGS = new Set(['--dry-run', '--reset', '--mapping', '--no-wait', '--wait-seconds', '--help']);
const unknown = argv.filter((item) => item.startsWith('--') && !KNOWN_FLAGS.has(item));
if (has('--help') || unknown.length > 0) {
  console.log('usage: node load_insights_logsdb.js [--dry-run] [--reset] [--mapping original|adapted] [--no-wait] [--wait-seconds 300]');
  process.exit(unknown.length > 0 ? 1 : 0);
}
const DRY_RUN = has('--dry-run');
const RESET = has('--reset');
const MAPPING_CHOICE = valueOf('--mapping', 'original');
const WAIT_SECONDS = Number(valueOf('--wait-seconds', '300'));
if (!['original', 'adapted'].includes(MAPPING_CHOICE) || !Number.isFinite(WAIT_SECONDS)) {
  console.error('--mapping must be original or adapted; --wait-seconds a number');
  process.exit(1);
}
const DIR = process.env.INSIGHTS_DIR || path.join(os.homedir(), 'Downloads', 'Insights_Testing');

// ---- mapping adaptation (the columnar test's), kept as an option
const adaptMapping = (mapping) => {
  const counts = { doc_values_removed: 0, enabled_false_to_flattened: 0, inner_nested_to_object: 0 };
  const adaptNode = (node, insideNested) => {
    const out = {};
    for (const [key, value] of Object.entries(node)) {
      if (key === 'doc_values') {
        counts.doc_values_removed += 1;
        continue;
      }
      if (key === 'properties') {
        out.properties = {};
        for (const [field, definition] of Object.entries(value)) {
          out.properties[field] = adaptField(definition, insideNested);
        }
        continue;
      }
      out[key] = value;
    }
    return out;
  };
  const adaptField = (definition, insideNested) => {
    if (definition.enabled === false) {
      counts.enabled_false_to_flattened += 1;
      return { type: 'flattened' };
    }
    let nested = insideNested;
    const copy = { ...definition };
    if (definition.type === 'nested') {
      if (insideNested) {
        counts.inner_nested_to_object += 1;
        delete copy.type;
      } else {
        nested = true;
      }
    }
    return adaptNode(copy, nested);
  };
  return { mapping: adaptNode(mapping, false), counts };
};

// ---- dataset
// INSIGHTS_DISTINCT=1 rewrites the identities in each document so that a second copy reads as a different environment:
// 64-hex hashes, UUIDs and long base64 ids are replaced by deterministic derived values, SRV hosts get a new number (+10) and the
// 172.31.x.y addresses a new third octet. The attack shapes, rule names and process names stay the same. For W2 in note 06.
const DISTINCT = process.env.INSIGHTS_DISTINCT === '1';
const crypto = require('crypto');
const derive = (text) => crypto.createHash('sha256').update(`${text}:${COPY}`).digest('hex');
const transformLine = (line) => {
  if (!DISTINCT) return line;
  // one pass, so a derived value is never rewritten again; the first alternative that matches at a position wins
  return line
    .replace(/[0-9a-f]{64}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[A-Za-z0-9+/]{40,}={0,2}/g, (m) => {
      const h = derive(m);
      if (/^[0-9a-f]{64}$/.test(m)) return h;
      if (m.length === 36 && m[8] === '-') return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
      const pad = (m.match(/=+$/) || [''])[0];
      return Buffer.from(h.repeat(3)).toString('base64').replace(/=+$/, '').slice(0, m.length - pad.length) + pad;
    })
    .replace(/SRV(WIN|NIX|MAC)(\d\d)/g, (_m, kind, n) => `SRV${kind}${String(Number(n) + 10).padStart(2, '0')}`)
    .replace(/\b172\.31\.(\d+)\.(\d+)\b/g, (_m, a, b) => `172.31.${(Number(a) + 100) % 250}.${b}`);
};
const readLines = async (file) => {
  const lines = [];
  const rl = readline.createInterface({ input: fs.createReadStream(file), crlfDelay: Infinity });
  for await (const line of rl) {
    if (line.trim()) lines.push(line);
  }
  return lines;
};

const readDataset = async () => {
  const docs = {};
  for (const episode of EPISODES) {
    const lines = (await readLines(path.join(DIR, `ep${episode}alerts.ndjson`))).map(transformLine);
    if (lines.length !== EXPECTED_DOCS[episode]) {
      throw new Error(`ep${episode}alerts.ndjson has ${lines.length} documents, expected ${EXPECTED_DOCS[episode]} (is INSIGHTS_DIR=${DIR} the Insights_Testing folder?)`);
    }
    docs[episode] = lines;
    lines.forEach((line, i) => {
      try {
        JSON.parse(line);
      } catch {
        throw new Error(`ep${episode}alerts.ndjson line ${i + 1} is not JSON`);
      }
    });
  }
  const ruleLine = (await readLines(path.join(DIR, 'endpoint_alert.ndjson')))[0];
  const rule = JSON.parse(ruleLine);
  const mapping = JSON.parse(fs.readFileSync(path.join(DIR, 'mapping.json'), 'utf8'));
  return { docs, rule, mapping };
};

// Expected alert content, computed from the files with the rule's own mappings.
const expectedFromData = (docs, rule) => {
  const severityByValue = new Map((rule.severity_mapping || []).map((entry) => [String(entry.value), entry.severity]));
  const severities = {};
  const names = new Set();
  for (const lines of Object.values(docs)) {
    for (const line of lines) {
      const doc = JSON.parse(line);
      const value = doc.event?.severity;
      const severity = severityByValue.get(String(value)) ?? rule.severity;
      severities[severity] = (severities[severity] || 0) + 1;
      names.add(typeof doc.message === 'string' && doc.message ? doc.message : rule.name);
    }
  }
  return { total: Object.values(docs).flat().length, severities, distinctRuleNames: names.size };
};

const buildRuleBody = (rule) => {
  const body = {};
  for (const field of RULE_FIELDS_FROM_FILE) {
    if (rule[field] !== undefined) body[field] = rule[field];
  }
  return {
    ...body,
    rule_id: RULE_ID,
    index: [INDEX_PATTERN],
    interval: '1m',
    from: 'now-2h',
    enabled: true,
  };
};

// ---- HTTP
const makeClient = () => {
  const { ES_URL, KBN_URL, ES_USER, ES_PASSWORD } = process.env;
  if (!ES_URL || !KBN_URL || !ES_USER || !ES_PASSWORD) {
    throw new Error('Set ES_URL, KBN_URL, ES_USER and ES_PASSWORD (there are no defaults)');
  }
  const headers = {
    Authorization: `Basic ${Buffer.from(`${ES_USER}:${ES_PASSWORD}`).toString('base64')}`,
    'Content-Type': 'application/json',
    'kbn-xsrf': 'true',
    'elastic-api-version': '2023-10-31',
  };
  const trim = (url) => url.replace(/\/+$/, '');
  const request = async (base, method, urlPath, body, { ndjson = false, allow = [] } = {}) => {
    let response;
    try {
      response = await fetch(trim(base) + urlPath, {
        method,
        headers: ndjson ? { ...headers, 'Content-Type': 'application/x-ndjson' } : headers,
        body: body === undefined ? undefined : ndjson ? body : JSON.stringify(body),
        signal: AbortSignal.timeout(120000),
      });
    } catch (error) {
      const code = error?.cause?.code || '';
      const hint = /CERT|SELF_SIGNED|TLS/i.test(code)
        ? ' (certificate: for dev certificates set NODE_EXTRA_CA_CERTS=<repo>/src/platform/packages/shared/kbn-dev-utils/certs/ca.crt)'
        : '';
      throw new Error(`${method} ${urlPath} failed: ${error.message}${code ? ` ${code}` : ''}${hint}`);
    }
    const json = await response.json().catch(() => ({}));
    if (!response.ok && !allow.includes(response.status)) {
      throw new Error(`${method} ${urlPath} -> ${response.status} ${JSON.stringify(json).slice(0, 600)}`);
    }
    return { status: response.status, body: json };
  };
  return {
    es: (method, urlPath, body, options) => request(ES_URL, method, urlPath, body, options),
    kbn: (method, urlPath, body, options) => request(KBN_URL, method, urlPath, body, options),
  };
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const ancestorsQuery = (pattern) => ({ wildcard: { 'kibana.alert.ancestors.index': pattern } });

// ---- pre-flight (read only)
const preflight = async (client, expectedPipelineBody) => {
  const found = { ownIndices: [], otherIndices: [], ownAlerts: 0, otherAlerts: 0, ownRule: null, otherRules: [], pipeline: 'missing' };
  const indices = (await client.es('GET', '/_cat/indices/insights-alerts-*?h=index&format=json&expand_wildcards=all')).body;
  for (const { index } of Array.isArray(indices) ? indices : []) {
    (index.startsWith(INDEX_PREFIX) ? found.ownIndices : found.otherIndices).push(index);
  }
  const countOf = async (pattern) => (await client.es('POST', `/${ALERTS_INDEX_PATTERN}/_count`, { query: ancestorsQuery(pattern) })).body.count ?? 0;
  found.ownAlerts = await countOf(INDEX_PATTERN);
  found.otherAlerts = (await countOf('insights-alerts-*')) - found.ownAlerts;
  const query = new URLSearchParams({ page: '1', per_page: '100', filter: `alert.attributes.name:"${RULE_NAME}"` });
  const rules = (await client.kbn('GET', `/api/detection_engine/rules/_find?${query}`)).body.data || [];
  for (const rule of rules) {
    if (rule.rule_id === RULE_ID) found.ownRule = rule;
    else found.otherRules.push(rule);
  }
  const pipeline = await client.es('GET', `/_ingest/pipeline/${PIPELINE}`, undefined, { allow: [404] });
  if (pipeline.status === 200) {
    const existing = pipeline.body[PIPELINE];
    found.pipeline = JSON.stringify(existing?.processors) === JSON.stringify(expectedPipelineBody.processors) ? 'same' : 'different';
  }
  return found;
};

const describeFound = (found) => {
  const lines = [];
  if (found.ownIndices.length) lines.push(`indices from an earlier load: ${found.ownIndices.join(', ')}`);
  if (found.ownAlerts) lines.push(`${found.ownAlerts} alerts whose source index matches ${INDEX_PATTERN}`);
  if (found.ownRule) lines.push(`this loader's rule ${found.ownRule.id} (rule_id ${RULE_ID}, enabled ${found.ownRule.enabled})`);
  if (found.pipeline === 'different') lines.push(`an ingest pipeline ${PIPELINE} with other processors`);
  return lines;
};

const blockers = (found) => {
  const lines = [];
  for (const rule of found.otherRules.filter((item) => item.enabled)) {
    lines.push(`an ENABLED rule named '${RULE_NAME}' that is not this loader's (id ${rule.id}, rule_id ${rule.rule_id}, index ${JSON.stringify(rule.index)}): it would also create alerts from these indices with other rule names and severities; disable or delete it, then run again`);
  }
  return lines;
};

const warnings = (found) => {
  const lines = [];
  for (const rule of found.otherRules.filter((item) => !item.enabled)) lines.push(`a disabled rule named '${RULE_NAME}' exists (id ${rule.id}); leave it disabled`);
  if (found.otherIndices.length) lines.push(`other insights-alerts-* indices exist (${found.otherIndices.join(', ')}); not touched`);
  if (found.otherAlerts > 0) lines.push(`${found.otherAlerts} alerts from other insights-alerts-* indices exist; not touched (they do not match ${INDEX_PATTERN})`);
  return lines;
};

// ---- reset: only what this loader creates
const reset = async (client, found) => {
  if (found.ownRule) {
    await client.kbn('DELETE', `/api/detection_engine/rules?rule_id=${encodeURIComponent(RULE_ID)}`);
    console.log(`deleted rule ${found.ownRule.id}`);
  }
  for (const index of found.ownIndices) {
    await client.es('DELETE', `/${encodeURIComponent(index)}`);
    console.log(`deleted index ${index}`);
  }
  const removed = (
    await client.es('POST', `/${ALERTS_INDEX_PATTERN}/_delete_by_query?conflicts=proceed&refresh=true&wait_for_completion=true`, { query: ancestorsQuery(INDEX_PATTERN) })
  ).body;
  console.log(`deleted ${removed.deleted ?? 0} alerts (version conflicts ${removed.version_conflicts ?? 0})`);
};

// ---- load
const bulkIndex = async (client, index, lines) => {
  const body = lines.map((line) => `{"index":{"_index":"${index}"}}\n${line}\n`).join('');
  const { body: result } = await client.es('POST', `/_bulk?pipeline=${PIPELINE}`, body, { ndjson: true });
  if (result.errors) {
    throw new Error(`bulk errors in ${index}: ${JSON.stringify(result.items.find((item) => item.index?.error)).slice(0, 500)}`);
  }
  if (result.items.length !== lines.length) {
    throw new Error(`bulk into ${index} returned ${result.items.length} items for ${lines.length} documents`);
  }
  return result.items.length;
};

const verifyAlerts = async (client, expected) => {
  const { body } = await client.es('POST', `/${ALERTS_INDEX_PATTERN}/_search`, {
    size: 0,
    track_total_hits: true,
    query: ancestorsQuery(INDEX_PATTERN),
    aggs: {
      severity: { terms: { field: 'kibana.alert.severity', size: 10 } },
      rule_names: { cardinality: { field: 'kibana.alert.rule.name', precision_threshold: 1000 } },
      rules: { terms: { field: 'kibana.alert.rule.uuid', size: 10 } },
      per_index: { terms: { field: 'kibana.alert.ancestors.index', size: 50 } },
    },
  });
  const severity = Object.fromEntries(body.aggregations.severity.buckets.map((bucket) => [bucket.key, bucket.doc_count]));
  const perIndex = Object.fromEntries(body.aggregations.per_index.buckets.map((bucket) => [bucket.key, bucket.doc_count]));
  const problems = [];
  const total = body.hits.total.value;
  if (total !== expected.total) problems.push(`alerts: ${total}, expected ${expected.total}`);
  if (body.aggregations.rules.buckets.length !== 1) problems.push(`alerts come from ${body.aggregations.rules.buckets.length} rules, expected 1`);
  if (JSON.stringify(Object.entries(severity).sort()) !== JSON.stringify(Object.entries(expected.severities).sort())) {
    problems.push(`severity ${JSON.stringify(severity)}, expected ${JSON.stringify(expected.severities)}`);
  }
  if (body.aggregations.rule_names.value !== expected.distinctRuleNames) {
    problems.push(`distinct kibana.alert.rule.name ${body.aggregations.rule_names.value}, expected ${expected.distinctRuleNames}`);
  }
  for (const episode of EPISODES) {
    const got = perIndex[`${INDEX_PREFIX}${episode}`] || 0;
    if (got !== EXPECTED_DOCS[episode]) problems.push(`ep${episode}: ${got} alerts, expected ${EXPECTED_DOCS[episode]}`);
  }
  return { total, severity, ruleNames: body.aggregations.rule_names.value, perIndex, problems };
};

const main = async () => {
  const { docs, rule, mapping } = await readDataset();
  const expected = expectedFromData(docs, rule);
  const { mapping: adapted, counts } = adaptMapping(mapping);
  const ruleBody = buildRuleBody(rule);
  const mappings = MAPPING_CHOICE === 'adapted' ? adapted : mapping;
  const settings = { 'index.mode': 'logsdb', 'index.mapping.total_fields.limit': '6000' };
  console.log(`dataset ${DIR}: ${expected.total} alert documents, per episode ${EPISODES.map((n) => docs[n].length).join(' ')}`);
  console.log(`expected alerts: severity ${JSON.stringify(expected.severities)}, ${expected.distinctRuleNames} distinct rule names (from the message field)`);
  console.log(`mapping: ${MAPPING_CHOICE}; the adaptation would change ${JSON.stringify(counts)}`);

  if (DRY_RUN) {
    console.log('dry run: nothing is sent. index settings', JSON.stringify(settings));
    console.log('indices', EPISODES.map((n) => `${INDEX_PREFIX}${n}`).join(', '));
    console.log('rule body', JSON.stringify(ruleBody));
    return;
  }

  const client = makeClient();
  const found = await preflight(client, PIPELINE_BODY);
  const existing = describeFound(found);
  for (const line of warnings(found)) console.warn(`WARNING: ${line}`);
  const blocking = blockers(found);
  if (blocking.length > 0) {
    throw new Error(`refusing to load:\n  ${blocking.join('\n  ')}`);
  }
  if (existing.length > 0 && !RESET) {
    throw new Error(`an earlier load exists, nothing was changed:\n  ${existing.join('\n  ')}\nRun again with --reset to remove exactly these (this loader's rule, indices, alerts) and load again.`);
  }
  if (existing.length > 0) {
    console.log(`--reset: removing\n  ${existing.join('\n  ')}`);
    await reset(client, found);
  }

  if (found.pipeline !== 'same') {
    await client.es('PUT', `/_ingest/pipeline/${PIPELINE}`, PIPELINE_BODY);
    console.log(`pipeline ${PIPELINE} ${found.pipeline === 'missing' ? 'created' : 'replaced'}`);
  } else {
    console.log(`pipeline ${PIPELINE} exists and is identical, reused`);
  }

  const started = Date.now();
  let indexed = 0;
  for (const episode of EPISODES) {
    const index = `${INDEX_PREFIX}${episode}`;
    try {
      await client.es('PUT', `/${index}`, { settings, mappings });
    } catch (error) {
      const hint = MAPPING_CHOICE === 'original' ? '\nIf this is a mapping error, retry with --mapping adapted (see the header of this file).' : '';
      throw new Error(`${error.message}${hint}`);
    }
    indexed += await bulkIndex(client, index, docs[episode]);
  }
  await client.es('POST', `/${INDEX_PATTERN}/_refresh`);
  const counted = (await client.es('GET', `/${INDEX_PATTERN}/_count`)).body.count;
  console.log(`indexed ${indexed} alert-source documents in ${((Date.now() - started) / 1000).toFixed(0)}s; ${counted} countable`);
  if (counted !== expected.total) {
    throw new Error(`${counted} documents countable after the refresh, expected ${expected.total}`);
  }

  const created = await client.kbn('POST', '/api/detection_engine/rules', ruleBody, { allow: [409] });
  if (created.status === 409) {
    throw new Error(`rule ${RULE_ID} already exists (409): ${JSON.stringify(created.body).slice(0, 300)}; run with --reset`);
  }
  console.log(`rule created ${created.body.id} (rule_id ${RULE_ID}, index ${INDEX_PATTERN}, 1m, now-2h)`);

  if (has('--no-wait')) {
    console.log('not waiting for the alerts (--no-wait). Check: 95 alerts, severity critical 85 / high 10, 33 distinct kibana.alert.rule.name, one rule.');
    return;
  }
  const deadline = Date.now() + WAIT_SECONDS * 1000;
  let alerts = 0;
  while (Date.now() < deadline) {
    alerts = (await client.es('POST', `/${ALERTS_INDEX_PATTERN}/_count`, { query: ancestorsQuery(INDEX_PATTERN) })).body.count ?? 0;
    if (alerts >= expected.total) break;
    console.log(`  waiting for alerts: ${alerts} of ${expected.total}`);
    await sleep(10000);
  }
  const result = await verifyAlerts(client, expected);
  console.log(`alerts ${result.total}, severity ${JSON.stringify(result.severity)}, distinct rule names ${result.ruleNames}`);
  if (result.problems.length > 0) {
    console.error(`ACCEPTANCE CHECK FAILED:\n  ${result.problems.join('\n  ')}`);
    process.exit(2);
  }
  console.log('acceptance check ok (95 alerts, one rule, per-episode counts, severity and rule names as computed from the files)');
};

main().catch((error) => {
  console.error(`LOADER ERROR ${error.message}`);
  process.exit(1);
});
