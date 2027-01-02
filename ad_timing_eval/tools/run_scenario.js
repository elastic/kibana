'use strict';
// Driver for one measurement run (security-team#20887). Runs only against the stack the user points it at.
//
//   node run_scenario.js --import                       # once per stack: creates the pilot workflow, saves its id
//   node run_scenario.js --scenario S1 --mode graph --pattern 'insights-alerts-l-*' --size 95 --expect-alerts 95 --repeat 1
//   node run_scenario.js --scenario S2 --mode pipeline --pattern 'insights-alerts-l-ep5' --size 100 --expect-alerts 5 --repeat 1
//   node run_scenario.js --dry-run --mode graph ...     # prints the inputs; makes no request and needs no env
//
// Env:
//   KBN_URL                       e.g. http://localhost:5601 (include the base path if any; no trailing slash)
//   KBN_USER + KBN_PASSWORD       (falls back to ES_USER + ES_PASSWORD) or KBN_API_KEY
//   CONNECTOR                     connector id under test
//   MODEL_LABEL                   short label for file names, e.g. sonnet or gpt6sol
//   ENV_LABEL                     local | ech
// Flags: --scenario --mode graph|pipeline --pattern --size N --repeat N --variant LABEL --expect-alerts N
//        --timeout-min N (default 40) --force (overwrite run dir) --dry-run --note "text"
//        --cancel-on-timeout (cancel the pilot execution when the driver gives up waiting)
//        --import [--use-existing]   (--use-existing saves the id of the pilot workflow that already exists)
//
// Writes data/runs/<runId>/run.json and raw/*.json. Fields this driver cannot see (visits, tokens, per-call times)
// stay null; they are filled from the log parser or OTel traces later.
//
// What the driver relies on (read from the Kibana code, not yet confirmed on a real stack):
//  - A step with `timeout:` gets a wrapper record (stepType step_level_timeout, same stepId, no output) listed
//    BEFORE the step's own record. Every lookup below skips wrappers.
//  - security.attack-discovery.run starts retrieval, generation and validation as separate executions that are not
//    children of the pilot execution, so GET .../children is not used. Their ids come from the generation record
//    (GET /api/attack_discovery/generations/<execution_uuid>), with the internal tracking route as a second source.
//  - A run is only given status `completed` when the records it is scored from exist and have output. Otherwise the
//    status is an explicit error value (incomplete_record, unexpected_alert_count) and quality is not scored.
// Exit code: 0 only for status `completed`; 2 for any other recorded status; 1 when nothing could be recorded.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { scoreDiscoveries, loadMap, DATA_DIR } = require('./score_quality');

const WORKFLOW_ID_FILE = process.env.WORKFLOW_ID_FILE || path.join(DATA_DIR, 'workflow_id.json'); // set per stack when two stacks are used at once
const MANIFEST_FILE = process.env.MANIFEST_FILE || path.join(DATA_DIR, 'manifest.json');
const PILOT_WORKFLOW_ID = process.env.PILOT_WORKFLOW_ID || 'ad-generation-timing-pilot'; // a deleted workflow keeps its id reserved: set another id to import again
const PUBLIC_API_VERSION = '2023-10-31';
const INTERNAL_API_VERSION = '1';
const FETCH_TIMEOUT_MS = 60 * 1000;
const POLL_INTERVAL_MS = 3000;
const DEFAULT_SIZE = 100;
// completed, failed, cancelled, skipped and timed_out are the engine's terminal statuses. A step-level timeout ends the
// workflow as `failed` with error type TimeoutError (`timed_out` is the workflow-level timeout).
const TERMINAL = new Set(['completed', 'failed', 'cancelled', 'timed_out', 'skipped']);
// A step with `timeout:` also gets a wrapper record with the SAME stepId that is listed BEFORE the real record.
const WRAPPER_STEP_TYPES = new Set(['step_level_timeout', 'workflow_level_timeout']);
// discoveries/generation.yaml gives generate_discoveries a 10 minute timeout; the pilot's graph_generate has 30.
const WORKER_GENERATE_TIMEOUT_MS = 10 * 60 * 1000;
const LOG_PAGE_SIZE = 100; // the logs route rejects size > 100 and page * size > 10000
const LOG_MAX_PAGES = 100;
const BOOLEAN_FLAGS = new Set(['import', 'use-existing', 'force', 'dry-run', 'cancel-on-timeout']);
const VALUE_FLAGS = new Set(['scenario', 'mode', 'pattern', 'size', 'repeat', 'variant', 'expect-alerts', 'timeout-min', 'note', 'gate']);
const LABEL_RE = /^[A-Za-z0-9._-]+$/;

const pickStep = (stepExecutions, id) => {
  const records = (stepExecutions || []).filter((step) => step.stepId === id && !WRAPPER_STEP_TYPES.has(step.stepType));
  return records[records.length - 1];
};

const parseArgs = (argv) => {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith('--')) {
      throw new Error(`Unexpected argument "${token}"`);
    }
    const key = token.slice(2);
    if (BOOLEAN_FLAGS.has(key)) {
      args[key] = true;
    } else if (VALUE_FLAGS.has(key)) {
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) {
        throw new Error(`--${key} needs a value`);
      }
      args[key] = next;
      i += 1;
    } else {
      throw new Error(`Unknown flag --${key}`);
    }
  }
  return args;
};

const positiveInt = (name, value, fallback) => {
  if (value === undefined) {
    return fallback;
  }
  if (!/^\d+$/.test(String(value)) || Number(value) < 1) {
    throw new Error(`--${name} must be a positive integer, got "${value}"`);
  }
  return Number(value);
};

const label = (name, value) => {
  if (!LABEL_RE.test(value)) {
    throw new Error(`${name} "${value}" may only contain letters, digits, ".", "_" and "-" (it is used in file names)`);
  }
  return value;
};

const requireEnv = (name) => {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Set ${name}`);
  }
  return value;
};

const baseUrl = () => {
  const value = requireEnv('KBN_URL');
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error('KBN_URL is not a valid URL (example: http://localhost:5601, with the base path if there is one)');
  }
  if (!/^https?:$/.test(parsed.protocol)) {
    throw new Error('KBN_URL must start with http:// or https://');
  }
  if (parsed.username || parsed.password) {
    throw new Error('KBN_URL must not contain credentials; use KBN_USER and KBN_PASSWORD or KBN_API_KEY');
  }
  if (value.endsWith('/')) {
    throw new Error('KBN_URL must not end with "/" (every request path is appended to it)');
  }
  return value;
};

const authHeader = () => {
  if (process.env.KBN_API_KEY) {
    return `ApiKey ${process.env.KBN_API_KEY}`;
  }
  const user = process.env.KBN_USER || process.env.ES_USER;
  const password = process.env.KBN_PASSWORD || process.env.ES_PASSWORD;
  if (!user || !password) {
    throw new Error('Set KBN_USER and KBN_PASSWORD (or ES_USER/ES_PASSWORD, or KBN_API_KEY)');
  }
  return `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}`;
};

// Public routes take the 2023-10-31 version; the one internal route used (tracking) takes version 1 and needs the
// internal-origin header. A thrown error carries `status` for HTTP errors; network errors and timeouts have none.
const call = async (method, urlPath, body, { internal = false } = {}) => {
  const headers = {
    Authorization: authHeader(),
    'Content-Type': 'application/json',
    'kbn-xsrf': 'true',
    'elastic-api-version': internal ? INTERNAL_API_VERSION : PUBLIC_API_VERSION,
  };
  if (internal) {
    headers['x-elastic-internal-origin'] = 'kibana';
  }
  let response;
  try {
    response = await fetch(`${baseUrl()}${urlPath}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
  } catch (cause) {
    throw new Error(`${method} ${urlPath} -> ${cause.name}: ${cause.message}`);
  }
  const text = await response.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    json = { raw: text.slice(0, 500) };
  }
  if (!response.ok) {
    const error = new Error(`${method} ${urlPath} -> ${response.status} ${JSON.stringify(json).slice(0, 500)}`);
    error.status = response.status;
    throw error;
  }
  return json;
};

// The episode map is stored per ENV_LABEL by newer versions of score_quality.js and in one file by older ones; passing
// the label works with both. A map that cannot be read is reported and treated as missing.
const readEpisodeMap = (envLabel) => {
  try {
    return loadMap(envLabel);
  } catch (error) {
    console.warn(`WARNING: episode map not usable: ${error.message.slice(0, 200)}`);
    return null;
  }
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const writeJson = (file, value) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value ?? null, null, 2));
};
const msBetween = (from, to) => {
  const start = from ? Date.parse(from) : NaN;
  const end = to ? Date.parse(to) : NaN;
  return Number.isNaN(start) || Number.isNaN(end) ? null : end - start;
};
const seconds = (ms) => (ms != null ? `${(ms / 1000).toFixed(1)}s` : 'n/a');

const importWorkflow = async (args) => {
  const yaml = fs.readFileSync(path.join(__dirname, 'ad_timing_pilot.yaml'), 'utf8');
  let saved;
  if (args['use-existing']) {
    saved = await call('GET', `/api/workflows/workflow/${PILOT_WORKFLOW_ID}`);
  } else {
    try {
      // A fixed id makes a second import a clear conflict instead of a silent second copy.
      saved = await call('POST', '/api/workflows/workflow', { yaml, id: PILOT_WORKFLOW_ID });
    } catch (error) {
      if (error.status === 409) {
        throw new Error(
          `A workflow with id ${PILOT_WORKFLOW_ID} already exists on this stack, possibly with an older YAML. ` +
            `To replace it, delete it (Workflows UI, or DELETE /api/workflows/workflow/${PILOT_WORKFLOW_ID}) and run --import again. ` +
            'To use it as it is, run --import --use-existing.'
        );
      }
      throw error;
    }
  }
  // The create route answers 200 for a YAML that fails validation: it stores the workflow as not valid and disabled.
  if (saved.valid !== true || saved.enabled !== true) {
    throw new Error(
      `workflow ${saved.id} exists but is not runnable (valid=${saved.valid}, enabled=${saved.enabled}). ` +
        'Open it in the Workflows UI to see the validation errors (a typical cause: the discoveries step types are not registered, ' +
        'see README "Before the first run"), delete it and run --import again.'
    );
  }
  const kibana = baseUrl();
  writeJson(WORKFLOW_ID_FILE, { id: saved.id, name: saved.name, kibana });
  console.log(`workflow ready: ${saved.id} (saved to ${WORKFLOW_ID_FILE}); delete it from the stack when the campaign is over`);

  // Minimal manifest (best effort): which stack and which YAML the runs belong to.
  let stack = null;
  try {
    const status = await call('GET', '/api/status');
    stack = { version: status?.version?.number ?? null, buildHash: status?.version?.build_hash ?? null, buildNumber: status?.version?.build_number ?? null };
  } catch (error) {
    console.warn(`WARNING: stack version not recorded in manifest.json: ${error.message.slice(0, 120)}`);
  }
  // With --use-existing the stored workflow may carry an older YAML than the local file: hash what the stack holds.
  const stackYaml = args['use-existing'] ? saved.yaml : yaml;
  writeJson(MANIFEST_FILE, {
    importedAt: new Date().toISOString(),
    env: process.env.ENV_LABEL || 'local',
    kibana,
    workflowId: saved.id,
    pilotYamlSha256: typeof stackYaml === 'string' ? crypto.createHash('sha256').update(stackYaml).digest('hex') : null,
    stack,
  });
};

const getWorkflowId = () => {
  if (!fs.existsSync(WORKFLOW_ID_FILE)) {
    throw new Error('No workflow id saved; run with --import first');
  }
  const saved = JSON.parse(fs.readFileSync(WORKFLOW_ID_FILE, 'utf8'));
  if (saved.kibana && saved.kibana !== process.env.KBN_URL) {
    throw new Error(`workflow_id.json belongs to ${saved.kibana}, not ${process.env.KBN_URL}; delete it and --import again`);
  }
  return saved.id;
};

// Confirms that the stack answers, the credentials work, and the saved workflow is still there and runnable.
const checkWorkflow = async (workflowId) => {
  let workflow;
  try {
    workflow = await call('GET', `/api/workflows/workflow/${encodeURIComponent(workflowId)}`);
  } catch (error) {
    if (error.status === 404) {
      throw new Error(`workflow ${workflowId} not found in this space (deleted, wrong space, or no read access); run --import again`);
    }
    throw error;
  }
  if (workflow.valid !== true || workflow.enabled !== true) {
    throw new Error(`workflow ${workflowId} is not runnable (valid=${workflow.valid}, enabled=${workflow.enabled}); see README "Before the first run"`);
  }
};

const fetchAnonymizationFields = async () => {
  const found = await call('GET', '/api/security_ai_assistant/anonymization_fields/_find?page=1&per_page=1000');
  const fields = (found.data || []).map((field) => ({
    id: String(field.id),
    field: field.field,
    allowed: field.allowed === true,
    anonymized: field.anonymized === true,
  }));
  // The pipeline arm stops with an error in the same situation, so the arms must not differ here.
  if (fields.length === 0 || !fields.some((field) => field.allowed)) {
    throw new Error('No allowed anonymization fields in this space (open the AI Assistant settings once so the defaults are created, then retry)');
  }
  return fields;
};

// While the workflow runs, read only its status: step outputs can be large and reading them every few seconds loads the
// stack under test. One read with outputs follows the terminal status (steps are written before the terminal status).
const pollExecution = async (executionId, deadline) => {
  const base = `/api/workflows/executions/${encodeURIComponent(executionId)}`;
  let last;
  let notFound = 0;
  let transient = 0;
  while (Date.now() < deadline) {
    await sleep(POLL_INTERVAL_MS);
    try {
      last = await call('GET', `${base}?includeInput=false&includeOutput=false&omitStepExecutions=true`);
      notFound = 0;
      transient = 0;
    } catch (error) {
      if (error.status === 404) {
        notFound += 1;
        if (notFound >= 10) {
          throw new Error(`execution ${executionId} still not found after ${notFound} polls (wrong space, or no read access to this workflow?)`);
        }
      } else if (error.status === undefined || error.status >= 500) {
        transient += 1;
        console.warn(`WARNING: poll failed (${transient}/5): ${error.message.slice(0, 160)}`);
        if (transient >= 5) {
          throw new Error(`execution ${executionId}: 5 polls in a row failed; it may still be running on the stack (last: ${error.message.slice(0, 160)})`);
        }
      } else {
        throw error;
      }
      continue;
    }
    if (TERMINAL.has(last.status)) {
      const full = await call('GET', `${base}?includeInput=false&includeOutput=true`);
      return { execution: full, timedOutWaiting: false };
    }
  }
  if (!last) {
    throw new Error(`no poll of execution ${executionId} succeeded before the driver timeout; it may still be running on the stack`);
  }
  const partial = await call('GET', `${base}?includeInput=false&includeOutput=true`).catch(() => last);
  return { execution: partial, timedOutWaiting: true };
};

const stepSummary = (step) => ({
  stepId: step.stepId,
  type: step.stepType,
  wrapper: WRAPPER_STEP_TYPES.has(step.stepType),
  status: step.status,
  ms: step.executionTimeMs ?? null,
  startedAt: step.startedAt ?? null,
  finishedAt: step.finishedAt ?? null,
});

// Run ids of the sub-workflows that security.attack-discovery.run started. They are not children of the pilot
// execution. The generation record is built from the event log, which can lag the workflow, so retry until the
// validation reference shows up when one is expected.
const refsFromRecord = (record) => {
  const tracking = record?.generation?.workflow_executions || {};
  const byPhase = { retrieval: tracking.alertRetrieval, gate: tracking.gate, generation: tracking.generation, validation: tracking.validation };
  return Object.entries(byPhase).flatMap(([phase, refs]) =>
    [].concat(refs || []).filter((ref) => ref?.workflowRunId).map((ref) => ({ phase, workflowId: ref.workflowId ?? null, workflowName: ref.workflowName ?? null, workflowRunId: ref.workflowRunId }))
  );
};

const refsFromTracking = (tracking) => {
  const byPhase = { retrieval: tracking?.alert_retrieval, gate: tracking?.gate, generation: tracking?.generation, validation: tracking?.validation };
  return Object.entries(byPhase).flatMap(([phase, refs]) =>
    [].concat(refs || []).filter((ref) => ref?.workflow_run_id).map((ref) => ({ phase, workflowId: ref.workflow_id ?? null, workflowName: null, workflowRunId: ref.workflow_run_id }))
  );
};

const fetchPhaseRefs = async (runUuid, expectValidation, warnings) => {
  const id = encodeURIComponent(runUuid);
  let record = null;
  let refs = [];
  for (let attempt = 0; attempt < 10; attempt += 1) {
    try {
      record = await call('GET', `/api/attack_discovery/generations/${id}?enable_field_rendering=false&with_replacements=true`);
    } catch (error) {
      if (error.status !== 404) {
        warnings.push(`generation record not read: ${error.message.slice(0, 160)}`);
        break;
      }
    }
    refs = refsFromRecord(record);
    if (refs.some((ref) => ref.phase === 'generation') && (!expectValidation || refs.some((ref) => ref.phase === 'validation'))) {
      return { record, refs, source: 'generation record' };
    }
    await sleep(2000);
  }
  // Second source: the internal tracking route (event log, bound to the user who ran the workflow).
  let source = 'generation record';
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const tracking = await call('GET', `/internal/attack_discovery/executions/${id}/tracking`, undefined, { internal: true });
      const trackingRefs = refsFromTracking(tracking);
      for (const ref of trackingRefs) {
        if (!refs.some((known) => known.phase === ref.phase && known.workflowRunId === ref.workflowRunId)) {
          refs.push(ref);
          source = 'generation record + tracking route';
        }
      }
      break;
    } catch (error) {
      if (error.status !== 404) {
        warnings.push(`tracking route not read: ${error.message.slice(0, 160)}`);
        break;
      }
      await sleep(2000);
    }
  }
  return { record, refs, source };
};

const fetchChildExecutions = async (refs) => {
  const children = [];
  for (const ref of refs) {
    try {
      const execution = await call('GET', `/api/workflows/executions/${encodeURIComponent(ref.workflowRunId)}?includeInput=false&includeOutput=false`);
      children.push({ ...ref, execution });
    } catch (error) {
      // A missing execution (or one the user may not read: managed workflows need their own privilege) is "not available", not zero.
      children.push({ ...ref, execution: null, error: error.message.slice(0, 200) });
    }
  }
  return children;
};

const getLogs = async (executionId, warnings) => {
  const logs = [];
  try {
    for (let page = 1; page <= LOG_MAX_PAGES; page += 1) {
      const found = await call(
        'GET',
        `/api/workflows/executions/${encodeURIComponent(executionId)}/logs?size=${LOG_PAGE_SIZE}&page=${page}&sortField=timestamp&sortOrder=asc`
      );
      logs.push(...(found.logs || []));
      if (logs.length >= (found.total ?? 0) || (found.logs || []).length === 0) {
        return { total: found.total ?? logs.length, logs };
      }
    }
    warnings.push(`logs of ${executionId} cut at ${logs.length} lines (the route allows page * size up to 10000)`);
    return { total: logs.length, logs, truncated: true };
  } catch (error) {
    warnings.push(`logs of ${executionId} not captured: ${error.message.slice(0, 160)}`);
    return { error: error.message.slice(0, 200), logs };
  }
};

// Share of a discovery's alert ids per episode, taken from the scorer's per-discovery entry when it has that shape.
const episodeSharesOf = (entry) =>
  Array.isArray(entry?.episodes)
    ? Object.fromEntries(entry.episodes.filter((item) => item && typeof item.share === 'number').map((item) => [item.episode, Number(item.share.toFixed(3))]))
    : null;

const normalizeDiscovery = (discovery) => ({
  title: discovery.title ?? null,
  alertIds: discovery.alert_ids ?? discovery.alertIds ?? [],
});

const main = async () => {
  const args = parseArgs(process.argv.slice(2));
  if (args.import) {
    return importWorkflow(args);
  }

  const scenario = label('--scenario', args.scenario || 'S1');
  const variant = args.variant ? label('--variant', args.variant) : null;
  const mode = args.mode || 'pipeline';
  if (mode !== 'graph' && mode !== 'pipeline' && mode !== 'structured' && mode !== 'agent') {
    throw new Error(`--mode must be graph, pipeline, structured or agent, got "${mode}"`);
  }
  const structuredLike = mode === 'structured' || mode === 'agent';
  const graphLike = mode === 'graph' || structuredLike;
  const pattern = args.pattern || 'insights-alerts-l-*';
  const size = positiveInt('size', args.size, DEFAULT_SIZE);
  const repeat = positiveInt('repeat', args.repeat, 1);
  const expectedAlerts = positiveInt('expect-alerts', args['expect-alerts'], null);
  const timeoutMs = positiveInt('timeout-min', args['timeout-min'], 40) * 60 * 1000;
  const model = label('MODEL_LABEL', process.env.MODEL_LABEL || 'model');
  const envLabel = label('ENV_LABEL', process.env.ENV_LABEL || 'local');
  const runId = [scenario, variant, envLabel, model, mode, size !== DEFAULT_SIZE ? `n${size}` : null, `r${String(repeat).padStart(2, '0')}`].filter(Boolean).join('-');
  const runDir = path.join(DATA_DIR, 'runs', runId);
  // run_id becomes the generation_source of the persisted attacks, so every run stores its own.
  // A comma-separated --pattern is a union of exact indices (for example whole episodes); the workflow takes them as alerts_indices.
  const alertsIndices = pattern.includes(',') ? pattern.split(',').map((x) => x.trim()).filter(Boolean) : [];
  const gateOn = args.gate === 'on';
  const inputs = { mode, connector_id: process.env.CONNECTOR || '<CONNECTOR not set>', alerts_pattern: pattern, ...(gateOn ? { ground_truth_gate_enabled: true } : {}), ...(alertsIndices.length > 0 ? { alerts_indices: alertsIndices } : {}), size, run_id: runId };

  if (args['dry-run']) {
    const missing = ['KBN_URL', 'CONNECTOR'].filter((name) => !process.env[name]);
    if (!process.env.KBN_API_KEY && !((process.env.KBN_USER || process.env.ES_USER) && (process.env.KBN_PASSWORD || process.env.ES_PASSWORD))) {
      missing.push('KBN_USER+KBN_PASSWORD or KBN_API_KEY');
    }
    const shown = { ...inputs, ...(graphLike ? { anonymization_fields: '[fetched from the stack at run time]' } : {}) };
    console.log(`dry run ${runId}: no request was made.`);
    console.log(`  workflow inputs: ${JSON.stringify(shown)}`);
    console.log(`  run dir: ${runDir}${fs.existsSync(runDir) ? ' (EXISTS: a real run needs --force or another --repeat)' : ''}`);
    console.log(`  episode map: ${readEpisodeMap(envLabel) ? 'found' : 'missing (run: node score_quality.js build-map); quality would not be scored'}`);
    console.log(`  workflow id file: ${fs.existsSync(WORKFLOW_ID_FILE) ? 'found' : 'missing (run --import first)'}`);
    if (missing.length > 0) {
      console.log(`  not set (a real run would stop): ${missing.join(', ')}`);
    }
    return undefined;
  }

  // Preconditions, checked before anything is started on the stack.
  const connector = requireEnv('CONNECTOR');
  inputs.connector_id = connector;
  baseUrl();
  authHeader();
  if (fs.existsSync(runDir) && !args.force) {
    throw new Error(`${runDir} exists; use --force to overwrite or change --repeat`);
  }
  const workflowId = getWorkflowId();
  const stored = readEpisodeMap(envLabel);
  if (!stored) {
    console.warn('WARNING: no data/episode_map.json, so quality will not be scored (run: node score_quality.js build-map)');
  }
  await checkWorkflow(workflowId);
  if (graphLike) {
    inputs.anonymization_fields = await fetchAnonymizationFields();
  }

  const startedAt = new Date();
  const t0 = Date.now();
  let started;
  try {
    started = await call('POST', `/api/workflows/workflow/${encodeURIComponent(workflowId)}/run`, { inputs });
  } catch (error) {
    // Keep the failure visible next to the other runs.
    writeJson(path.join(runDir, 'run.json'), { runId, scenario, variant, mode, env: envLabel, repeat, startedAt: startedAt.toISOString(), connector, model, status: 'start_failed', error: error.message.slice(0, 500), notes: args.note || null });
    throw new Error(`run could not be started (recorded as status start_failed): ${error.message}`);
  }
  const executionId = started.workflowExecutionId;
  console.log(`[${runId}] started execution ${executionId} at ${startedAt.toISOString()}`);

  const { execution, timedOutWaiting } = await pollExecution(executionId, t0 + timeoutMs);
  const wallMsObserved = Date.now() - t0;
  const warnings = [];
  const dataIssues = [];
  let cancelRequested = false;
  if (timedOutWaiting) {
    console.error(
      `[${runId}] driver timeout after ${seconds(wallMsObserved)}: execution ${executionId} is probably STILL RUNNING on the stack and will disturb the next run. ` +
        `Cancel it (POST /api/workflows/executions/${executionId}/cancel, or the Workflows UI) or re-run with --cancel-on-timeout.`
    );
    if (args['cancel-on-timeout']) {
      try {
        await call('POST', `/api/workflows/executions/${encodeURIComponent(executionId)}/cancel`);
        cancelRequested = true;
        console.error(`[${runId}] cancel requested`);
      } catch (error) {
        warnings.push(`cancel failed: ${error.message.slice(0, 160)}`);
      }
    }
  }

  const steps = execution.stepExecutions || [];
  const completed = !timedOutWaiting && execution.status === 'completed';
  const retrieveIds = pickStep(steps, 'retrieve_alert_ids');
  const generateStep = pickStep(steps, mode === 'graph' ? 'graph_generate' : mode === 'structured' ? 'structured_generate' : mode === 'agent' ? 'agent_generate' : 'pipeline_run');
  const output = generateStep?.output;
  const idRows = retrieveIds?.output?.values;
  const alertIds = Array.isArray(idRows) ? idRows.map((row) => row[0]) : [];

  // Alerts the model actually received (the ids selected by the first step can differ from it).
  const alertsContextCount =
    mode === 'pipeline'
      ? output?.alerts_context_count ?? null
      : (() => {
          const retrieve = pickStep(steps, 'graph_retrieve')?.output;
          return retrieve?.alerts_context_count ?? (Array.isArray(retrieve?.alerts) ? retrieve.alerts.length : null);
        })();

  const rawDiscoveries = mode === 'agent' ? (Array.isArray(output?.structured_output?.insights) ? output.structured_output.insights : []) : mode === 'structured' ? (Array.isArray(output?.content?.insights) ? output.content.insights : []) : Array.isArray(output?.attack_discoveries) ? output.attack_discoveries : [];
  let discoveries = rawDiscoveries.map(normalizeDiscovery);
  // Graph arm: replacements are at the top level. Pipeline arm: each validated discovery carries its own.
  const replacements = { ...(output?.replacements || {}) };
  for (const discovery of rawDiscoveries) {
    Object.assign(replacements, discovery.replacements || {});
  }
  let discoveriesSource = mode === 'pipeline' ? 'step output (validated)' : 'step output (raw)';
  const generatedCount = mode === 'pipeline' ? output?.discovery_count ?? null : output ? discoveries.length : null;
  const validationFailed = structuredLike ? (output ? !Array.isArray(output?.content?.insights ?? output?.structured_output?.insights) : null) : output ? output.attack_discoveries === null : null;

  if (completed) {
    if (steps.length === 0) dataIssues.push('the execution record has no step records (an oversized step read comes back as 200 with none)');
    if (!retrieveIds) dataIssues.push('no own record for retrieve_alert_ids');
    else if (!Array.isArray(idRows)) dataIssues.push('retrieve_alert_ids has no output.values');
    else if (alertIds.length === 0) dataIssues.push('retrieve_alert_ids selected no alert ids');
    if (!generateStep) dataIssues.push(`no own record for ${mode === 'graph' ? 'graph_generate' : mode === 'structured' ? 'structured_generate' : mode === 'agent' ? 'agent_generate' : 'pipeline_run'}`);
    else if (!output) dataIssues.push(`${generateStep.stepId} has no output`);
    else if (!structuredLike && !Array.isArray(output.attack_discoveries)) {
      dataIssues.push(`${generateStep.stepId} output.attack_discoveries is ${output.attack_discoveries === null ? 'null (validation did not succeed, or no alerts)' : 'missing'}; this is not a zero-discovery result`);
    }
    if (mode === 'pipeline' && output && alertsContextCount === 0) {
      dataIssues.push('the run step reports alerts_context_count 0 (no alerts retrieved, or validation failed): not a zero-discovery result');
    }
    if (alertsContextCount != null && alertIds.length > 0 && alertsContextCount !== alertIds.length) {
      warnings.push(`the model received ${alertsContextCount} alerts but ${alertIds.length} ids were selected (alertCount is the selected ids)`);
    }
    if (graphLike && alertsContextCount == null) warnings.push('alertsContextCount is null (no graph_retrieve output)');
  }

  // Pipeline arm: the sub-workflows come from the generation record, keyed by the run step's execution_uuid.
  let runUuid = mode === 'pipeline' ? output?.execution_uuid ?? null : null;
  let runUuidSource = runUuid ? 'run step output' : null;
  if (mode === 'pipeline' && !runUuid && generateStep) {
    // A failed run step has no output. Take the one generation this user started since the run began; this holds only
    // while nothing else generates for this user in the space. Only when the run step itself started: a run that failed
    // before it (for example on zero alerts) has no generation, and another one in the window would not be its own.
    try {
      const windowStart = execution.createdAt ?? startedAt.toISOString();
      const listed = await call('GET', `/api/attack_discovery/generations?size=10&start=${encodeURIComponent(windowStart)}`);
      const inWindow = (listed.generations || []).filter((generation) => Date.parse(generation.start) >= Date.parse(windowStart));
      if (inWindow.length === 1) {
        runUuid = inWindow[0].execution_uuid;
        runUuidSource = 'time window (only generation since the run started)';
      } else {
        warnings.push(`generation not identified for this run: ${inWindow.length} generations started since ${windowStart} (need exactly 1)`);
      }
    } catch (error) {
      warnings.push(`generation not found by time window: ${error.message.slice(0, 120)}`);
    }
  }

  let generationRecord = null;
  let children = [];
  let phaseSource = null;
  if (mode === 'pipeline' && runUuid) {
    const fetched = await fetchPhaseRefs(runUuid, completed && alertsContextCount !== 0, warnings);
    generationRecord = fetched.record;
    phaseSource = fetched.source;
    children = await fetchChildExecutions(fetched.refs);
    if (
      discoveries.length === 0 &&
      output &&
      (output.discovery_count ?? 0) > 0 &&
      Array.isArray(generationRecord?.data) &&
      generationRecord.data.length > 0
    ) {
      // Persisted discoveries of this run only: attacks already stored by an earlier run are dropped on write.
      discoveries = generationRecord.data.map(normalizeDiscovery);
      discoveriesSource = 'attack_discovery generations API (persisted only; repeats of earlier runs not included)';
      warnings.push('discoveries come from the generations API, not from the step output: they can undercount');
    }
  }

  const generationChild = children.find((child) => child.phase === 'generation' && child.execution);
  const graphStep = mode === 'pipeline' ? pickStep(generationChild?.execution?.stepExecutions, 'generate_discoveries') : generateStep;
  const wallMsStep = graphStep?.executionTimeMs ?? null;
  const wallMsRunStep = mode === 'pipeline' ? generateStep?.executionTimeMs ?? null : null;
  const phases = {};
  const phaseQueueMs = {};
  for (const child of children) {
    if (!child.execution) continue;
    if (child.execution.duration != null) phases[child.phase] = (phases[child.phase] || 0) + child.execution.duration;
    const queueMs = msBetween(child.execution.createdAt, child.execution.startedAt);
    if (queueMs != null) phaseQueueMs[child.phase] = (phaseQueueMs[child.phase] || 0) + queueMs;
  }
  if (mode === 'pipeline' && (completed || generateStep)) {
    const empty = [];
    if (wallMsStep == null) empty.push('wallMsStep', 'overheadOutsideGraphMs');
    for (const phase of ['retrieval', 'generation', 'validation']) {
      if (phases[phase] == null) empty.push(`phases.${phase}`, `phaseQueueMs.${phase}`);
    }
    if (empty.length > 0) {
      warnings.push(`sub-workflow timing not found (${runUuid ? `generation ${runUuid}` : 'generation uuid unknown'}): these fields are empty: ${empty.join(', ')}`);
    }
    for (const child of children.filter((entry) => entry.error)) {
      warnings.push(`${child.phase} execution ${child.workflowRunId} not readable: ${child.error.slice(0, 120)}`);
    }
  }

  // The logs are written to a data stream asynchronously, so give the last lines a moment.
  await sleep(2000);
  const logs = { parent: await getLogs(executionId, warnings), children: {} };
  for (const child of children.filter((entry) => entry.execution)) {
    logs.children[child.workflowRunId] = await getLogs(child.workflowRunId, warnings);
  }

  let status = timedOutWaiting ? 'driver_timeout' : execution.status ?? 'unknown';
  if (completed && dataIssues.length > 0) {
    status = 'incomplete_record';
  } else if (completed && expectedAlerts != null && alertIds.length !== expectedAlerts) {
    status = 'unexpected_alert_count';
    dataIssues.push(`${alertIds.length} alert ids selected, expected ${expectedAlerts}`);
  }

  let episodesInScope = null;
  let episodeCounts = null;
  let quality = null;
  if (stored && alertIds.length > 0) {
    episodesInScope = [...new Set(alertIds.map((id) => stored.map[id]).filter((episode) => episode != null))].sort((a, b) => a - b);
    episodeCounts = {};
    for (const id of alertIds) {
      const episode = stored.map[id];
      if (episode != null) episodeCounts[episode] = (episodeCounts[episode] || 0) + 1;
    }
    // Only a run that finished with complete records is scored; any other run has no result to count as found/missed.
    if (status === 'completed') {
      try {
        quality = scoreDiscoveries({
          discoveries,
          episodeOf: stored.map,
          hostOf: stored.hostOf,
          episodesInScope,
          alertIdsInScope: alertIds,
          replacements,
          discoveriesSource,
        });
        if (quality.qualityValid === false) {
          warnings.push(`quality is not valid (the episode map may not cover this run's alerts): ${(quality.warnings || []).join('; ').slice(0, 300)}`);
        } else if (Array.isArray(quality.warnings) && quality.warnings.length > 0) {
          warnings.push(`scorer: ${quality.warnings.join('; ').slice(0, 300)}`);
        }
      } catch (error) {
        warnings.push(`quality not scored: ${error.message.slice(0, 200)}`);
      }
    }
  }

  const perDiscovery = quality?.perDiscovery || [];
  const run = {
    runId,
    scenario,
    variant,
    gate: mode === 'pipeline' ? (gateOn ? 'on' : 'off') : null,
    mode,
    env: envLabel,
    repeat,
    startedAt: startedAt.toISOString(),
    localHour: startedAt.getHours(),
    connector,
    model,
    reasoning: null,
    path: null,
    alertsPattern: pattern,
    requestedSize: size,
    expectedAlerts,
    alertCount: alertIds.length,
    alertsContextCount,
    fieldSet: graphLike ? `anonymization fields: ${inputs.anonymization_fields.length}` : 'run step default',
    status,
    engineStatus: execution.status ?? null,
    timedOut: timedOutWaiting || execution.status === 'timed_out' || execution.error?.type === 'TimeoutError',
    cancelRequested,
    wallMsStep,
    wallMsRunStep,
    overheadOutsideGraphMs: wallMsRunStep != null && wallMsStep != null ? wallMsRunStep - wallMsStep : null,
    wouldTimeOutInWorker: wallMsStep != null ? wallMsStep > WORKER_GENERATE_TIMEOUT_MS : null,
    limits:
      graphLike
        ? { generateStepMs: 30 * 60 * 1000, workerGenerateStepMs: WORKER_GENERATE_TIMEOUT_MS }
        : { runStepMs: 35 * 60 * 1000, generationSubWorkflowStepMs: WORKER_GENERATE_TIMEOUT_MS },
    wallMsObserved,
    wallMsExecution: execution.duration ?? null,
    wallMsServer: msBetween(execution.createdAt, execution.finishedAt),
    queueMs: msBetween(execution.createdAt, execution.startedAt),
    phases,
    phaseQueueMs,
    phaseSource,
    steps: steps.map(stepSummary),
    childWorkflows: children.map((child) => ({
      phase: child.phase,
      workflowId: child.workflowId,
      workflowName: child.workflowName,
      executionId: child.workflowRunId,
      status: child.execution?.status ?? null,
      queueMs: msBetween(child.execution?.createdAt, child.execution?.startedAt),
      runMs: child.execution?.duration ?? null,
      error: child.error ?? null,
      steps: (child.execution?.stepExecutions || []).map(stepSummary),
    })),
    executionId,
    executionUuid: runUuid,
    executionUuidSource: runUuidSource,
    visits: { generate: null, refine: null },
    discards: { hallucination: null, repeat: null },
    continuations: null,
    tokens: { in: null, out: null },
    cost: null,
    // raw: what the graph returned; validated: what is left after the pipeline's validation (it drops discoveries
    // that cite an unknown alert id), so counts and quality are not like for like across the arms.
    discoveriesStage: mode === 'pipeline' ? 'validated' : 'raw',
    discoveryCount: discoveries.length,
    generatedCount,
    validationFailed,
    discoveriesSource,
    structuredAttempts: structuredLike ? (() => { const a = steps.filter((s) => s.stepId === (mode === 'agent' ? 'agent_generate' : 'structured_generate') && !WRAPPER_STEP_TYPES.has(s.stepType)); return { attempts: a.length, failed: a.filter((s) => s.status === 'failed').length, errors: a.filter((s) => s.status === 'failed').map((s) => String(s.error?.message ?? '').slice(0, 160)) }; })() : undefined,
    agentUsage: mode === 'agent' ? (output?.metadata?.usage ?? output?.metadata ?? null) : undefined,
    discoveries: discoveries.map((discovery, index) => ({
      title: discovery.title,
      alertIds: discovery.alertIds,
      episodeShares: episodeSharesOf(perDiscovery[index]),
    })),
    episodesInScope,
    episodeCounts,
    quality,
    dataIssues,
    warnings,
    error: execution.error ?? null,
    notes: args.note || null,
    sources: ['workflow execution record (step times)', 'generation record (sub-workflow ids and times, pipeline arm)', 'driver wall clock'],
  };

  writeJson(path.join(runDir, 'raw', 'execution.json'), execution);
  writeJson(path.join(runDir, 'raw', 'alert_ids.json'), { alertIds });
  writeJson(path.join(runDir, 'raw', 'generation.json'), generationRecord);
  writeJson(path.join(runDir, 'raw', 'children.json'), children);
  writeJson(path.join(runDir, 'raw', 'logs.json'), logs);
  writeJson(path.join(runDir, 'raw', 'discoveries.json'), { discoveries, replacements, alertIdsInScope: alertIds });
  writeJson(path.join(runDir, 'run.json'), run);

  for (const issue of dataIssues) console.warn(`[${runId}] DATA ISSUE: ${issue}`);
  for (const warning of warnings) console.warn(`[${runId}] WARNING: ${warning}`);
  if (status !== 'completed') {
    console.warn(`[${runId}] status is ${status}, not completed: do not count this run as a result${status === 'incomplete_record' || status === 'unexpected_alert_count' ? ' (engine status ' + run.engineStatus + ')' : ''}`);
  }
  console.log(
    `[${runId}] status=${status} wall=${seconds(wallMsObserved)} server=${seconds(run.wallMsServer)} step=${seconds(wallMsStep)}` +
      ` runStep=${seconds(wallMsRunStep)} overhead=${seconds(run.overheadOutsideGraphMs)}` +
      ` alerts=${run.alertCount} received=${alertsContextCount ?? 'n/a'} discoveries=${run.discoveryCount}` +
      (quality
        ? ` found=${quality.found}/${quality.scope} merged=${quality.merged} partial=${quality.partial ?? 'n/a'} split=${quality.split} missed=${quality.missed} noise=${quality.noise} coverage=${quality.alertCoverage ?? 'n/a'}${quality.qualityValid === false ? ' (NOT VALID)' : ''}`
        : '')
  );
  console.log(`[${runId}] written to ${runDir}`);
  process.exitCode = status === 'completed' ? 0 : 2;
  return undefined;
};

main().catch((error) => {
  console.error('ERROR', error.message);
  process.exit(1);
});
