/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { execSync } from 'child_process';
import { writeFileSync, mkdirSync, rmSync } from 'fs';
import { resolve } from 'path';
import { run } from '@kbn/dev-cli-runner';
import { createFailError } from '@kbn/dev-cli-errors';
import {
  normalizeObjectUnions,
  runOasdiff,
  runOasdiffStructural,
  parseOasdiff,
  applyAllowlist,
  buildRequestBodyIndex,
  detectAdditionalPropertiesTightening,
} from '../src/diff';
import { loadOas } from '../src/input/load_oas';
import { formatFailure } from '../src/report/format_failure';
import { writeImpactReport } from '../src/report/write_impact_report';
import type { ImpactReportEntry } from '../src/report/write_impact_report';
import type { BreakingChange } from '../src/diff';
import { loadAllowlist } from '../src/allowlist/load_allowlist';
import { resolveTier, isGatingTier } from '../src/stability';

type Distribution = 'stack' | 'serverless';

const GIT_SHOW_MAX_BUFFER = 50 * 1024 * 1024;

interface CheckContractsOptions {
  distribution: Distribution;
  specPath: string;
  baseBranch: string;
  mergeBase?: string;
  allowlistPath?: string;
  reportPath?: string;
}

const TMP_DIR = resolve(__dirname, '..', 'target', 'tmp');

const getDefaultSpecPath = (distribution: Distribution): string =>
  distribution === 'stack'
    ? 'oas_docs/output/kibana.yaml'
    : 'oas_docs/output/kibana.serverless.yaml';

const validateDistribution = (distribution: string | undefined): Distribution => {
  if (!distribution || !['stack', 'serverless'].includes(distribution)) {
    throw new Error('--distribution must be either "stack" or "serverless"');
  }
  return distribution as Distribution;
};

const resolveElasticRemote = (): string => {
  try {
    const remoteOutput = execSync('git remote -v', {
      encoding: 'utf-8',
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const match = remoteOutput
      .split('\n')
      .find(
        (line) =>
          line.toLowerCase().includes('github.com/elastic/kibana') ||
          line.toLowerCase().includes('github.com:elastic/kibana')
      );
    if (match) {
      return match.split(/\t|\s/)[0];
    }
  } catch {
    // fall through
  }
  return 'origin';
};

const isFileNotInCommit = (error: unknown): boolean => {
  const stderr = (error as { stderr?: Buffer | string })?.stderr?.toString() ?? '';
  return stderr.includes('does not exist in') || stderr.includes('path not found');
};

const getBaseOasFromMergeBase = (
  specPath: string,
  mergeBase: string,
  distribution: Distribution
): string | null => {
  mkdirSync(TMP_DIR, { recursive: true });
  const tmpPath = resolve(TMP_DIR, `base-${distribution}-${Date.now()}.yaml`);

  try {
    const baseContent = execSync(`git show ${mergeBase}:${specPath}`, {
      encoding: 'utf-8',
      maxBuffer: GIT_SHOW_MAX_BUFFER,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    writeFileSync(tmpPath, baseContent);
    return tmpPath;
  } catch (error) {
    if (isFileNotInCommit(error)) {
      return null;
    }
    throw error;
  }
};

const getBaseOasFromRemote = (
  specPath: string,
  baseBranch: string,
  remote: string,
  distribution: Distribution
): string | null => {
  mkdirSync(TMP_DIR, { recursive: true });
  const tmpPath = resolve(TMP_DIR, `base-${distribution}-${Date.now()}.yaml`);

  try {
    const baseContent = execSync(`git show ${remote}/${baseBranch}:${specPath}`, {
      encoding: 'utf-8',
      maxBuffer: GIT_SHOW_MAX_BUFFER,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    writeFileSync(tmpPath, baseContent);
    return tmpPath;
  } catch {
    execSync(`git fetch ${remote} ${baseBranch} --depth=1`, {
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    try {
      const baseContent = execSync(`git show ${remote}/${baseBranch}:${specPath}`, {
        encoding: 'utf-8',
        maxBuffer: GIT_SHOW_MAX_BUFFER,
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      writeFileSync(tmpPath, baseContent);
      return tmpPath;
    } catch (error) {
      if (isFileNotInCommit(error)) {
        return null;
      }
      throw error;
    }
  }
};

const cleanup = (tmpPath: string) => {
  if (tmpPath) {
    try {
      rmSync(tmpPath, { force: true });
    } catch {
      // best effort
    }
  }
};

run(
  async ({ flags, log }) => {
    const distribution = validateDistribution(flags.distribution as string);
    const opts: CheckContractsOptions = {
      distribution,
      specPath: (flags.specPath as string) || getDefaultSpecPath(distribution),
      baseBranch: (flags.baseBranch as string) || 'main',
      mergeBase: (flags.mergeBase as string) || undefined,
      allowlistPath: (flags.allowlistPath as string) || undefined,
      reportPath: (flags.reportPath as string) || undefined,
    };

    log.info(`Checking ${opts.distribution} API contracts...`);
    log.info(`Current spec: ${opts.specPath}`);

    let basePath: string | null;
    if (opts.mergeBase) {
      log.info(`Using merge base: ${opts.mergeBase}`);
      basePath = getBaseOasFromMergeBase(opts.specPath, opts.mergeBase, opts.distribution);
    } else {
      const remote = resolveElasticRemote();
      log.info(`Base: ${remote}/${opts.baseBranch}`);
      basePath = getBaseOasFromRemote(opts.specPath, opts.baseBranch, remote, opts.distribution);
    }

    if (!basePath) {
      log.warning('No base OAS found - skipping check');
      return;
    }

    try {
      const currentPath = resolve(process.cwd(), opts.specPath);
      const currentOas = await loadOas(currentPath);
      const baseOas = await loadOas(basePath);
      const requestBodyIndex = buildRequestBodyIndex(currentOas);
      const { count: normalized, entries: unionEntries } = normalizeObjectUnions(
        baseOas,
        currentOas,
        requestBodyIndex
      );
      if (normalized > 0) {
        log.info(`Normalized ${normalized} object-to-union transition(s) for comparison`);
        writeFileSync(basePath, JSON.stringify(baseOas));
      }

      let diffEntries;
      let structuralDiff: unknown;
      try {
        diffEntries = runOasdiff(basePath, currentPath);
        structuralDiff = runOasdiffStructural(basePath, currentPath);
      } catch (error: unknown) {
        // Some older branch specs (e.g. 9.3) have example objects incorrectly
        // placed under `#/components/schemas/` instead of `#/components/examples/`.
        // oasdiff rightfully rejects these malformed specs. Rather than failing
        // CI when comparing against affected branches, we warn and skip.
        // This can be removed once all supported base branches have correct specs.
        if ((error as Error)?.message?.includes('expecting ref to example object')) {
          log.warning(
            'oasdiff cannot parse the base spec (likely due to example objects ' +
              'misplaced under components/schemas). Skipping breaking change detection.'
          );
          return;
        }
        throw error;
      }

      const { entries: syntheticEntries, warnings: detectorWarnings } =
        detectAdditionalPropertiesTightening(structuralDiff, requestBodyIndex);

      for (const warning of detectorWarnings) {
        log.warning(warning);
      }

      const allBreakingChanges = parseOasdiff([
        ...diffEntries,
        ...syntheticEntries,
        ...unionEntries,
      ]);

      // Every completed run writes a report, even an empty one, so the notifier can
      // tell a clean run apart from a skipped or failed one and clear a stale comment.
      const writeReport = (entries: ImpactReportEntry[]) => {
        if (!opts.reportPath) {
          return;
        }
        writeImpactReport(opts.reportPath, { distribution: opts.distribution, entries });
        log.info(`Impact report written to ${opts.reportPath}`);
      };

      if (allBreakingChanges.length === 0) {
        writeReport([]);
        log.success('No breaking changes detected');
        return;
      }

      // Suppress approved breaks across the whole surface. The allowlist is the
      // per-change escape hatch, tier-agnostic: an entry here clears the change
      // whether it is stable or tech_preview.
      const allowlist = loadAllowlist(opts.allowlistPath);
      const { breakingChanges, allowlistedChanges } = applyAllowlist(allBreakingChanges, allowlist);

      if (allowlistedChanges.length > 0) {
        log.info(`${allowlistedChanges.length} allowlisted change(s) ignored`);
      }

      // Tier from the base spec (the API as it existed before the break).
      const toEntry = (change: BreakingChange): ImpactReportEntry => {
        const { tier, since } = resolveTier(baseOas, change);
        const entry: ImpactReportEntry = {
          path: change.path,
          method: change.method,
          reason: change.reason,
          oasdiffId: change.oasdiffId,
          source: change.source,
          tier,
        };
        if (since !== undefined) {
          entry.since = since;
        }
        if (change.reportOnly) {
          entry.reportOnly = true;
          entry.policyReason = change.policyReason;
        }
        return entry;
      };

      // Classify every breaking change by tier. All tiers are reported so the PR
      // notifier can surface experimental breaks as an informational section, but
      // only stable and tech_preview gate: experimental APIs do not
      const entries = breakingChanges.map(toEntry);

      // Allowlisted stable and tech_preview changes no longer gate, but they still
      // ship as breaking changes, so they stay in the report to keep the release
      // note guidance in front of the author.
      const allowlistedEntries: ImpactReportEntry[] = allowlistedChanges
        .map(toEntry)
        .filter((entry) => isGatingTier(entry.tier) && !entry.reportOnly)
        .map((entry) => ({ ...entry, allowlisted: true }));
      const reportEntries = [...entries, ...allowlistedEntries];

      writeReport(reportEntries);

      if (breakingChanges.length === 0) {
        if (allowlistedEntries.length > 0) {
          log.info(formatFailure(reportEntries));
        }
        log.success('All breaking changes are allowlisted');
        return;
      }

      const gatingEntries = entries.filter(
        (entry) => isGatingTier(entry.tier) && !entry.reportOnly
      );
      const reportOnlyCount = entries.filter((entry) => entry.reportOnly).length;
      const experimentalCount = entries.filter(
        (entry) => !entry.reportOnly && !isGatingTier(entry.tier)
      ).length;
      if (experimentalCount > 0) {
        log.info(
          `${experimentalCount} experimental-tier breaking change(s) reported (informational, not blocking)`
        );
      }
      if (reportOnlyCount > 0) {
        log.info(
          `${reportOnlyCount} change(s) matched a report-only rule (informational, not blocking)`
        );
      }

      if (gatingEntries.length === 0) {
        log.info(formatFailure(reportEntries));
        log.success('No breaking changes detected in stable or tech_preview APIs');
        return;
      }

      const stableCount = gatingEntries.filter((entry) => entry.tier === 'stable').length;
      const techPreviewCount = gatingEntries.length - stableCount;

      log.error(formatFailure(reportEntries));
      throw createFailError(
        `Detected ${gatingEntries.length} breaking change(s) in stable/tech_preview APIs: ` +
          `${stableCount} stable, ${techPreviewCount} tech_preview`
      );
    } finally {
      cleanup(basePath);
    }
  },
  {
    description:
      'Check API contracts for breaking changes across the stable and tech_preview API surface',
    flags: {
      string: [
        'distribution',
        'specPath',
        'baseBranch',
        'mergeBase',
        'allowlistPath',
        'reportPath',
      ],
      help: `
        --distribution       Required. Either "stack" or "serverless"
        --specPath           Path to the current OpenAPI spec (default: oas_docs/output/kibana*.yaml)
        --baseBranch         Base branch to compare against (default: main)
        --mergeBase          Merge base commit SHA (used in CI, skips remote resolution)
        --allowlistPath      Override allowlist path (default: packages/kbn-api-contracts/allowlist.json)
        --reportPath         Write a JSON impact report to this path (used by CI for PR notifications)

        Examples:
          # CI: check using merge base SHA
          node scripts/check_contracts.ts --distribution stack --mergeBase abc123

          # Local: check stack contracts against main (auto-detects elastic/kibana remote)
          node scripts/check_contracts.ts --distribution stack

          # Local: check serverless contracts against main
          node scripts/check_contracts.ts --distribution serverless

          # Local: check against a specific commit
          node scripts/check_contracts.ts --distribution stack --mergeBase <commit-sha>
      `,
    },
  }
);
