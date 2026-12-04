/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useCallback } from 'react';

import { EuiLink } from '@elastic/eui';
import type { DiscoverSessionApiData } from '@kbn/as-code-discover-schema';
import { ImportJsonFlyoutContent } from '@kbn/as-code-import-flyout-component';
import { i18n } from '@kbn/i18n';

import {
  DISCOVER_SESSION_API_BASE_PATH,
  DISCOVER_SESSION_API_VERSION,
  DISCOVER_SESSION_INTERNAL_API_BASE_PATH,
  DISCOVER_SESSION_INTERNAL_API_VERSION,
} from '../../../../../../common/constants';
import type {
  DiscoverSessionApiResponse,
  DiscoverSessionSanitizeResponse,
} from '../../../../../../server';
import { useDiscoverServices } from '../../../../../hooks/use_discover_services';

interface ImportDiscoverSessionJsonFlyoutContentProps {
  closeFlyout: () => void;
  onImportSuccess: (id: string, title: string) => void;
  titleId: string;
}

export const ImportDiscoverSessionJsonFlyoutContent = ({
  closeFlyout,
  onImportSuccess,
  titleId,
}: ImportDiscoverSessionJsonFlyoutContentProps) => {
  const { application, http, notifications } = useDiscoverServices();

  const sanitizeImportJson = useCallback(
    async (raw: unknown, signal?: AbortSignal) => {
      const {
        data,
        warnings = [],
        related_items: relatedItems = [],
        related_items_count: relatedItemsCount = relatedItems.length,
      } = await http.post<DiscoverSessionSanitizeResponse>(
        `${DISCOVER_SESSION_INTERNAL_API_BASE_PATH}/_sanitize_import`,
        {
          version: DISCOVER_SESSION_INTERNAL_API_VERSION,
          body: JSON.stringify(raw),
          signal,
        }
      );

      return {
        data,
        warnings: warnings.map(({ message }) => message),
        relatedItems,
        relatedItemsCount,
      };
    },
    [http]
  );

  const createFromJson = useCallback(
    async (data: DiscoverSessionApiData) => {
      const result = await http.post<DiscoverSessionApiResponse>(DISCOVER_SESSION_API_BASE_PATH, {
        version: DISCOVER_SESSION_API_VERSION,
        body: JSON.stringify(data),
      });

      return { id: result.id, title: result.data.title };
    },
    [http]
  );

  return (
    <ImportJsonFlyoutContent<DiscoverSessionApiData>
      title={i18n.translate('discover.importJson.flyoutTitle', {
        defaultMessage: 'Import Discover session',
      })}
      titleId={titleId}
      closeFlyout={closeFlyout}
      dataTestSubjPrefix="importDiscoverSessionJson"
      services={{ application, notifications }}
      description={
        <p>
          {i18n.translate('discover.importJson.exportSourceNote', {
            defaultMessage:
              'Use a JSON file obtained from the "Export JSON" option available in any Discover session.',
          })}{' '}
          <EuiLink
            href="https://www.elastic.co/docs/explore-analyze/discover/export-discover-session"
            target="_blank"
          >
            {i18n.translate('discover.importJson.learnMoreLabel', {
              defaultMessage: 'Learn more',
            })}
          </EuiLink>
        </p>
      }
      serverValidationErrorTitle={i18n.translate('discover.importJson.serverValidationErrorTitle', {
        defaultMessage: 'The file could not be imported.',
      })}
      serverValidationErrorText={i18n.translate('discover.importJson.serverValidationErrorText', {
        defaultMessage:
          'Make sure it contains the full Discover session definition and was exported from the "Export JSON" option in Discover.',
      })}
      sanitizeImportJson={sanitizeImportJson}
      createFromJson={createFromJson}
      onImportSuccess={onImportSuccess}
    />
  );
};
