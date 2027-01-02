/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import fs from 'fs';
import path from 'path';
import {
  readCorpus,
  shortcutBaselines,
  majorityFloor,
  SPLITS,
  KINDS,
} from '@kbn/alert-triage-testbed';
import type { CorpusRecord, Kind, Split } from '@kbn/alert-triage-testbed';
import {
  NOVEMBER_BASELINE,
  drawArrivals,
  profileOfArrivals,
  readProfile,
  writeArrivalFiles,
  NOVEMBER_BASE_CONFIG,
  NOVEMBER_LANE_RATES,
  NOVEMBER_LAYERED,
  NOVEMBER_LAYERED_CONFIG,
  assignLanes,
  benignLaneShares,
  expectedFilter,
  readPocArrivals,
  reportOf,
  simulateWorker,
  ARMS,
  CHOICE_ORDERS,
  DECISION_CONTEXTS,
  DECISION_DEFINITIONS,
  DECISION_FIELD_SETS,
  ENRICHMENT_SETTING_NAMES,
  KNOWN_TO_ORG_SETTING_NAMES,
  PRIOR_SETTINGS,
  EXTRA_QUESTIONS,
  HISTORY_SETTING_NAMES,
  STATE_FORMATS,
  VERDICT_TYPES,
  buildPlan,
  compareVariants,
  conservativeLanes,
  cutoffSweep,
  estimatePopulation,
  guardSend,
  laneRatesByRule,
  readPopulation,
  guardRows,
  guardedKeyOf,
  readResults,
  runPlan,
  sendDecision,
  summarize,
} from '..';
import type {
  Arm,
  ChoiceOrder,
  DecisionContext,
  DecisionDefinition,
  DecisionFieldSet,
  EnrichmentSetting,
  KnownToOrgSetting,
  ExtraQuestion,
  HistorySetting,
  PriorSetting,
  Lane,
  PlanOptions,
  StateFormat,
  VerdictType,
} from '..';

const USAGE = `usage:
  eval plan <corpus dir> <out dir> [options]            dry: counts and token totals, no network
  eval run <corpus dir> <out dir> [options] --send --es <url> --endpoint <id> --confirm-calls <n> --max-calls <n>
  eval summarize <corpus dir> <out dir>
  eval calibrate <poc data dir> <out dir> [--slice-start-hour 10] [--slice-hours 2]   run the November slice through the simulator and compare
  eval make-profile <poc data dir> <out file> [--slice-start-hour 10] [--slice-hours 2]   build a load profile from a generated day (keep it local)
  eval replay <corpus dir> <out dir> --profile <file> --results <dir> --variant <key> [--seeds 5] [--repeat 0,1,2] [--routine-shares none,0,0.25,0.5] [--budget 1300] [--write-arrivals] [--november-lanes] [--verbose]
  eval population <corpus dir> <out dir> --population <file> --variant <key> [--routine-caps 0,0.25,0.5,0.75,1] [--attack-shares 0.001,0.01,0.02]   closed and leaked per 1,000 alerts of a rule mix (keep the file local)
  eval compare <corpus dir> <out dir> <variant key A> <variant key B>   which alerts flip between two variants
  eval guard <corpus dir> <out dir> --base-results <dir> --base <variant key> --with <variant key> --max-base <p>   keep a benign verdict of the --with variant (in <out dir>) only when the same repeat of the --base variant (in the base results dir) is below p; appends rows under <with key>|guard=<p>, no calls
  eval sweep <corpus dir> <out dir> <variant key> [--bounds 0,0.01,0.02,0.05,0.1] [--min-confidence 0.9]

options:
  --target decision|llm        (default decision; llm is plan-only)
  --split dev|test             (default dev; sending on test needs --frozen <file of variant keys, one per line>)
  --fields analysis,analysis_integration,analysis_extended, or one of analysis_extended_no_user_agent, _no_place, _no_auth, _no_names
  --contexts name,product,query,false_positives,guide
  --redact on|off|both         (default off)
  --arms alert_only,product,query,false_positives,guide   (llm)
  --esql on|off|both           (default off; llm)
  --batch-size <n>             alerts per call, one rule each (default 1)
  --repeats <n>                (default 1)
  --back-to-back               send the repeats of each request one after the other instead of one full pass per repeat
  --definition input|choices|both   where the attack definition goes (default input)
  --third-choice on|off        add a last answer "not enough evidence" (default off)
  --order attack_first|attack_last  order of the first two answers (default attack_first)
  --state lines|json           how each alert is written (default lines)
  --verdict-type choice|predicate|score   question type of the verdict (default choice; predicate gives no confidence, so confidence is |2p-1|; score reads levels harmless..malicious and counts suspicious+malicious as attack)
  --extra-questions routine_admin,indicator_present,steering_attempt   more questions about each alert
  --history informative,partial,uninformative   add synthetic history lines (assumed recurrence rates by label; a sensitivity study, never a measurement)
  --corpus-history   add history lines counted from the corpus itself: earlier alerts of the same rule and user, address or user agent in the 30 days before (needs a corpus rendered with --recurrence; with none the counts are 0 or 1)
  --history-detail <n>   also list up to n earlier alerts of the same rule and user (30 days, most recent first, 6 fields each, no verdicts); with --corpus-history both are shown
  --known-to-org informative|partial|attackers_known|uninformative   add synthetic inventory lines (is the source address known to the organisation, is the user in the identity directory; assumed rates by label; a sensitivity study, never a measurement)
  --inventory-note   add a sentence to the verdict instruction that a known address or account does not make the activity harmless (use with --known-to-org)
  --priors routine,both,shuffled,routine_kind,both_kind,shuffled_kind   add prior verdicts of the same rule, or of the same kind with the _kind settings (dev records only, never the alert's own scenario or twin family; a sensitivity study)
  --enrichment informative,partial,uninformative   add synthetic source-address enrichment lines (assumed rates of suspicious networks by label; a sensitivity study, never a measurement)
  --kinds <kind,kind>   --include-middle
  --limit <n> [--seed <s>]     seeded sample, alternating truth labels, spread across rules by hash

credentials for run: ES_API_KEY, or ES_USER and ES_PASSWORD (environment only)`;

const [command, corpusDir, outDir, ...args] = process.argv.slice(2);

const flag = (name: string, fallback: string): string => {
  const at = args.indexOf(name);
  return at >= 0 && args[at + 1] ? args[at + 1] : fallback;
};

const list = <T extends string>(name: string, allowed: readonly T[], fallback: T[]): T[] => {
  const values = flag(name, '') ? flag(name, '').split(',') : fallback;
  const unknown = values.filter((value) => !allowed.includes(value as T));
  if (unknown.length) throw new Error(`${name}: unknown ${unknown.join(', ')}`);
  return values as T[];
};

const toggle = (name: string, fallback: string): boolean[] => {
  const value = flag(name, fallback);
  if (!['on', 'off', 'both'].includes(value)) throw new Error(`${name} takes on, off or both`);
  return value === 'both' ? [false, true] : [value === 'on'];
};

const positiveInt = (name: string, fallback = ''): number => {
  const value = Number(flag(name, fallback));
  if (!Number.isInteger(value) || value < 1)
    throw new Error(`${name} takes a whole number of 1 or more`);
  return value;
};

const optionsFromArgs = (): PlanOptions => {
  const target = flag('--target', 'decision');
  if (target !== 'decision' && target !== 'llm') throw new Error('--target takes decision or llm');
  return {
    target,
    split: list<Split>('--split', SPLITS, ['dev'])[0],
    kinds: flag('--kinds', '') ? list<Kind>('--kinds', KINDS, []) : undefined,
    limit: flag('--limit', '') ? positiveInt('--limit') : undefined,
    seed: flag('--seed', 'eval-sample-v1'),
    includeMiddle: args.includes('--include-middle'),
    batchSize: positiveInt('--batch-size', '1'),
    repeats: positiveInt('--repeats', '1'),
    fields: list<DecisionFieldSet>('--fields', DECISION_FIELD_SETS, ['analysis']),
    contexts: list<DecisionContext>('--contexts', DECISION_CONTEXTS, ['name']),
    redact: toggle('--redact', 'off'),
    arms: list<Arm>('--arms', ARMS, ['alert_only', 'product']),
    esql: toggle('--esql', 'off'),
    definition: list<DecisionDefinition>('--definition', DECISION_DEFINITIONS, ['input'])[0],
    notEnoughEvidence: flag('--third-choice', 'off') === 'on',
    choiceOrder: list<ChoiceOrder>('--order', CHOICE_ORDERS, ['attack_first'])[0],
    state: list<StateFormat>('--state', STATE_FORMATS, ['lines'])[0],
    verdictType: list<VerdictType>('--verdict-type', VERDICT_TYPES, ['choice'])[0],
    histories: flag('--history', '')
      ? list<HistorySetting>('--history', HISTORY_SETTING_NAMES, [])
      : [],
    enrichments: flag('--enrichment', '')
      ? list<EnrichmentSetting>('--enrichment', ENRICHMENT_SETTING_NAMES, [])
      : [],
    knownToOrg: flag('--known-to-org', '')
      ? list<KnownToOrgSetting>('--known-to-org', KNOWN_TO_ORG_SETTING_NAMES, [])[0]
      : undefined,
    inventoryNote: args.includes('--inventory-note'),
    priors: flag('--priors', '') ? list<PriorSetting>('--priors', PRIOR_SETTINGS, []) : [],
    corpusHistory: args.includes('--corpus-history'),
    historyDetail: flag('--history-detail', '') ? positiveInt('--history-detail') : undefined,
    extraQuestions: flag('--extra-questions', '')
      ? list<ExtraQuestion>('--extra-questions', EXTRA_QUESTIONS, [])
      : [],
  };
};

const frozenFromArgs = (): string[] => {
  const file = flag('--frozen', '');
  return file
    ? fs
        .readFileSync(file, 'utf8')
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
    : [];
};

const authorizationFromEnv = (): string => {
  const { ES_API_KEY: apiKey, ES_USER: user, ES_PASSWORD: password } = process.env;
  if (apiKey) return `ApiKey ${apiKey}`;
  if (user && password) return `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}`;
  throw new Error('set ES_API_KEY, or ES_USER and ES_PASSWORD, in the environment');
};

const printMix = (records: CorpusRecord[], ids: Set<string>): void => {
  const chosen = records.filter((record) => ids.has(record.id));
  const count = (valueOf: (record: CorpusRecord) => string): string =>
    Object.entries(
      chosen.reduce<Record<string, number>>(
        (acc, record) => ({ ...acc, [valueOf(record)]: (acc[valueOf(record)] ?? 0) + 1 }),
        {}
      )
    )
      .map(([key, n]) => `${key} ${n}`)
      .join(', ');
  process.stdout.write(
    `sample: truth ${count((r) => r.truth)}; kind ${count((r) => r.kind)}; provenance ${count((r) => r.provenance)}; ${new Set(chosen.map((r) => r.rule.uuid)).size} rules\n`
  );
};

const printPlan = (plan: ReturnType<typeof buildPlan>, records: CorpusRecord[]): void => {
  printMix(records, new Set(plan.requests.flatMap((request) => request.recordIds)));
  process.stdout.write(
    `${plan.target}: ${plan.records} alerts, batch size ${plan.batchSize}, ${plan.requests.length} requests x ${plan.repeats} repeats = ${plan.calls} calls\n`
  );
  for (const variant of plan.variants) {
    process.stdout.write(
      `  ${variant.variantKey}\n    calls ${variant.calls}, tokens total ~${variant.totalTokens}, max ~${variant.maxTokens}, over limit ${variant.overLimit}, requests missing context ${variant.missingContext}\n`
    );
  }
};

const planCommand = (): number => {
  const { records } = readCorpus(corpusDir);
  const plan = buildPlan(records, optionsFromArgs());
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(
    path.join(outDir, 'plan.json'),
    `${JSON.stringify({ ...plan, requests: plan.requests.map(({ input, ...rest }) => rest) }, null, 2)}\n`
  );
  printPlan(plan, records);
  return 0;
};

const runCommand = async (): Promise<number> => {
  const { records } = readCorpus(corpusDir);
  const plan = buildPlan(records, optionsFromArgs());
  printPlan(plan, records);
  if (!args.includes('--send')) {
    process.stdout.write('dry: nothing sent. Add --send with the guards to send.\n');
    return 0;
  }
  const es = flag('--es', '');
  const endpoint = flag('--endpoint', '');
  const confirm = flag('--confirm-calls', '');
  const max = flag('--max-calls', '');
  guardSend(plan, {
    es,
    endpoint,
    frozenVariants: frozenFromArgs(),
    confirmCalls: confirm ? Number(confirm) : undefined,
    maxCalls: max ? Number(max) : undefined,
  });
  const target = { es, endpoint, authorization: authorizationFromEnv() };
  fs.mkdirSync(outDir, { recursive: true });
  const outcome = await runPlan({
    plan,
    send: (request) =>
      sendDecision(
        target,
        { input: request.input, questions: request.questions ?? {} },
        request.recordIds.length,
        request.extraQuestions,
        request.verdictType
      ),
    outFile: path.join(outDir, 'results.jsonl'),
    maxConsecutiveErrors: 5,
    maxAttempts: 4,
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    now: Date.now,
    backToBack: args.includes('--back-to-back'),
  });
  process.stdout.write(`${JSON.stringify(outcome)}\n`);
  return outcome.failed || outcome.stoppedEarly ? 1 : 0;
};

const summarizeCommand = (): number => {
  const { records } = readCorpus(corpusDir);
  const rows = readResults(path.join(outDir, 'results.jsonl'));
  const pct = (value: number): string => `${(value * 100).toFixed(1)}%`;
  process.stdout.write(
    `Shortcut baselines on the test split (always-majority floor ${pct(majorityFloor(records))}):\n`
  );
  for (const baseline of shortcutBaselines(records)) {
    process.stdout.write(`  ${baseline.field.padEnd(30)} ${pct(baseline.accuracy)}\n`);
  }
  process.stdout.write('\n');
  for (const row of summarize(records, rows)) {
    process.stdout.write(
      `${row.variantKey} [${row.slice}] n=${row.alerts} batch=${row.batchSizes.join('/')}: attacks in benign lane ${row.attacksInBenignLane}/${row.attacks}` +
        `${row.leakBound === undefined ? '' : ` (95% bound ${pct(row.leakBound)})`}, harmless in benign lane ${row.harmlessInBenignLane}/${row.harmless}, attacks in attack lane ${row.attacksInAttackLane}/${row.attacks}, max repeat spread ${row.maxRepeatSpread.toFixed(3)}, pair ranking ${row.pairRanking === undefined ? 'n/a' : `${pct(row.pairRanking)} of ${row.pairs} pairs`}` +
        `${row.repeats > 1 ? `; repeats ${row.repeats}: attacks hidden per repeat ${row.attacksHiddenByRepeat.join('/')}, in any ${row.attacksHiddenInAny}, in all ${row.attacksHiddenInAll}, harmless removed in all ${row.harmlessRemovedInAll}` : ''}\n`
    );
  }
  return 0;
};

const compareCommand = (): number => {
  const { records } = readCorpus(corpusDir);
  const rows = readResults(path.join(outDir, 'results.jsonl'));
  const [variantA, variantB] = args.filter((arg) => !arg.startsWith('--'));
  if (!variantA || !variantB) throw new Error(USAGE);
  const result = compareVariants(records, rows, variantA, variantB);
  process.stdout.write(
    `${result.alerts} alerts in both. Attacks hidden only by A: ${result.attacksHiddenOnlyInA.length}, only by B: ${result.attacksHiddenOnlyInB.length}, by both: ${result.attacksHiddenInBoth}. Harmless removed only by A: ${result.harmlessRemovedOnlyInA}, only by B: ${result.harmlessRemovedOnlyInB}, by both: ${result.harmlessRemovedInBoth}.\n`
  );
  process.stdout.write(
    `Only A: ${result.attacksHiddenOnlyInA.join(' ') || '-'}\nOnly B: ${result.attacksHiddenOnlyInB.join(' ') || '-'}\n`
  );
  return 0;
};

const populationCommand = (): number => {
  const { records } = readCorpus(corpusDir);
  const population = readPopulation(flag('--population', ''));
  const variant = flag('--variant', '');
  if (!variant) throw new Error('--variant <variant key> is required');
  const rows = readResults(path.join(outDir, 'results.jsonl'));
  const rates = laneRatesByRule(records, conservativeLanes(records, rows, variant));
  const shares = (name: string, fallback: string): number[] => {
    const values = flag(name, fallback).split(',').map(Number);
    if (values.some((value) => !(value >= 0 && value <= 1))) {
      throw new Error(`${name} takes shares between 0 and 1`);
    }
    return values;
  };
  const routineCaps = shares('--routine-caps', '0,0.25,0.5,0.75,1');
  const attackShares = shares('--attack-shares', '0.001,0.01,0.02');
  const pct = (value: number): string => `${(value * 100).toFixed(1)}%`;
  const first = estimatePopulation(population, rates, { routineCap: 1, attackShare: 0 });
  process.stdout.write(
    `${population.name}: ${population.rules.length} rules, ${pct(first.coveredShare)} of the volume is in rules with scored harmless records; the rest counts as nothing closed.\n` +
      'A harmless alert counts as closed when every repeat puts it in the benign lane, an attack as leaked when any repeat does.\n\n'
  );
  for (const rule of first.rules.filter(({ covered }) => covered)) {
    const measured = rates.get(rule.ruleId);
    const cell = (stratum: 'routine' | 'hard' | 'attack'): string =>
      measured ? `${measured[stratum].inBenignLane}/${measured[stratum].records}` : '0/0';
    process.stdout.write(
      `  ${rule.ruleId} share ${pct(rule.share)}: benign lane routine ${cell('routine')}, hard ${cell('hard')}, attack ${cell('attack')}${rule.missing.length ? ` (no records: ${rule.missing.join(', ')}, counted as 0)` : ''}\n`
    );
  }
  process.stdout.write(
    '\nPer 1,000 alerts of the whole mix. The routine share of a rule is the cap, never above its repeat share.\n'
  );
  for (const attackShare of attackShares) {
    for (const routineCap of routineCaps) {
      const estimate = estimatePopulation(population, rates, { routineCap, attackShare });
      process.stdout.write(
        `attack share ${pct(attackShare)}, routine cap ${routineCap}: closed ${(estimate.closedRoutinePer1000 + estimate.closedHardPer1000).toFixed(1)} (routine ${estimate.closedRoutinePer1000.toFixed(1)}, hard ${estimate.closedHardPer1000.toFixed(1)}), attacks leaked ${estimate.leakedPer1000.toFixed(2)} of ${estimate.attacksPer1000.toFixed(1)} (rates from ${estimate.attackRecords} attack records)\n`
      );
    }
  }
  return 0;
};

const sweepCommand = (): number => {
  const { records } = readCorpus(corpusDir);
  const rows = readResults(path.join(outDir, 'results.jsonl'));
  const [variant] = args.filter(
    (arg, at) => !arg.startsWith('--') && !args[at - 1]?.startsWith('--')
  );
  if (!variant) throw new Error(USAGE);
  const bounds = flag('--bounds', '0,0.01,0.02,0.05,0.1,0.2').split(',').map(Number);
  for (const point of cutoffSweep(
    records,
    rows,
    variant,
    bounds,
    Number(flag('--min-confidence', '0.9'))
  )) {
    process.stdout.write(
      `bound ${point.bound}: attacks hidden ${point.attacksHidden}/${point.attacks}, harmless removed ${point.harmlessRemoved}/${point.harmless}\n`
    );
  }
  return 0;
};

const guardCommand = (): number => {
  const baseDir = flag('--base-results', '');
  const baseKey = flag('--base', '');
  const withKey = flag('--with', '');
  const maxBase = Number(flag('--max-base', ''));
  if (!baseDir || !baseKey || !withKey || !Number.isFinite(maxBase)) throw new Error(USAGE);
  const file = path.join(outDir, 'results.jsonl');
  const existing = readResults(file);
  if (existing.some((row) => row.variantKey === guardedKeyOf(withKey, maxBase))) {
    throw new Error(`${guardedKeyOf(withKey, maxBase)} is already in ${file}`);
  }
  const rows = guardRows(readResults(path.join(baseDir, 'results.jsonl')), existing, {
    baseKey,
    withKey,
    maxBase,
  });
  fs.appendFileSync(file, rows.map((row) => `${JSON.stringify(row)}\n`).join(''));
  process.stdout.write(`${rows.length} guarded rows under ${guardedKeyOf(withKey, maxBase)}\n`);
  return 0;
};

const calibrateCommand = async (): Promise<number> => {
  const arrivals = await readPocArrivals({
    dataDir: corpusDir,
    startHour: Number(flag('--slice-start-hour', '10')),
    hours: Number(flag('--slice-hours', '2')),
  });
  const laned = assignLanes(
    arrivals,
    NOVEMBER_LANE_RATES,
    NOVEMBER_BASE_CONFIG.filterKinds,
    NOVEMBER_BASE_CONFIG.seed
  );
  const rows = [
    { name: 'baseline', config: NOVEMBER_BASE_CONFIG, reference: NOVEMBER_BASELINE },
    { name: 'layered', config: NOVEMBER_LAYERED_CONFIG, reference: NOVEMBER_LAYERED },
  ].map(({ name, config, reference }) => ({
    name,
    reference,
    report: reportOf(simulateWorker(laned, config)),
  }));
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'calibration.json'), `${JSON.stringify(rows, null, 2)}\n`);
  for (const { name, reference, report } of rows) {
    process.stdout.write(
      `${name}: open ${report.openAlerts} (${reference.openAlerts}), with verdict ${report.withVerdict} (${reference.withVerdict}), model calls ${report.modelCalls} (${reference.modelCalls}), within 15 min ${(report.within15MinutesShare * 100).toFixed(1)}% (${(reference.within15Share * 100).toFixed(1)}%), attacks found ${report.attacksFound} (${reference.attacksFound}), attacks dismissed ${report.attacksDismissed} (${reference.attacksDismissed}); by source ${JSON.stringify(Object.fromEntries(Object.entries(report.bySource).map(([source, counts]) => [source, counts.verdicts])))}\n`
    );
  }
  return 0;
};

const REPLAY_SIDES = [
  { name: 'today', filter: false, severityFirst: false, cache: false },
  { name: 'cache', filter: false, severityFirst: true, cache: true },
  { name: 'layers', filter: true, severityFirst: true, cache: true },
] as const;

const makeProfileCommand = async (): Promise<number> => {
  const meta = JSON.parse(fs.readFileSync(path.join(corpusDir, 'meta.json'), 'utf8')).params;
  const hours = Number(flag('--slice-hours', '2'));
  const arrivals = await readPocArrivals({
    dataDir: corpusDir,
    startHour: Number(flag('--slice-start-hour', '10')),
    hours,
  });
  const profile = profileOfArrivals(path.basename(corpusDir), arrivals, hours, {
    meanKeySize: meta.meanKeySize,
    keySizeSigma: meta.keySizeSigma,
    sameWindow: meta.default.sameWindow,
    sameHour: meta.default.sameHour,
    burstSize: meta.bursts.size,
    burstCount: 0,
  });
  fs.mkdirSync(path.dirname(outDir), { recursive: true });
  fs.writeFileSync(outDir, `${JSON.stringify(profile, null, 2)}\n`);
  process.stdout.write(
    `${profile.name}: ${Math.round(profile.alertsPerHour * hours)} alerts, ${profile.rules.length} rules, kinds ${JSON.stringify(profile.kindShares)}\n`
  );
  return 0;
};

const mean = (values: number[]): number => values.reduce((a, b) => a + b, 0) / values.length;

const median = (values: number[]): number =>
  [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

const replayCommand = (): number => {
  const { records } = readCorpus(corpusDir);
  const profile = readProfile(flag('--profile', ''));
  const variant = flag('--variant', '');
  if (!variant) throw new Error('--variant <variant key> is required');
  const repeats = flag('--repeat', '0').split(',').map(Number);
  const routineShares = flag('--routine-shares', 'none')
    .split(',')
    .map((value) => (value === 'none' ? undefined : Number(value)));
  const allRows = readResults(path.join(flag('--results', ''), 'results.jsonl'));
  const dev = new Set(
    records.filter((record) => record.split === 'dev').map((record) => record.id)
  );
  const devRecords = records.filter((record) => dev.has(record.id));
  const seeds = positiveInt('--seeds', '5');
  const budget = Number(flag('--budget', '1300'));
  const summary = repeats.flatMap((repeat) => {
    const rows = allRows.filter(
      (row) => row.variantKey === variant && row.repeat === repeat && row.lane
    );
    const lanes = new Map(
      rows.filter((row) => dev.has(row.recordId)).map((row) => [row.recordId, row.lane as Lane])
    );
    const shares = benignLaneShares(devRecords, lanes);
    return routineShares.map((routineShare) => {
      const sides = REPLAY_SIDES.map((side) => ({
        side: side.name,
        reports: Array.from({ length: seeds }, (_unused, index) => {
          const seed = `replay-${index + 1}`;
          const drawn = drawArrivals({ profile, records: devRecords, lanes, seed, routineShare });
          const arrivals = args.includes('--november-lanes')
            ? assignLanes(drawn, NOVEMBER_LANE_RATES, ['cloud'], seed)
            : drawn;
          if (
            index === 0 &&
            routineShare === routineShares[0] &&
            repeat === repeats[0] &&
            args.includes('--write-arrivals')
          ) {
            writeArrivalFiles(path.join(outDir, 'arrivals'), arrivals);
          }
          return reportOf(
            simulateWorker(arrivals, {
              ...NOVEMBER_BASE_CONFIG,
              seed,
              budgetPerHour: budget,
              durationMinutes: profile.hours * 60,
              filter: side.filter,
              filterKinds: ['cloud'],
              severityFirst: side.severityFirst,
              cache: side.cache ? NOVEMBER_LAYERED_CONFIG.cache : undefined,
            })
          );
        }),
      }));
      return {
        repeat,
        routineShare,
        shares,
        expected: expectedFilter(profile, shares, routineShare ?? 0.5),
        sides,
      };
    });
  });
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(
    path.join(outDir, 'replay.json'),
    `${JSON.stringify({ variant, seeds, summary }, null, 2)}\n`
  );
  const f0 = (value: number): string => value.toFixed(0);
  for (const { repeat, routineShare, shares, expected, sides } of summary) {
    process.stdout.write(
      `repeat ${repeat}, routine share ${routineShare ?? 'corpus mix'}: benign lane share harmless routine ${(shares.harmlessRoutine * 100).toFixed(0)}% (${shares.records.harmlessRoutine} records), hard ${(shares.harmlessHard * 100).toFixed(0)}% (${shares.records.harmlessHard}), attacks ${(shares.attack * 100).toFixed(0)}% (${shares.records.attack}); expected filter verdicts ${f0(expected.filterVerdicts)}, expected attack alerts dismissed ${f0(expected.attacksDismissed)}\n`
    );
    for (const { side, reports } of sides) {
      process.stdout.write(
        `  ${side.padEnd(6)} verdicts mean ${f0(mean(reports.map((r) => r.withVerdict)))} median ${f0(median(reports.map((r) => r.withVerdict)))}; filter verdicts mean ${f0(mean(reports.map((r) => r.bySource.filter.verdicts)))}; cache ${f0(mean(reports.map((r) => r.bySource.cache.verdicts)))}; attacks dismissed mean ${mean(reports.map((r) => r.attacksDismissed)).toFixed(1)} (by filter ${mean(reports.map((r) => r.bySource.filter.attacksDismissed)).toFixed(1)}); attacks found mean ${f0(mean(reports.map((r) => r.attacksFound)))}\n`
      );
    }
  }
  return 0;
};

const main = async (): Promise<number> => {
  if (!corpusDir || !outDir) throw new Error(USAGE);
  if (command === 'calibrate') return calibrateCommand();
  if (command === 'make-profile') return makeProfileCommand();
  if (command === 'replay') return replayCommand();
  if (command === 'plan') return planCommand();
  if (command === 'run') return runCommand();
  if (command === 'summarize') return summarizeCommand();
  if (command === 'population') return populationCommand();
  if (command === 'compare') return compareCommand();
  if (command === 'sweep') return sweepCommand();
  if (command === 'guard') return guardCommand();
  throw new Error(USAGE);
};

main().then(
  (code) => {
    process.exitCode = code;
  },
  (error) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
);
