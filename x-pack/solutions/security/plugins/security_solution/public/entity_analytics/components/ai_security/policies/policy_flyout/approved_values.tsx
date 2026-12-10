/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo, useState } from 'react';
import {
  EuiButton,
  EuiComboBox,
  EuiFlexGroup,
  EuiFlexItem,
  EuiSpacer,
  EuiText,
  EuiTitle,
} from '@elastic/eui';
import { KbnDangerCallout } from '@kbn/ui-callout';
import {
  getObservedValue,
  normalisePolicyValues,
  type AiPolicyDefinition,
} from '../../../../../../common/entity_analytics/ai_security/policies/policy_definitions';
import type { PolicyPreviewResponse } from '../../../../../../common/entity_analytics/ai_security/policies/policy_types';
import { usePolicyPreview } from '../../hooks/use_policies';
import type { PolicyRule, PolicyState } from '../policies_api';
import { OBSERVED_VALUE, ObservedPolicyValue, PolicyCondition } from '../policy_condition';
import { POLICIES_TEST_IDS } from '../test_ids';
import * as i18n from '../translations';

const same = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((value, i) => value === b[i]);

const PreviewResult = ({
  definition,
  approved,
  preview,
}: {
  definition: AiPolicyDefinition;
  approved: readonly string[];
  preview: PolicyPreviewResponse;
}) => (
  <>
    <PolicyCondition definition={definition} approved={approved.join(', ') || i18n.NONE} />
    <EuiText size="xs" color="subdued">
      {i18n.PREVIEW_WINDOW}
    </EuiText>
    {preview.truncated && (
      <EuiText size="xs" color="warning">
        {i18n.PREVIEW_TRUNCATED}
      </EuiText>
    )}
    <EuiSpacer size="xs" />
    {(['match', 'approved', 'cannot_evaluate'] as const).map((evaluation) => (
      <div key={evaluation} data-test-subj={`aiSecurityPreview-${evaluation}`}>
        <EuiText size="s">
          <strong>
            {i18n.EVALUATION_LABEL(evaluation)}
            {': '}
            {preview.counts[evaluation]}
          </strong>
        </EuiText>
        {preview.actions
          .filter((action) => action.evaluation === evaluation)
          .slice(0, 8)
          .map((action) => (
            <EuiText size="xs" color="subdued" key={`${evaluation}-${action.actionKey}`}>
              {action.time ? new Date(action.time).toLocaleString() : '-'}
              {' · '}
              {action.toolName ?? action.tool ?? ''}{' '}
              {action.account ? i18n.THROUGH_ACCOUNT(action.account) : ''}
              {' · '}
              {i18n.SOURCE_NAME(action.source)}
              {' · '}
              {OBSERVED_VALUE}{' '}
              <ObservedPolicyValue
                value={getObservedValue(definition, action)}
                cannotEvaluate={evaluation === 'cannot_evaluate'}
              />
            </EuiText>
          ))}
      </div>
    ))}
  </>
);

export const ApprovedValues = ({
  definition,
  state,
  publish,
  publishing,
  publishError,
}: {
  definition: AiPolicyDefinition;
  state: PolicyState;
  publish: (approved: readonly string[]) => Promise<PolicyRule>;
  publishing: boolean;
  publishError: boolean;
}) => {
  const [values, setValues] = useState<readonly string[] | undefined>();
  const [published, setPublished] = useState<number | undefined>();
  const preview = usePolicyPreview();
  const edited = values ?? state.approved;
  const dirty = !same(normalisePolicyValues(definition.valueKind, edited), state.approved);
  const options = useMemo(() => edited.map((label) => ({ label })), [edited]);

  return (
    <section>
      <EuiTitle size="xs">
        <h3>{i18n.EDIT_VALUES}</h3>
      </EuiTitle>
      <EuiSpacer size="s" />
      <PolicyCondition
        definition={definition}
        approved={
          <EuiComboBox
            fullWidth
            aria-label={definition.valuesLabel}
            placeholder={i18n.VALUES_PLACEHOLDER[definition.valueKind]}
            selectedOptions={options}
            onCreateOption={(value) => setValues([...edited, value])}
            onChange={(selected) => setValues(selected.map(({ label }) => label))}
            noSuggestions
            data-test-subj={POLICIES_TEST_IDS.values(definition.id)}
          />
        }
      />
      <EuiSpacer size="s" />
      <EuiFlexGroup gutterSize="s" responsive={false} alignItems="center">
        <EuiFlexItem grow={false}>
          <EuiButton
            size="s"
            isLoading={preview.isLoading}
            onClick={() =>
              preview.mutate({
                policyId: definition.id,
                approved: normalisePolicyValues(definition.valueKind, edited),
              })
            }
            data-test-subj={POLICIES_TEST_IDS.preview(definition.id)}
          >
            {i18n.PREVIEW_BUTTON}
          </EuiButton>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiButton
            size="s"
            fill
            isDisabled={!dirty}
            isLoading={publishing}
            onClick={async () => {
              try {
                const updated = await publish(normalisePolicyValues(definition.valueKind, edited));
                setValues(undefined);
                setPublished(updated.version);
              } catch {
                // The mutation displays its error and the unsaved values stay in the editor.
              }
            }}
            data-test-subj={POLICIES_TEST_IDS.publish(definition.id)}
          >
            {i18n.PUBLISH_BUTTON}
          </EuiButton>
        </EuiFlexItem>
        <EuiFlexItem>
          <EuiText size="xs" color="subdued">
            {published && !dirty ? i18n.PUBLISHED(published) : !dirty ? i18n.UNCHANGED : ''}
          </EuiText>
        </EuiFlexItem>
      </EuiFlexGroup>
      {preview.isError && <KbnDangerCallout announceOnMount title={i18n.PREVIEW_ERROR} />}
      {publishError && <KbnDangerCallout announceOnMount title={i18n.PUBLISH_ERROR} />}
      {preview.data && preview.variables && (
        <>
          <EuiSpacer size="s" />
          <PreviewResult
            definition={definition}
            approved={preview.variables.approved}
            preview={preview.data}
          />
        </>
      )}
    </section>
  );
};
