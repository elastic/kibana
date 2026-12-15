/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import { css } from '@emotion/react';
import {
  EuiButton,
  EuiButtonEmpty,
  EuiButtonIcon,
  EuiCheckbox,
  EuiFieldText,
  EuiFilterButton,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFormErrorText,
  EuiIcon,
  EuiLink,
  EuiLoadingSpinner,
  EuiPopover,
  EuiPopoverFooter,
  EuiPopoverTitle,
  EuiSpacer,
  EuiText,
  EuiToolTip,
  useEuiTheme,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import {
  SAVED_VIEW_NAME_MAX_LENGTH,
  savedViewScope,
  type SavedView,
  type SavedViewScope,
  type ViewTab,
} from '../../../../../common/saved_views';
import { canSaveViews } from '../../../../capabilities';
import {
  APPLICATION_OVERVIEW_EBT_ELEMENTS,
  DIGITAL_EXPERIENCE_EBT_ACTIONS,
} from '../../../../ebt_constants';
import { useSavedViews } from '../../../../hooks/use_saved_views';
import { useKibanaServices } from '../../../../hooks/use_kibana_services';
import { useApplyView, useCurrentView } from '../../../../hooks/use_view_state';
import { httpErrorMessage } from '../../../../utils/http_error_message';
import type { SessionsListState } from '../../../sessions/hooks/use_sessions_list_query';

const LABEL = i18n.translate('xpack.digitalExperience.savedViews.buttonLabel', {
  defaultMessage: 'Views',
});

const TITLE = i18n.translate('xpack.digitalExperience.savedViews.title', {
  defaultMessage: 'Saved views',
});

const SUBTITLES = {
  overview: i18n.translate('xpack.digitalExperience.savedViews.subtitle', {
    defaultMessage:
      'A view keeps the filters, the query and the percentile. Everyone who uses this space sees it.',
  }),
  sessions: i18n.translate('xpack.digitalExperience.savedViews.sessionsSubtitle', {
    defaultMessage:
      'A view keeps the session filters and search. Everyone who uses this space sees it.',
  }),
  errors: i18n.translate('xpack.digitalExperience.savedViews.errorsSubtitle', {
    defaultMessage:
      'A view keeps the error filters and query. Everyone who uses this space sees it.',
  }),
  network: i18n.translate('xpack.digitalExperience.savedViews.networkSubtitle', {
    defaultMessage: 'A view keeps the network filters. Everyone who uses this space sees it.',
  }),
  mobileOverview: i18n.translate('xpack.digitalExperience.savedViews.mobileOverviewSubtitle', {
    defaultMessage:
      'A view keeps the mobile filters and session query. Everyone who uses this space sees it.',
  }),
  mobileCrashes: i18n.translate('xpack.digitalExperience.savedViews.mobileCrashesSubtitle', {
    defaultMessage:
      'A view keeps the mobile filters, query and choice of crashes or freezes. Everyone who uses this space sees it.',
  }),
};

const BUTTON_TEST_SUBJECTS = {
  overview: 'digitalExperienceOverviewSavedViews',
  sessions: 'digitalExperienceSessionsSavedViews',
  errors: 'digitalExperienceErrorsSavedViews',
  network: 'digitalExperienceNetworkSavedViews',
  mobileOverview: 'digitalExperienceMobileOverviewSavedViews',
  mobileCrashes: 'digitalExperienceMobileCrashesSavedViews',
};

const EMPTY = i18n.translate('xpack.digitalExperience.savedViews.empty', {
  defaultMessage: 'No saved views yet.',
});

const LOAD_ERROR = i18n.translate('xpack.digitalExperience.savedViews.loadError', {
  defaultMessage: 'Could not load the views.',
});

const NAME_PLACEHOLDER = i18n.translate('xpack.digitalExperience.savedViews.namePlaceholder', {
  defaultMessage: 'Name of the view',
});

const KEEP_TIME_RANGE = i18n.translate('xpack.digitalExperience.savedViews.keepTimeRange', {
  defaultMessage: 'Keep the time range',
});

const SAVE = i18n.translate('xpack.digitalExperience.savedViews.save', {
  defaultMessage: 'Save view',
});

const KEEPS_TIME_RANGE_TITLE = i18n.translate(
  'xpack.digitalExperience.savedViews.keepsTimeRangeTitle',
  { defaultMessage: 'Also sets the time range' }
);

const updateLabel = (name: string) =>
  i18n.translate('xpack.digitalExperience.savedViews.updateLabel', {
    defaultMessage: 'Save the current filters in {name}',
    values: { name },
  });

const deleteLabel = (name: string) =>
  i18n.translate('xpack.digitalExperience.savedViews.deleteLabel', {
    defaultMessage: 'Delete {name}',
    values: { name },
  });

const CANCEL = i18n.translate('xpack.digitalExperience.savedViews.cancel', {
  defaultMessage: 'Cancel',
});

/**
 * What a view's two changes ask again before they are made. Everyone in the space shares a view,
 * so replacing what it keeps asks first, like deleting it does.
 */
const CONFIRMATIONS = {
  update: {
    label: i18n.translate('xpack.digitalExperience.savedViews.confirmUpdate', {
      defaultMessage: 'Replace',
    }),
    color: 'primary',
    testSubj: 'digitalExperienceSavedViewConfirmUpdate',
    action: DIGITAL_EXPERIENCE_EBT_ACTIONS.SAVE_VIEW,
    element: APPLICATION_OVERVIEW_EBT_ELEMENTS.SAVED_VIEW_UPDATE_CONFIRM,
    cancelAction: DIGITAL_EXPERIENCE_EBT_ACTIONS.CANCEL_UPDATE_VIEW,
    cancelElement: APPLICATION_OVERVIEW_EBT_ELEMENTS.SAVED_VIEW_UPDATE,
  },
  delete: {
    label: i18n.translate('xpack.digitalExperience.savedViews.confirmDelete', {
      defaultMessage: 'Delete',
    }),
    color: 'danger',
    testSubj: 'digitalExperienceSavedViewConfirmDelete',
    action: DIGITAL_EXPERIENCE_EBT_ACTIONS.DELETE_VIEW,
    element: APPLICATION_OVERVIEW_EBT_ELEMENTS.SAVED_VIEW_DELETE_CONFIRM,
    cancelAction: DIGITAL_EXPERIENCE_EBT_ACTIONS.CANCEL_DELETE_VIEW,
    cancelElement: APPLICATION_OVERVIEW_EBT_ELEMENTS.SAVED_VIEW_DELETE,
  },
} as const;

type Confirmation = keyof typeof CONFIRMATIONS;

type SavedViewsMenuProps =
  | { sessions?: SessionsListState; tab?: never }
  | { sessions?: never; tab: ViewTab };

function SavedViewsPanel({
  source,
  scope,
  onApplied,
}: {
  source?: SessionsListState | ViewTab;
  scope: SavedViewScope;
  onApplied: () => void;
}) {
  const { euiTheme } = useEuiTheme();
  const { application } = useKibanaServices();
  const canSave = canSaveViews(application.capabilities);
  const { views: allViews, isLoading, error, create, update, remove } = useSavedViews();
  const views = allViews.filter((view) => savedViewScope(view) === scope);
  const { state, timeRange } = useCurrentView(source);
  const applyView = useApplyView();
  const keepTimeRangeId = useGeneratedHtmlId({ prefix: 'digitalExperienceSavedViewKeepTime' });
  const [name, setName] = useState('');
  const [keepTimeRange, setKeepTimeRange] = useState(false);
  const [confirming, setConfirming] = useState<{ id: string; change: Confirmation }>();
  const [requestError, setRequestError] = useState<string>();
  const [isBusy, setIsBusy] = useState(false);

  /** Runs a change, showing why it failed, e.g. that the name is taken; whether it worked. */
  const run = async (change: () => Promise<unknown>): Promise<boolean> => {
    setIsBusy(true);
    setRequestError(undefined);
    try {
      await change();
      return true;
    } catch (changeError) {
      setRequestError(
        changeError instanceof Error ? httpErrorMessage(changeError) : String(changeError)
      );
      return false;
    } finally {
      setIsBusy(false);
    }
  };

  const saveNew = async () => {
    const isSaved = await run(() =>
      create({ name: name.trim(), ...state, ...(keepTimeRange ? timeRange : {}) })
    );
    if (isSaved) {
      setName('');
    }
  };

  const saveAgain = async (view: SavedView) => {
    await run(() =>
      update(view.id, {
        name: view.name,
        description: view.description,
        ...state,
        // A view that kept a time range keeps the current one.
        ...(view.rangeFrom ? timeRange : {}),
      })
    );
    setConfirming(undefined);
  };

  const deleteView = async (view: SavedView) => {
    await run(() => remove(view.id));
    setConfirming(undefined);
  };

  return (
    <div css={css({ inlineSize: 360 })} data-test-subj="digitalExperienceSavedViewsPanel">
      <EuiPopoverTitle paddingSize="s">
        <EuiText size="s">
          <strong>{TITLE}</strong>
        </EuiText>
        <EuiText size="xs" color="subdued">
          {SUBTITLES[scope]}
        </EuiText>
      </EuiPopoverTitle>
      <div css={css({ maxBlockSize: 240, overflowY: 'auto', padding: euiTheme.size.s })}>
        {isLoading && views.length === 0 && <EuiLoadingSpinner size="m" />}
        {error && (
          <EuiText size="s" color="danger" data-test-subj="digitalExperienceSavedViewsLoadError">
            {LOAD_ERROR}
          </EuiText>
        )}
        {!isLoading && !error && views.length === 0 && (
          <EuiText size="s" color="subdued" data-test-subj="digitalExperienceSavedViewsEmpty">
            {EMPTY}
          </EuiText>
        )}
        {views.map((view) => (
          <EuiFlexGroup
            key={view.id}
            gutterSize="xs"
            alignItems="center"
            responsive={false}
            css={css({ minBlockSize: euiTheme.size.xl })}
          >
            <EuiFlexItem grow css={css({ minInlineSize: 0 })}>
              <EuiLink
                color="text"
                title={view.description}
                onClick={() => {
                  const applyError = applyView(view);
                  if (applyError) {
                    setRequestError(applyError);
                    return;
                  }
                  onApplied();
                }}
                data-test-subj={`digitalExperienceSavedViewApply-${view.name}`}
                {...getEbtProps({
                  action: DIGITAL_EXPERIENCE_EBT_ACTIONS.APPLY_VIEW,
                  element: APPLICATION_OVERVIEW_EBT_ELEMENTS.SAVED_VIEWS,
                })}
              >
                <span className="eui-textTruncate">{view.name}</span>
              </EuiLink>
            </EuiFlexItem>
            {view.rangeFrom && (
              <EuiFlexItem grow={false}>
                <EuiIcon
                  type="clock"
                  size="s"
                  color="subdued"
                  title={KEEPS_TIME_RANGE_TITLE}
                  aria-label={KEEPS_TIME_RANGE_TITLE}
                />
              </EuiFlexItem>
            )}
            {canSave && confirming?.id !== view.id && (
              <>
                <EuiFlexItem grow={false}>
                  <EuiToolTip content={updateLabel(view.name)} disableScreenReaderOutput>
                    <EuiButtonIcon
                      iconType="save"
                      size="xs"
                      aria-label={updateLabel(view.name)}
                      isDisabled={isBusy}
                      onClick={() => setConfirming({ id: view.id, change: 'update' })}
                      data-test-subj={`digitalExperienceSavedViewUpdate-${view.name}`}
                      {...getEbtProps({
                        action: DIGITAL_EXPERIENCE_EBT_ACTIONS.SAVE_VIEW,
                        element: APPLICATION_OVERVIEW_EBT_ELEMENTS.SAVED_VIEW_UPDATE,
                      })}
                    />
                  </EuiToolTip>
                </EuiFlexItem>
                <EuiFlexItem grow={false}>
                  <EuiToolTip content={deleteLabel(view.name)} disableScreenReaderOutput>
                    <EuiButtonIcon
                      iconType="trash"
                      color="danger"
                      size="xs"
                      aria-label={deleteLabel(view.name)}
                      isDisabled={isBusy}
                      onClick={() => setConfirming({ id: view.id, change: 'delete' })}
                      data-test-subj={`digitalExperienceSavedViewDelete-${view.name}`}
                      {...getEbtProps({
                        action: DIGITAL_EXPERIENCE_EBT_ACTIONS.DELETE_VIEW,
                        element: APPLICATION_OVERVIEW_EBT_ELEMENTS.SAVED_VIEW_DELETE,
                      })}
                    />
                  </EuiToolTip>
                </EuiFlexItem>
              </>
            )}
            {canSave && confirming?.id === view.id && (
              <>
                <EuiFlexItem grow={false}>
                  <EuiButtonEmpty
                    size="xs"
                    color={CONFIRMATIONS[confirming.change].color}
                    isDisabled={isBusy}
                    onClick={() =>
                      confirming.change === 'update' ? saveAgain(view) : deleteView(view)
                    }
                    data-test-subj={`${CONFIRMATIONS[confirming.change].testSubj}-${view.name}`}
                    {...getEbtProps({
                      action: CONFIRMATIONS[confirming.change].action,
                      element: CONFIRMATIONS[confirming.change].element,
                    })}
                  >
                    {CONFIRMATIONS[confirming.change].label}
                  </EuiButtonEmpty>
                </EuiFlexItem>
                <EuiFlexItem grow={false}>
                  <EuiButtonEmpty
                    data-test-subj="digitalExperienceSavedViewsPanelCancelButton"
                    size="xs"
                    onClick={() => setConfirming(undefined)}
                    {...getEbtProps({
                      action: CONFIRMATIONS[confirming.change].cancelAction,
                      element: CONFIRMATIONS[confirming.change].cancelElement,
                    })}
                  >
                    {CANCEL}
                  </EuiButtonEmpty>
                </EuiFlexItem>
              </>
            )}
          </EuiFlexGroup>
        ))}
      </div>
      {canSave && (
        <EuiPopoverFooter paddingSize="s">
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (name.trim() !== '' && !isBusy) {
                saveNew();
              }
            }}
          >
            <EuiFieldText
              compressed
              fullWidth
              maxLength={SAVED_VIEW_NAME_MAX_LENGTH}
              placeholder={NAME_PLACEHOLDER}
              aria-label={NAME_PLACEHOLDER}
              value={name}
              onChange={(event) => setName(event.target.value)}
              data-test-subj="digitalExperienceSavedViewName"
            />
            <EuiSpacer size="xs" />
            <EuiCheckbox
              id={keepTimeRangeId}
              label={KEEP_TIME_RANGE}
              checked={keepTimeRange}
              onChange={(event) => setKeepTimeRange(event.target.checked)}
              data-test-subj="digitalExperienceSavedViewKeepTime"
            />
            <EuiSpacer size="s" />
            <EuiButton
              size="s"
              fill
              type="submit"
              isLoading={isBusy}
              isDisabled={name.trim() === '' || isBusy}
              data-test-subj="digitalExperienceSavedViewSave"
              {...getEbtProps({
                action: DIGITAL_EXPERIENCE_EBT_ACTIONS.SAVE_VIEW,
                element: APPLICATION_OVERVIEW_EBT_ELEMENTS.SAVED_VIEWS,
              })}
            >
              {SAVE}
            </EuiButton>
          </form>
        </EuiPopoverFooter>
      )}
      {requestError && (
        <div css={css({ padding: euiTheme.size.s })}>
          <EuiFormErrorText role="alert" data-test-subj="digitalExperienceSavedViewError">
            {requestError}
          </EuiFormErrorText>
        </div>
      )}
    </div>
  );
}

/** Fetch the space's views only when the popover opens. */
export function SavedViewsMenu({ sessions, tab }: SavedViewsMenuProps) {
  const [isOpen, setIsOpen] = useState(false);
  const scope = sessions ? 'sessions' : (tab ?? 'overview');

  return (
    <EuiPopover
      aria-label={TITLE}
      isOpen={isOpen}
      closePopover={() => setIsOpen(false)}
      panelPaddingSize="none"
      button={
        <EuiFilterButton
          // Like the saved views of Infrastructure.
          iconType="save"
          isSelected={isOpen}
          onClick={() => setIsOpen((open) => !open)}
          data-test-subj={BUTTON_TEST_SUBJECTS[scope]}
          {...getEbtProps({
            action: DIGITAL_EXPERIENCE_EBT_ACTIONS.OPEN_VIEWS,
            element: APPLICATION_OVERVIEW_EBT_ELEMENTS.SAVED_VIEWS,
          })}
        >
          {LABEL}
        </EuiFilterButton>
      }
    >
      {isOpen && (
        <SavedViewsPanel
          source={sessions ?? tab}
          scope={scope}
          onApplied={() => setIsOpen(false)}
        />
      )}
    </EuiPopover>
  );
}
