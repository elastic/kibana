/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useState } from 'react';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import { hasActiveModifierKey } from '@kbn/shared-ux-utility';
import {
  EuiButton,
  EuiButtonEmpty,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFlyout,
  EuiFlyoutHeader,
  EuiFlyoutFooter,
  EuiFlyoutBody,
  EuiTitle,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { PAGINATION_DEFAULT_PER_PAGE, PAGINATION_MAX_SIZE } from '@kbn/as-code-shared-schemas';
import { toStoredTags } from '@kbn/as-code-shared-transforms';
import { SavedSearchType, SavedSearchTypeDisplayName } from '@kbn/saved-search-plugin/common';
import {
  SavedObjectFinder,
  type SavedObjectFinderFindItems,
} from '@kbn/saved-objects-finder-plugin/public';
import { useDiscoverServices } from '../../../../hooks/use_discover_services';
import type { DiscoverSessionClient } from '../../../../session/api_client';
import { ImportDiscoverSessionJsonFlyoutContent } from './import_discover_session/json_flyout_content';

interface OpenSearchPanelProps {
  onClose: () => void;
  onOpenSavedSearch: (id: string) => void;
}

export function OpenSearchPanel({ onClose, onOpenSavedSearch }: OpenSearchPanelProps) {
  const modalTitleId = useGeneratedHtmlId();
  const {
    addBasePath,
    capabilities,
    savedObjectsTagging,
    discoverSessionClient,
    notifications,
    uiSettings,
  } = useDiscoverServices();
  const [isImportView, setIsImportView] = useState(false);
  const hasSavedObjectPermission =
    capabilities.savedObjectsManagement?.edit || capabilities.savedObjectsManagement?.delete;
  const canImport = Boolean(capabilities.discover_v2.save);

  const onImportSuccess = (id: string, title: string) => {
    notifications.toasts.addSuccess(
      i18n.translate('discover.topNav.openSearchPanel.importSuccessToast', {
        defaultMessage: 'Discover session "{title}" imported successfully.',
        values: { title },
      })
    );
    onOpenSavedSearch(id);
  };

  return (
    <EuiFlyout
      aria-labelledby={modalTitleId}
      ownFocus
      onClose={onClose}
      data-test-subj="loadSearchForm"
    >
      {isImportView ? (
        <ImportDiscoverSessionJsonFlyoutContent
          closeFlyout={onClose}
          onImportSuccess={onImportSuccess}
          titleId={modalTitleId}
        />
      ) : (
        <>
          <EuiFlyoutHeader hasBorder>
            <EuiTitle size="m">
              <h2 id={modalTitleId}>
                <FormattedMessage
                  id="discover.topNav.openSearchPanel.openSearchTitle"
                  defaultMessage="Open Discover session"
                />
              </h2>
            </EuiTitle>
          </EuiFlyoutHeader>
          <EuiFlyoutBody>
            <SavedObjectFinder
              id="discoverOpenSearch"
              findItems={toFinderSavedObject(discoverSessionClient)}
              services={{ savedObjectsTagging, uiSettings }}
              noItemsMessage={
                <FormattedMessage
                  id="discover.topNav.openSearchPanel.noSearchesFoundDescription"
                  defaultMessage="No matching Discover sessions found."
                />
              }
              savedObjectMetaData={[
                {
                  type: SavedSearchType,
                  getIconForSavedObject: () => 'discoverApp',
                  name: i18n.translate('discover.savedSearch.savedObjectName', {
                    defaultMessage: 'Discover session',
                  }),
                },
              ]}
              onChoose={(id) => {
                onOpenSavedSearch(id);
                onClose();
              }}
              showFilter={true}
            />
          </EuiFlyoutBody>
          {(canImport || hasSavedObjectPermission) && (
            <EuiFlyoutFooter>
              <EuiFlexGroup justifyContent="spaceBetween">
                <EuiFlexItem grow={false}>
                  {canImport && (
                    <EuiButtonEmpty
                      iconType="upload"
                      onClick={() => setIsImportView(true)}
                      data-test-subj="importDiscoverSessionBtn"
                    >
                      <FormattedMessage
                        id="discover.topNav.openSearchPanel.importSessionButtonLabel"
                        defaultMessage="Import session"
                      />
                    </EuiButtonEmpty>
                  )}
                </EuiFlexItem>
                {hasSavedObjectPermission && (
                  <EuiFlexItem grow={false}>
                    {/* eslint-disable-next-line @elastic/eui/href-or-on-click */}
                    <EuiButton
                      fill
                      onClick={(e: React.MouseEvent) => {
                        if (hasActiveModifierKey(e)) return;
                        onClose();
                      }}
                      data-test-subj="manageSearchesBtn"
                      href={addBasePath(
                        `/app/management/kibana/objects?initialQuery=type:("${SavedSearchTypeDisplayName}")`
                      )}
                    >
                      <FormattedMessage
                        id="discover.topNav.openSearchPanel.manageSearchesButtonLabel"
                        defaultMessage="Manage Discover sessions"
                      />
                    </EuiButton>
                  </EuiFlexItem>
                )}
              </EuiFlexGroup>
            </EuiFlyoutFooter>
          )}
        </>
      )}
    </EuiFlyout>
  );
}

const toFinderSavedObject =
  (client: Pick<DiscoverSessionClient, 'search'>): SavedObjectFinderFindItems =>
  async ({ search, tags, limit = PAGINATION_DEFAULT_PER_PAGE }) => {
    const { data } = await client.search({
      query: search,
      tags: tags?.included,
      perPage: Math.min(limit, PAGINATION_MAX_SIZE),
    });
    return {
      hits: data.map(
        ({
          id,
          data: { title, description, tags: sessionTags },
          meta: { created_at: createdAt, updated_at: updatedAt, managed, version },
        }) => ({
          id,
          type: SavedSearchType,
          attributes: { title, description },
          references: toStoredTags({ tags: sessionTags }).references,
          createdAt,
          updatedAt,
          managed,
          version,
        })
      ),
    };
  };
