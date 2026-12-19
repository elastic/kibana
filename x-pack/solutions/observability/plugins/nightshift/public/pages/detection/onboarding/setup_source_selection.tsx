/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { lazy, Suspense, useState } from 'react';
import {
  EuiButton,
  EuiButtonEmpty,
  EuiButtonIcon,
  EuiCode,
  EuiFlexGroup,
  EuiFlexItem,
  EuiLoadingSpinner,
  EuiHorizontalRule,
  EuiIcon,
  EuiPanel,
  EuiSpacer,
  EuiText,
  EuiTitle,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { getEbtProps } from '@kbn/ebt-click';
import type { SourceFormValues } from '../../../components/entities/source/source_flyout/source_flyout';
import { useRecommendedSources } from '../../../data/sources/use_recommended_sources';
import type { SourceDraftToCreate } from '../../../data/sources/use_create_sources';
import { HOW_DETECTION_WORKS_TITLE, SELECT_SOURCES_TITLE } from './translations';
import { DetectionExplainer } from './detection_explainer';
import { NIGHTSHIFT_EBT_ACTIONS, NIGHTSHIFT_EBT_ELEMENTS } from '../../../common/ebt_constants';

const SourceFlyout = lazy(() =>
  import('../../../components/entities/source/source_flyout/source_flyout').then((m) => ({
    default: m.SourceFlyout,
  }))
);
const review = i18n.translate('xpack.nightshift.detectionSetup.reviewSource', {
  defaultMessage: 'Review and add',
});
const edit = i18n.translate('xpack.nightshift.detectionSetup.editSource', {
  defaultMessage: 'Edit source',
});
const create = i18n.translate('xpack.nightshift.detectionSetup.createSource', {
  defaultMessage: 'Create source',
});

export const SetupSourceSelection = ({
  drafts,
  createdDraftIds,
  onChange,
  disabled,
}: {
  disabled: boolean;
  drafts: SourceDraftToCreate[];
  createdDraftIds: string[];
  onChange: (drafts: SourceDraftToCreate[]) => void;
}) => {
  const recommendations = useRecommendedSources();
  const [editing, setEditing] = useState<{
    draftId: string;
    initialValues?: Partial<SourceFormValues>;
  }>();
  const addDraft = (values: SourceFormValues) => {
    if (!editing) return;
    const draft = {
      ...values,
      description: values.description.trim() ? values.description : undefined,
      draftId: editing.draftId,
    };
    onChange(
      drafts.some((item) => item.draftId === draft.draftId)
        ? drafts.map((item) => (item.draftId === draft.draftId ? draft : item))
        : [...drafts, draft]
    );
  };
  return (
    <>
      <EuiTitle size="s">
        <h2>{HOW_DETECTION_WORKS_TITLE}</h2>
      </EuiTitle>
      <EuiSpacer size="s" />
      <DetectionExplainer />
      <EuiSpacer size="xl" />
      <EuiTitle size="s">
        <h2>{SELECT_SOURCES_TITLE}</h2>
      </EuiTitle>
      <EuiSpacer size="s" />
      <EuiPanel hasBorder>
        {recommendations.isInitialLoading && <EuiLoadingSpinner />}
        {recommendations.isError && (
          <EuiButtonEmpty
            data-test-subj="nightshiftSetupSourceSelectionRetryLoadingRecommendedSourcesButton"
            onClick={() => void recommendations.refetch()}
            {...getEbtProps({
              action: NIGHTSHIFT_EBT_ACTIONS.RETRY_SOURCE_RECOMMENDATIONS,
              element: NIGHTSHIFT_EBT_ELEMENTS.DETECTION_SETUP,
            })}
          >
            {i18n.translate('xpack.nightshift.detectionSetup.retrySources', {
              defaultMessage: 'Retry loading recommended sources',
            })}
          </EuiButtonEmpty>
        )}
        {drafts.map((draft) => (
          <React.Fragment key={draft.draftId}>
            <EuiFlexGroup alignItems="center">
              <EuiFlexItem>
                <EuiText size="s">
                  <strong>{draft.title}</strong> <EuiCode>{draft.esql}</EuiCode>
                </EuiText>
              </EuiFlexItem>
              {createdDraftIds.includes(draft.draftId) ? (
                <EuiFlexItem grow={false}>
                  <EuiIcon
                    type="check"
                    color="success"
                    title={i18n.translate('xpack.nightshift.detectionSetup.sourceAdded', {
                      defaultMessage: 'Source added',
                    })}
                  />
                </EuiFlexItem>
              ) : (
                <>
                  <EuiFlexItem grow={false}>
                    <EuiButtonEmpty
                      disabled={disabled}
                      data-test-subj="nightshiftSetupSourceEdit"
                      size="s"
                      onClick={() => setEditing({ draftId: draft.draftId, initialValues: draft })}
                      {...getEbtProps({
                        action: NIGHTSHIFT_EBT_ACTIONS.EDIT_DRAFT_SOURCE,
                        element: NIGHTSHIFT_EBT_ELEMENTS.DETECTION_SETUP,
                      })}
                    >
                      {edit}
                    </EuiButtonEmpty>
                  </EuiFlexItem>
                  <EuiFlexItem grow={false}>
                    <EuiButtonIcon
                      disabled={disabled}
                      data-test-subj="nightshiftSetupSourceRemove"
                      iconType="trash"
                      aria-label={i18n.translate('xpack.nightshift.detectionSetup.removeSource', {
                        defaultMessage: 'Remove {name}',
                        values: { name: draft.title },
                      })}
                      onClick={() =>
                        onChange(drafts.filter((item) => item.draftId !== draft.draftId))
                      }
                      {...getEbtProps({
                        action: NIGHTSHIFT_EBT_ACTIONS.REMOVE_DRAFT_SOURCE,
                        element: NIGHTSHIFT_EBT_ELEMENTS.DETECTION_SETUP,
                      })}
                    />
                  </EuiFlexItem>
                </>
              )}
            </EuiFlexGroup>
            <EuiHorizontalRule margin="m" />
          </React.Fragment>
        ))}
        {recommendations.data
          ?.filter(
            (rec) =>
              !createdDraftIds.includes(rec.id) && !drafts.some((draft) => draft.draftId === rec.id)
          )
          .map((rec) => (
            <React.Fragment key={rec.id}>
              <EuiFlexGroup
                alignItems="center"
                justifyContent="flexEnd"
                responsive={false}
                wrap
                gutterSize="m"
              >
                <EuiFlexItem css={{ minInlineSize: 'min(100%, 16rem)' }}>
                  <EuiText size="s">
                    <strong>{rec.title}</strong>
                    <p>
                      {rec.description} <EuiCode>{rec.esql}</EuiCode>
                    </p>
                  </EuiText>
                </EuiFlexItem>
                <EuiFlexItem grow={false}>
                  <EuiButton
                    fill={drafts.length === 0}
                    disabled={disabled}
                    data-test-subj="nightshiftSetupSourceReview"
                    size="s"
                    onClick={() =>
                      setEditing({
                        draftId: rec.id,
                        initialValues: { ...rec, description: rec.description ?? '' },
                      })
                    }
                    {...getEbtProps({
                      action: NIGHTSHIFT_EBT_ACTIONS.REVIEW_DRAFT_SOURCE,
                      element: NIGHTSHIFT_EBT_ELEMENTS.DETECTION_SETUP,
                    })}
                  >
                    {review}
                  </EuiButton>
                </EuiFlexItem>
              </EuiFlexGroup>
              <EuiHorizontalRule margin="m" />
            </React.Fragment>
          ))}
        <EuiButtonEmpty
          disabled={disabled}
          data-test-subj="nightshiftSetupSourceCreate"
          iconType="plus"
          onClick={() => setEditing({ draftId: crypto.randomUUID() })}
          {...getEbtProps({
            action: NIGHTSHIFT_EBT_ACTIONS.CREATE_DRAFT_SOURCE,
            element: NIGHTSHIFT_EBT_ELEMENTS.DETECTION_SETUP,
          })}
        >
          {create}
        </EuiButtonEmpty>
      </EuiPanel>
      {editing && (
        <Suspense fallback={<EuiLoadingSpinner />}>
          <SourceFlyout
            initialValues={editing.initialValues}
            onSubmit={addDraft}
            onClose={() => setEditing(undefined)}
          />
        </Suspense>
      )}
    </>
  );
};
