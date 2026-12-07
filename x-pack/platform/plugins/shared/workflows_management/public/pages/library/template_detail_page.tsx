/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiFlexGroup, EuiFlexItem, useEuiTheme } from '@elastic/eui';
import { css } from '@emotion/react';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type { RouteComponentProps } from 'react-router-dom';
import { Redirect } from 'react-router-dom';
import type { AppHeaderBack } from '@kbn/app-header';
import type { ChromeBreadcrumb } from '@kbn/core/public';
import { kbnFullBodyHeightCss } from '@kbn/css-utils/public/full_body_height_css';
import { i18n } from '@kbn/i18n';
import type { TemplateBody } from '@kbn/workflows-library';
import {
  isTemplateNotFoundError,
  TemplateDetail,
  useLibraryEnabled,
  useTemplate,
  useTemplateLoadFailedTelemetry,
} from '@kbn/workflows-ui';
import { TemplateNotFoundPage } from './template_not_found_page';
import { PLUGIN_ID } from '../../../common';
import { WorkflowsPageName } from '../../deep_links';
import { useKibana } from '../../hooks/use_kibana';
import { useSetWorkflowsBreadcrumbs } from '../../hooks/use_workflow_breadcrumbs/use_workflow_breadcrumbs';

const libraryBreadcrumbLabel = i18n.translate('workflows.libraryTemplatePage.libraryBreadcrumb', {
  defaultMessage: 'Template library',
});

type LibraryTemplateDetailPageProps = RouteComponentProps<{ slug: string }>;

interface TemplateBreadcrumb {
  readonly slug: string;
  readonly name: string;
}

/**
 * Workflow Template library template detail page (`/app/workflows/library/:slug`).
 * Fills the available height like the workflow editor so the read-only preview
 * grows with the viewport. The route is always registered (see `routes.tsx`);
 * this page redirects to the workflows list when the library is disabled.
 */
export const LibraryTemplateDetailPage = React.memo<LibraryTemplateDetailPageProps>(({ match }) => {
  const slug = match.params.slug;
  const { euiTheme } = useEuiTheme();
  const { application } = useKibana().services;
  const setWorkflowsBreadcrumbs = useSetWorkflowsBreadcrumbs();

  const libraryBack = useMemo<AppHeaderBack>(
    () => ({
      label: libraryBreadcrumbLabel,
      href: application.getUrlForApp(PLUGIN_ID, { deepLinkId: WorkflowsPageName.library }),
    }),
    [application]
  );

  const libraryBreadcrumb = useMemo<ChromeBreadcrumb>(
    () => ({ text: libraryBack.label, href: libraryBack.href }),
    [libraryBack]
  );

  const [templateBreadcrumb, setTemplateBreadcrumb] = useState<TemplateBreadcrumb | undefined>();
  const handleTemplateLoaded = useCallback((template: TemplateBody) => {
    setTemplateBreadcrumb({ slug: template.metadata.slug, name: template.metadata.name });
  }, []);

  const breadcrumbs = useMemo<ChromeBreadcrumb[]>(() => {
    if (templateBreadcrumb?.slug === slug) {
      return [libraryBreadcrumb, { text: templateBreadcrumb.name }];
    }
    return [libraryBreadcrumb];
  }, [libraryBreadcrumb, slug, templateBreadcrumb]);

  // Set the workflows breadcrumbs on every change
  useEffect(() => {
    setWorkflowsBreadcrumbs(breadcrumbs);
  }, [setWorkflowsBreadcrumbs, breadcrumbs]);

  const onBackToLibrary = useCallback(() => {
    void application.navigateToUrl(libraryBack.href);
  }, [application, libraryBack.href]);

  // The library is a tech preview gated behind a global uiSetting
  // This will be removed once the library is fully released
  const isLibraryEnabled = useLibraryEnabled();

  // Shares the query (and its cache entry) with `TemplateDetail`; read here so
  // a missing slug replaces the whole page rather than rendering inside it.
  const templateQuery = useTemplate(isLibraryEnabled ? slug : undefined);
  const { error: templateError, isLoadingError } = templateQuery;
  // Reported here, not in `TemplateDetail`: a missing slug renders the not-found page instead.
  useTemplateLoadFailedTelemetry(slug, templateQuery);

  if (!isLibraryEnabled) {
    return <Redirect to="/" />;
  }

  // Only a template that never loaded is missing: when a background refetch gets a 404, the
  // loaded template stays on screen, and the user's install form with it.
  if (isLoadingError && isTemplateNotFoundError(templateError)) {
    return <TemplateNotFoundPage onBackToLibrary={onBackToLibrary} />;
  }

  return (
    <EuiFlexGroup
      direction="column"
      gutterSize="none"
      // Full-height pages (like the workflow editor) don't use EuiPageTemplate
      css={[kbnFullBodyHeightCss(), css({ backgroundColor: euiTheme.colors.backgroundBasePlain })]}
      data-test-subj="workflowLibraryTemplateDetailPage"
    >
      <EuiFlexItem
        css={css({
          minHeight: 0,
          overflow: 'hidden',
          // 8px around the preview panel (top/right/bottom); wider on the left for
          // the metadata column. The panel fills the height and scrolls internally.
          padding: `${euiTheme.size.s} ${euiTheme.size.s} ${euiTheme.size.s} ${euiTheme.size.l}`,
          width: '100%',
        })}
      >
        <TemplateDetail
          slug={slug}
          onLoaded={handleTemplateLoaded}
          showGraphPreview
          back={libraryBack}
        />
      </EuiFlexItem>
    </EuiFlexGroup>
  );
});
LibraryTemplateDetailPage.displayName = 'LibraryTemplateDetailPage';
