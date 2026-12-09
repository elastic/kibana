/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo, useState } from 'react';
import {
  EuiAccordion,
  EuiButton,
  EuiButtonEmpty,
  EuiButtonGroup,
  EuiCodeBlock,
  EuiComboBox,
  EuiFieldNumber,
  EuiFieldText,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFlyout,
  EuiFlyoutBody,
  EuiFlyoutFooter,
  EuiFlyoutHeader,
  EuiForm,
  EuiFormRow,
  EuiHorizontalRule,
  EuiLink,
  EuiSpacer,
  EuiText,
  EuiTextColor,
  EuiTitle,
  useGeneratedHtmlId,
  type EuiComboBoxOptionOption,
} from '@elastic/eui';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import { KbnDangerCallout, KbnSuccessCallout } from '@kbn/ui-callout';
import {
  CI_RUN_LIMITS,
  buildCiRunEnv,
  type CiRunRef,
  type CiRunSummary,
} from '../../../common/ci_runs/ci_runs';
import {
  useCiModels,
  useCiSuites,
  useCiTokenStatus,
  useRunInCi,
} from '../../hooks/use_ci_runs_api';
import { BuildkiteTokenPanel } from './buildkite_token_panel';
import {
  INITIAL_FORM_STATE,
  applySuiteDefaults,
  getJudgeOptions,
  getModelGroupOptions,
  getShardJudges,
  summarizeShardIds,
  toCiRunRef,
  validateRunInCiForm,
  type RunInCiFormState,
} from './form_state';
import { ON_DEMAND_RUNS_PATH, useAppLink } from '../../hooks/use_app_link';
import { runInCiStrings } from './translations';

const toOptions = (values: string[]): Array<EuiComboBoxOptionOption<string>> =>
  values.map((value) => ({ label: value, value }));

const toValues = (options: Array<EuiComboBoxOptionOption<string>>): string[] =>
  options.map(({ value, label }) => value ?? label);

/** One-click on-demand eval suite runs in Buildkite, authenticated with the user's own token. */
export const RunInCiFlyout: React.FC<{
  onClose: () => void;
  /** Prefills the form, e.g. to run a previous run again. */
  initialForm?: RunInCiFormState;
}> = ({ onClose, initialForm = INITIAL_FORM_STATE }) => {
  const { services } = useKibana();
  const toasts = services.notifications?.toasts;
  const flyoutTitleId = useGeneratedHtmlId({ prefix: 'evalsRunInCiTitle' });

  const [form, setForm] = useState<RunInCiFormState>(initialForm);
  const [suitesRef, setSuitesRef] = useState<CiRunRef | undefined>(() => toCiRunRef(initialForm));
  const [startedRun, setStartedRun] = useState<CiRunSummary | undefined>();

  const {
    data: tokenStatus,
    isLoading: isLoadingToken,
    isError: isTokenError,
  } = useCiTokenStatus();
  const isTokenConfigured = Boolean(tokenStatus?.configured);
  // Setup is shown only until the user has a token; it's managed on the On-demand runs tab.
  const needsToken = !isLoadingToken && (isTokenError || !isTokenConfigured);
  const {
    data: suitesData,
    isFetching: isLoadingSuites,
    error: suitesError,
  } = useCiSuites(suitesRef);
  const { data: modelsData, isLoading: isLoadingModels } = useCiModels();
  const runInCi = useRunInCi();
  const getAppLink = useAppLink(onClose);

  const suites = useMemo(() => suitesData?.suites ?? [], [suitesData]);
  const models = useMemo(() => modelsData?.models ?? [], [modelsData]);
  const suiteOptions = useMemo(
    () => suites.map(({ id, name }) => ({ label: name, value: id })),
    [suites]
  );
  const modelGroupOptions = useMemo(
    () => getModelGroupOptions(models, suites, form.suiteIds),
    [models, suites, form.suiteIds]
  );
  const judgeOptions = useMemo(() => getJudgeOptions(models, suites), [models, suites]);
  const shardJudges = useMemo(() => getShardJudges(suites, form.suiteIds), [suites, form.suiteIds]);

  const validation = useMemo(() => validateRunInCiForm(form), [form]);
  const envPreview = useMemo(() => {
    if (!validation.valid) {
      return undefined;
    }
    const env = buildCiRunEnv(validation.request, { suites, triggeredBy: '<you>' });
    return Object.entries(env)
      .map(([key, value]) => `${key}=${value}`)
      .join('\n');
  }, [validation, suites]);

  const update = (patch: Partial<RunInCiFormState>) =>
    setForm((current) => ({ ...current, ...patch }));

  const commitRef = (next: RunInCiFormState) => {
    const ref = toCiRunRef(next);
    if (ref) {
      setSuitesRef(ref);
    }
  };

  const run = () => {
    if (!validation.valid) {
      return;
    }
    runInCi.mutate(validation.request, {
      onSuccess: (summary) => {
        setStartedRun(summary);
        toasts?.addSuccess(runInCiStrings.getRunStartedTitle(summary.number));
      },
      onError: (error) => toasts?.addError(error as Error, { title: runInCiStrings.runError }),
    });
  };

  const selectedSuiteOptions = suiteOptions.filter(({ value }) => form.suiteIds.includes(value));

  return (
    <EuiFlyout
      onClose={onClose}
      size="m"
      ownFocus
      aria-labelledby={flyoutTitleId}
      data-test-subj="evalsRunInCiFlyout"
    >
      <EuiFlyoutHeader hasBorder>
        <EuiTitle size="m">
          <h2 id={flyoutTitleId}>{runInCiStrings.title}</h2>
        </EuiTitle>
        <EuiSpacer size="s" />
        <EuiText size="s" color="subdued">
          <p>{runInCiStrings.description}</p>
        </EuiText>
      </EuiFlyoutHeader>
      <EuiFlyoutBody>
        {startedRun && (
          <>
            <KbnSuccessCallout
              title={runInCiStrings.getRunStartedTitle(startedRun.number)}
              data-test-subj="evalsRunInCiStarted"
              text={
                <>
                  <p>{runInCiStrings.runStartedText}</p>
                  <EuiFlexGroup gutterSize="m" responsive={false}>
                    <EuiFlexItem grow={false}>
                      <EuiLink
                        {...getAppLink(ON_DEMAND_RUNS_PATH)}
                        data-test-subj="evalsRunInCiViewRuns"
                      >
                        {runInCiStrings.viewOnDemandRuns}
                      </EuiLink>
                    </EuiFlexItem>
                    <EuiFlexItem grow={false}>
                      <EuiLink href={startedRun.web_url} target="_blank" external>
                        {runInCiStrings.openInBuildkite}
                      </EuiLink>
                    </EuiFlexItem>
                  </EuiFlexGroup>
                </>
              }
            />
            <EuiSpacer size="m" />
          </>
        )}

        {needsToken && (
          <>
            <EuiTitle size="xs">
              <h3>{runInCiStrings.tokenSectionTitle}</h3>
            </EuiTitle>
            <EuiSpacer size="s" />
            <BuildkiteTokenPanel />
            <EuiHorizontalRule />
          </>
        )}

        <EuiTitle size="xs">
          <h3>{runInCiStrings.runSectionTitle}</h3>
        </EuiTitle>
        <EuiSpacer size="s" />
        <EuiForm component="form" onSubmit={(event) => event.preventDefault()}>
          <EuiFormRow
            label={runInCiStrings.titleLabel}
            helpText={runInCiStrings.titleHelp}
            fullWidth
          >
            <EuiFieldText
              fullWidth
              value={form.title}
              placeholder={runInCiStrings.titlePlaceholder}
              maxLength={CI_RUN_LIMITS.maxTitleLength}
              onChange={(event) => update({ title: event.target.value })}
              data-test-subj="evalsRunInCiTitle"
            />
          </EuiFormRow>
          <EuiFormRow label={runInCiStrings.refLabel} fullWidth>
            <EuiButtonGroup
              legend={runInCiStrings.refLabel}
              idSelected={form.refType}
              onChange={(id) => {
                const next = { ...form, refType: id as CiRunRef['type'] };
                setForm(next);
                commitRef(next);
              }}
              options={[
                { id: 'branch', label: runInCiStrings.refBranch },
                { id: 'pull_request', label: runInCiStrings.refPullRequest },
              ]}
            />
          </EuiFormRow>
          {form.refType === 'branch' ? (
            <EuiFormRow label={runInCiStrings.branchLabel} fullWidth>
              <EuiFieldText
                fullWidth
                value={form.branch}
                onChange={(event) => update({ branch: event.target.value })}
                onBlur={() => commitRef(form)}
                data-test-subj="evalsRunInCiBranch"
              />
            </EuiFormRow>
          ) : (
            <EuiFormRow label={runInCiStrings.pullRequestLabel} fullWidth>
              <EuiFieldText
                fullWidth
                value={form.pullRequest}
                placeholder="123456"
                onChange={(event) => update({ pullRequest: event.target.value })}
                onBlur={() => commitRef(form)}
                data-test-subj="evalsRunInCiPullRequest"
              />
            </EuiFormRow>
          )}

          <EuiFormRow
            label={runInCiStrings.suitesLabel}
            helpText={runInCiStrings.suitesHelp}
            isInvalid={Boolean(suitesError)}
            error={suitesError ? runInCiStrings.suitesLoadError : undefined}
            fullWidth
          >
            <EuiComboBox<string>
              fullWidth
              isInvalid={Boolean(suitesError)}
              isLoading={isLoadingSuites}
              options={suiteOptions}
              selectedOptions={selectedSuiteOptions}
              onChange={(options) =>
                setForm((current) =>
                  applySuiteDefaults(
                    current,
                    toValues(options).slice(0, CI_RUN_LIMITS.maxSuites),
                    suites
                  )
                )
              }
              data-test-subj="evalsRunInCiSuites"
            />
          </EuiFormRow>

          <EuiFormRow
            label={runInCiStrings.modelGroupsLabel}
            helpText={runInCiStrings.modelGroupsHelp}
            fullWidth
          >
            <EuiComboBox<string>
              fullWidth
              isLoading={isLoadingModels}
              options={modelGroupOptions}
              selectedOptions={toOptions(form.modelGroups)}
              onChange={(options) =>
                update({ modelGroups: toValues(options).slice(0, CI_RUN_LIMITS.maxModelGroups) })
              }
              onCreateOption={(value) =>
                update({
                  modelGroups: [...form.modelGroups, value.trim()].slice(
                    0,
                    CI_RUN_LIMITS.maxModelGroups
                  ),
                })
              }
              data-test-subj="evalsRunInCiModelGroups"
            />
          </EuiFormRow>

          <EuiFormRow
            label={runInCiStrings.judgeLabel}
            helpText={
              shardJudges.length > 0 ? (
                <>
                  {runInCiStrings.shardJudgesHelp}
                  <EuiSpacer size="xs" />
                  {shardJudges.map(({ judge, shardIds }) => (
                    <div key={judge} css={{ marginBottom: 2 }}>
                      <strong>{judge}</strong>{' '}
                      <EuiTextColor color="subdued">
                        {summarizeShardIds(shardIds, runInCiStrings.getShardSet).join(', ')}
                      </EuiTextColor>
                    </div>
                  ))}
                </>
              ) : (
                runInCiStrings.judgeHelp
              )
            }
            fullWidth
          >
            <EuiComboBox<string>
              fullWidth
              singleSelection={{ asPlainText: true }}
              isLoading={isLoadingModels}
              placeholder={
                shardJudges.length > 0
                  ? runInCiStrings.shardJudgesPlaceholder
                  : runInCiStrings.judgePlaceholder
              }
              options={judgeOptions}
              selectedOptions={form.judge ? toOptions([form.judge]) : []}
              onChange={(options) => update({ judge: toValues(options)[0] ?? '' })}
              onCreateOption={(value) => update({ judge: value.trim() })}
              data-test-subj="evalsRunInCiJudge"
            />
          </EuiFormRow>

          <EuiSpacer size="m" />
          <EuiAccordion id="evalsRunInCiAdvanced" buttonContent={runInCiStrings.advancedTitle}>
            <EuiSpacer size="s" />
            <EuiFormRow label={runInCiStrings.grepLabel} fullWidth>
              <EuiFieldText
                fullWidth
                value={form.grep}
                onChange={(event) => update({ grep: event.target.value })}
              />
            </EuiFormRow>
            {/* Form rows only space rows that directly follow them, so the pair needs its own. */}
            <EuiSpacer size="m" />
            <EuiFlexGroup gutterSize="m" responsive={false}>
              <EuiFlexItem>
                <EuiFormRow label={runInCiStrings.repetitionsLabel} fullWidth>
                  <EuiFieldNumber
                    fullWidth
                    min={1}
                    max={CI_RUN_LIMITS.maxRepetitions}
                    value={form.repetitions}
                    onChange={(event) => update({ repetitions: event.target.value })}
                  />
                </EuiFormRow>
              </EuiFlexItem>
              <EuiFlexItem>
                <EuiFormRow label={runInCiStrings.concurrencyLabel} fullWidth>
                  <EuiFieldNumber
                    fullWidth
                    min={1}
                    max={CI_RUN_LIMITS.maxConcurrency}
                    value={form.concurrency}
                    onChange={(event) => update({ concurrency: event.target.value })}
                  />
                </EuiFormRow>
              </EuiFlexItem>
            </EuiFlexGroup>
            <EuiSpacer size="m" />
            <EuiFormRow label={runInCiStrings.spaceIdsLabel} fullWidth>
              <EuiFieldText
                fullWidth
                placeholder="default"
                value={form.spaceIds}
                onChange={(event) => update({ spaceIds: event.target.value })}
              />
            </EuiFormRow>
            <EuiFormRow
              label={runInCiStrings.kibanaBuildIdLabel}
              helpText={runInCiStrings.kibanaBuildIdHelp}
              fullWidth
            >
              <EuiFieldText
                fullWidth
                value={form.kibanaBuildId}
                onChange={(event) => update({ kibanaBuildId: event.target.value })}
              />
            </EuiFormRow>
            <EuiFormRow label={runInCiStrings.slackChannelLabel} fullWidth>
              <EuiFieldText
                fullWidth
                placeholder="#my-channel"
                value={form.slackChannel}
                onChange={(event) => update({ slackChannel: event.target.value })}
              />
            </EuiFormRow>
          </EuiAccordion>
        </EuiForm>

        <EuiSpacer size="m" />
        {envPreview ? (
          <>
            <EuiText size="xs">
              <strong>{runInCiStrings.envPreviewTitle}</strong>
            </EuiText>
            <EuiSpacer size="xs" />
            <EuiCodeBlock language="bash" fontSize="s" paddingSize="s" isCopyable>
              {envPreview}
            </EuiCodeBlock>
          </>
        ) : (
          !validation.valid &&
          (validation.kind === 'invalid' ? (
            <KbnDangerCallout
              size="s"
              title={runInCiStrings.invalidInputTitle}
              text={<p>{validation.message}</p>}
              data-test-subj="evalsRunInCiInvalid"
            />
          ) : (
            <EuiText size="s" color="subdued" data-test-subj="evalsRunInCiIncomplete">
              <p>{validation.message}</p>
            </EuiText>
          ))
        )}
      </EuiFlyoutBody>
      <EuiFlyoutFooter>
        <EuiFlexGroup justifyContent="spaceBetween" responsive={false}>
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty onClick={onClose}>{runInCiStrings.closeButton}</EuiButtonEmpty>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiButton
              fill
              iconType="play"
              onClick={run}
              isLoading={runInCi.isLoading}
              isDisabled={!isTokenConfigured || !validation.valid}
              data-test-subj="evalsRunInCiSubmit"
            >
              {runInCiStrings.runButton}
            </EuiButton>
          </EuiFlexItem>
        </EuiFlexGroup>
      </EuiFlyoutFooter>
    </EuiFlyout>
  );
};
