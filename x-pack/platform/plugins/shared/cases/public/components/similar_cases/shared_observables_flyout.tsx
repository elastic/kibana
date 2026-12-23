/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useMemo, useState } from 'react';
import useDebounce from 'react-use/lib/useDebounce';
import { css } from '@emotion/react';
import type { EuiBasicTableColumn } from '@elastic/eui';
import {
  EuiBasicTable,
  EuiButtonIcon,
  EuiCopy,
  EuiFieldSearch,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFlyout,
  EuiFlyoutBody,
  EuiFlyoutHeader,
  EuiScreenReaderLive,
  EuiScreenReaderOnly,
  EuiSkeletonText,
  EuiSpacer,
  EuiText,
  EuiTitle,
  useEuiTheme,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { FormattedMessage } from '@kbn/i18n-react';
import { KbnInfoCallout } from '@kbn/ui-callout';

import type { SimilarCaseUI } from '../../../common/ui/types';
import { useGetCaseConfiguration } from '../../containers/configure/use_get_case_configuration';
import { CaseDetailsLink } from '../links';
import { ObservableTypeFilter } from '../observables/observable_type_filter';
import { ObservablesPagination } from '../observables/observables_pagination';
import * as observablesI18n from '../observables/translations';
import type { SharedObservable } from './use_shared_observables_list';
import { useSharedObservablesList } from './use_shared_observables_list';
import * as i18n from './translations';

const TEST_SUBJ = 'similar-cases-shared-observables-flyout';

/** Waits for typing to pause, so a search that later runs on the server sends one request. */
const SEARCH_DEBOUNCE_MS = 300;

const getRowTestSubj = ({ typeLabel, value }: SharedObservable) => `${typeLabel}:${value}`;

const CopyValueButton: React.FC<{ observable: SharedObservable }> = ({ observable }) => (
  <EuiCopy
    textToCopy={observable.value}
    beforeMessage={i18n.COPY_VALUE}
    afterMessage={i18n.COPIED}
    // The button's own label already says what the tooltip says.
    tooltipProps={{ disableScreenReaderOutput: true }}
  >
    {(copy) => (
      <EuiButtonIcon
        iconType="copy"
        color="text"
        onClick={copy}
        aria-label={i18n.COPY_VALUE}
        data-test-subj={`${TEST_SUBJ}-copy-${getRowTestSubj(observable)}`}
      />
    )}
  </EuiCopy>
);

CopyValueButton.displayName = 'CopyValueButton';

export interface SharedObservablesFlyoutProps {
  sourceCaseId: string;
  similarCase: SimilarCaseUI;
  onClose: () => void;
}

/**
 * The observables a similar case shares with the source case, in a flyout: searchable, filterable
 * by type and paged the way the case view's observables tab is.
 */
export const SharedObservablesFlyout = ({
  sourceCaseId,
  similarCase,
  onClose,
}: SharedObservablesFlyoutProps) => {
  const { euiTheme } = useEuiTheme();
  const titleId = useGeneratedHtmlId({ prefix: 'sharedObservablesFlyoutTitle' });
  const [searchInput, setSearchInput] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  useDebounce(() => setSearchTerm(searchInput.trim()), SEARCH_DEBOUNCE_MS, [searchInput]);

  const list = useSharedObservablesList({ sourceCaseId, similarCase, searchTerm });
  const { data: configuration } = useGetCaseConfiguration();

  const onSearchChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => setSearchInput(event.target.value),
    []
  );

  // Only the listed observables are searched while the list is partial, so say so.
  const noMatchesMessage = list.isPartial
    ? i18n.NO_MATCHING_LISTED_SHARED_OBSERVABLES(list.reachable)
    : i18n.NO_MATCHING_SHARED_OBSERVABLES;
  const showsNoMatches = !list.isLoading && !list.isError && list.total === 0;

  const columns = useMemo<Array<EuiBasicTableColumn<SharedObservable>>>(
    () => [
      {
        field: 'typeLabel',
        name: observablesI18n.OBSERVABLE_TYPE,
      },
      {
        field: 'value',
        name: observablesI18n.FIELD_LABEL_VALUE,
        render: (value: SharedObservable['value']) => (
          <span
            css={css`
              font-family: ${euiTheme.font.familyCode};
              overflow-wrap: anywhere;
            `}
          >
            {value}
          </span>
        ),
      },
      {
        name: (
          <EuiScreenReaderOnly>
            <span>{i18n.ACTIONS}</span>
          </EuiScreenReaderOnly>
        ),
        width: '48px',
        align: 'right',
        render: (observable: SharedObservable) => <CopyValueButton observable={observable} />,
      },
    ],
    [euiTheme.font.familyCode]
  );

  const rowProps = useCallback(
    (observable: SharedObservable) => ({
      'data-test-subj': `${TEST_SUBJ}-row-${getRowTestSubj(observable)}`,
    }),
    []
  );

  return (
    <EuiFlyout
      onClose={onClose}
      aria-labelledby={titleId}
      size="m"
      ownFocus
      data-test-subj={TEST_SUBJ}
    >
      <EuiFlyoutHeader hasBorder>
        <EuiTitle size="m">
          <h2 id={titleId}>{i18n.SHARED_OBSERVABLES_FLYOUT_TITLE}</h2>
        </EuiTitle>
        <EuiSpacer size="s" />
        <EuiText size="s" data-test-subj={`${TEST_SUBJ}-subtitle`}>
          <p>
            <FormattedMessage
              id="xpack.cases.similarCaseTable.sharedObservablesFlyout.subtitle"
              defaultMessage="{count, plural, one {# observable} other {# observables}} shared with {caseLink}"
              values={{
                count: list.totalShared,
                caseLink: (
                  <CaseDetailsLink
                    detailName={similarCase.id}
                    title={similarCase.title}
                    // Keeps the flyout and the source case open while the similar case is viewed.
                    target="_blank"
                  >
                    {similarCase.title}
                  </CaseDetailsLink>
                ),
              }}
            />
          </p>
        </EuiText>
      </EuiFlyoutHeader>
      <EuiFlyoutBody>
        {list.isPartial && (
          <>
            <KbnInfoCallout
              size="s"
              title={i18n.ONLY_FIRST_SHARED_LISTED(list.reachable)}
              // Part of what the flyout shows when it opens, not the result of an action.
              announceOnMount={false}
              data-test-subj={`${TEST_SUBJ}-partial`}
            />
            <EuiSpacer size="m" />
          </>
        )}
        <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
          <EuiFlexItem>
            <EuiFieldSearch
              fullWidth
              compressed
              isClearable
              value={searchInput}
              onChange={onSearchChange}
              placeholder={i18n.SEARCH_SHARED_VALUES}
              aria-label={i18n.SEARCH_SHARED_VALUES}
              data-test-subj={`${TEST_SUBJ}-search`}
            />
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <ObservableTypeFilter
              customTypes={configuration.observableTypes}
              selectedTypeKeys={list.selectedTypeKeys}
              onChange={list.setSelectedTypeKeys}
            />
          </EuiFlexItem>
        </EuiFlexGroup>
        <EuiSpacer size="s" />
        {/* Without the empty message: a table with no rows yet would show it while loading. */}
        {list.isLoading ? (
          <EuiSkeletonText lines={10} data-test-subj={`${TEST_SUBJ}-loading`} />
        ) : (
          <EuiBasicTable
            tableCaption={i18n.SHARED_OBSERVABLES_FLYOUT_TITLE}
            // Sizes the columns by their content, as the observables tab does: long values get the room.
            tableLayout="auto"
            items={list.observables}
            columns={columns}
            // Screen readers announce the value with each cell of its row, the copy button included.
            rowHeader="value"
            rowProps={rowProps}
            loading={list.isFetching}
            error={list.isError ? i18n.SHARED_OBSERVABLES_LOAD_ERROR : undefined}
            noItemsMessage={noMatchesMessage}
            data-test-subj={`${TEST_SUBJ}-table`}
          />
        )}
        {/* The page range announces results; with none, it is gone, so announce that instead. */}
        <EuiScreenReaderLive>{showsNoMatches ? noMatchesMessage : ''}</EuiScreenReaderLive>
        {(list.total > 0 || list.hasPreviousPage) && (
          <>
            <EuiSpacer size="s" />
            <ObservablesPagination
              pageIndex={list.pageIndex}
              pageSize={list.pageSize}
              total={list.total}
              pageItemCount={list.observables.length}
              hasPreviousPage={list.hasPreviousPage}
              hasNextPage={list.hasNextPage}
              isPreviousData={list.isPreviousData}
              goToPreviousPage={list.goToPreviousPage}
              goToNextPage={list.goToNextPage}
              setPageSize={list.setPageSize}
            />
          </>
        )}
      </EuiFlyoutBody>
    </EuiFlyout>
  );
};

SharedObservablesFlyout.displayName = 'SharedObservablesFlyout';
