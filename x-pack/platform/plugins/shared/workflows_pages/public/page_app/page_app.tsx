/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiButton,
  EuiEmptyPrompt,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiLoadingSpinner,
  EuiPanel,
  EuiSpacer,
  EuiText,
  EuiTitle,
} from '@elastic/eui';
import { css } from '@emotion/react';
import type { UseEuiTheme } from '@elastic/eui';
// The package entry also exports `getTestRegistry`, which imports `@rjsf/validator-ajv8`. Ajv
// compiles schemas with `new Function`, so the page imports the form component alone.
import Form from '@rjsf/core/lib/components/Form.js';
import type { IChangeEvent } from '@rjsf/core';
import type { ErrorSchema } from '@rjsf/utils';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import ReactDOM from 'react-dom';
import type { CoreStart, HttpSetup, IHttpFetchError } from '@kbn/core/public';
import { useMemoCss } from '@kbn/css-utils/public/use_memo_css';
import { i18n } from '@kbn/i18n';
import { KbnDangerCallout } from '@kbn/ui-callout';
import type {
  WorkflowPageDefinition,
  WorkflowPageFileUploadResponse,
  WorkflowPageSubmitErrorAttributes,
} from '../../common';
import {
  getWorkflowPageFilesApiPath,
  WORKFLOW_PAGE_FILE_NAME_HEADER,
  WORKFLOW_PAGE_FILE_TYPE_HEADER,
} from '../../common';
import { getWorkflowPageApiPath, parseWorkflowPagePath } from '../../common';
import { ElasticWordmark } from './elastic_wordmark';
import { toFormSchema, toFormUiSchema } from './page_form_schema';
import type { PageFormData } from './page_form_validator';
import { PageFormValidator, toErrorSchema } from './page_form_validator';
import type { PageFormContext } from './page_templates';
import { pageTemplates } from './page_templates';
import { pageWidgets } from './page_widgets';

type LoadState =
  | { status: 'loading' }
  | { status: 'not_found' }
  // A limit or a network error: the link can still work.
  | { status: 'failed' }
  | { status: 'ready'; definition: WorkflowPageDefinition };

// Two sentences, so each one starts its own line.
export const PHISHING_NOTICE_AUTHOR = i18n.translate('workflowsPages.phishingNotice.author', {
  defaultMessage: 'A user of this Elastic deployment made this form, not Elastic.',
});

export const PHISHING_NOTICE_WARNING = i18n.translate('workflowsPages.phishingNotice.warning', {
  defaultMessage: 'Do not use it to send passwords or sensitive personal information.',
});

const POWERED_BY = i18n.translate('workflowsPages.poweredBy', {
  defaultMessage: 'Powered by',
});

const SUBMIT_FAILED_MESSAGE = i18n.translate('workflowsPages.submitFailed', {
  defaultMessage: 'The form was not sent. Try again later.',
});

const getSubmitIssues = (
  error: unknown
): WorkflowPageSubmitErrorAttributes['issues'] | undefined => {
  const { body } = error as IHttpFetchError<{ attributes?: WorkflowPageSubmitErrorAttributes }>;
  return body?.attributes?.issues;
};

const isNotFound = (error: unknown): boolean => (error as IHttpFetchError).response?.status === 404;

const ignoreValidationErrors = (): void => {};

const componentStyles = {
  page: ({ euiTheme }: UseEuiTheme) =>
    css({
      display: 'flex',
      flexDirection: 'column',
      boxSizing: 'border-box',
      minHeight: '100vh',
      padding: `${euiTheme.size.xxl} ${euiTheme.size.base}`,
      background: euiTheme.colors.body,
    }),
  column: css({
    width: '100%',
    maxWidth: 640,
    // The free space above and below a short form centers it in the window.
    margin: 'auto',
  }),
  notice: css({
    maxWidth: 440,
    margin: '0 auto',
    textWrap: 'balance',
  }),
};

/** The page heading, form, and the outcome of a submit. */
export const PageApp = ({
  http,
  pageLinkId,
}: {
  http: HttpSetup;
  pageLinkId: string | undefined;
}) => {
  const styles = useMemoCss(componentStyles);
  const [loadState, setLoadState] = useState<LoadState>({ status: 'loading' });
  const [formData, setFormData] = useState<PageFormData>({});
  const [serverErrors, setServerErrors] = useState<ErrorSchema>();
  const [submitError, setSubmitError] = useState<string>();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isSubmitted, setIsSubmitted] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);

  useEffect(() => {
    if (!pageLinkId) {
      setLoadState({ status: 'not_found' });
      return;
    }
    let isMounted = true;
    http
      .get<WorkflowPageDefinition>(getWorkflowPageApiPath(pageLinkId))
      .then((definition) => isMounted && setLoadState({ status: 'ready', definition }))
      .catch(
        (error) => isMounted && setLoadState({ status: isNotFound(error) ? 'not_found' : 'failed' })
      );
    return () => {
      isMounted = false;
    };
  }, [http, pageLinkId, loadAttempt]);

  const definition = loadState.status === 'ready' ? loadState.definition : undefined;
  const inputs = definition?.inputs;
  const schema = useMemo(() => toFormSchema(inputs), [inputs]);
  const validator = useMemo(() => new PageFormValidator(inputs), [inputs]);
  const uiSchema = useMemo(() => toFormUiSchema(inputs, definition?.ui), [inputs, definition?.ui]);

  const uploadFile = useCallback(
    (file: File) => {
      if (!pageLinkId) {
        return Promise.reject(new Error('No page'));
      }
      return http.post<WorkflowPageFileUploadResponse>(getWorkflowPageFilesApiPath(pageLinkId), {
        body: file,
        headers: {
          'Content-Type': 'application/octet-stream',
          [WORKFLOW_PAGE_FILE_NAME_HEADER]: encodeURIComponent(file.name),
          [WORKFLOW_PAGE_FILE_TYPE_HEADER]: file.type || 'application/octet-stream',
        },
      });
    },
    [http, pageLinkId]
  );

  const formContext = useMemo<PageFormContext>(
    () => ({ isSubmitting, uploadFile }),
    [isSubmitting, uploadFile]
  );

  const onSubmit = useCallback(
    async ({ formData: submitted }: IChangeEvent<PageFormData>) => {
      if (!pageLinkId) {
        return;
      }
      setIsSubmitting(true);
      setSubmitError(undefined);
      setServerErrors(undefined);
      try {
        await http.post(getWorkflowPageApiPath(pageLinkId), {
          body: JSON.stringify(submitted ?? {}),
        });
        setIsSubmitted(true);
      } catch (error) {
        const issues = getSubmitIssues(error);
        if (issues) {
          setServerErrors(toErrorSchema(issues));
        } else {
          setSubmitError(SUBMIT_FAILED_MESSAGE);
        }
      } finally {
        setIsSubmitting(false);
      }
    },
    [http, pageLinkId]
  );

  let content: React.ReactNode;
  if (loadState.status === 'loading') {
    content = <EuiLoadingSpinner size="xl" />;
  } else if (loadState.status === 'not_found') {
    content = (
      <EuiEmptyPrompt
        iconType="warning"
        title={
          <h1>
            {i18n.translate('workflowsPages.notFoundTitle', {
              defaultMessage: 'Page not available',
            })}
          </h1>
        }
        body={
          <p>
            {i18n.translate('workflowsPages.notFoundBody', {
              defaultMessage:
                'This page does not exist or is offline. Ask the person who shared the link for a new one.',
            })}
          </p>
        }
      />
    );
  } else if (loadState.status === 'failed') {
    content = (
      <EuiEmptyPrompt
        iconType="warning"
        data-test-subj="workflowPageLoadFailed"
        title={
          <h1>
            {i18n.translate('workflowsPages.loadFailedTitle', {
              defaultMessage: 'The page could not load',
            })}
          </h1>
        }
        body={
          <p>
            {i18n.translate('workflowsPages.loadFailedBody', {
              defaultMessage: 'Wait a moment, then try again.',
            })}
          </p>
        }
        actions={
          <EuiButton
            onClick={() => {
              setLoadState({ status: 'loading' });
              setLoadAttempt((attempt) => attempt + 1);
            }}
          >
            {i18n.translate('workflowsPages.loadFailedRetry', { defaultMessage: 'Try again' })}
          </EuiButton>
        }
      />
    );
  } else if (isSubmitted) {
    content = (
      <EuiEmptyPrompt
        iconType="checkCircleFill"
        iconColor="success"
        data-test-subj="workflowPageSubmitted"
        title={
          <h1>
            {i18n.translate('workflowsPages.submittedTitle', {
              defaultMessage: 'Your submission was received',
            })}
          </h1>
        }
        body={
          <p>
            {i18n.translate('workflowsPages.submittedBody', {
              defaultMessage: 'You can close this window.',
            })}
          </p>
        }
      />
    );
  } else {
    content = (
      <>
        <EuiTitle size="m">
          <h1 data-test-subj="workflowPageTitle">{loadState.definition.title}</h1>
        </EuiTitle>
        {loadState.definition.description && (
          <>
            <EuiSpacer size="s" />
            <EuiText color="subdued" data-test-subj="workflowPageDescription">
              <p>{loadState.definition.description}</p>
            </EuiText>
          </>
        )}
        <EuiSpacer size="l" />
        {submitError && (
          <>
            <KbnDangerCallout announceOnMount size="s" title={submitError} />
            <EuiSpacer size="m" />
          </>
        )}
        <Form
          schema={schema}
          uiSchema={uiSchema}
          formData={formData}
          validator={validator}
          widgets={pageWidgets}
          templates={pageTemplates}
          extraErrors={serverErrors}
          onChange={({ formData: changed }) => setFormData(changed ?? {})}
          onSubmit={onSubmit}
          // The fields show the errors. Without a handler, RJSF logs each failed check.
          onError={ignoreValidationErrors}
          disabled={isSubmitting}
          formContext={formContext}
          showErrorList={false}
          focusOnFirstError
          noHtml5Validate
          // A `const` choice is an option, not a default: start with nothing selected.
          experimental_defaultFormStateBehavior={{ constAsDefaults: 'never' }}
          omitExtraData
          liveOmit
        />
      </>
    );
  }

  return (
    <div css={styles.page}>
      <div css={styles.column}>
        <EuiPanel paddingSize="xl" hasBorder>
          {content}
        </EuiPanel>
        {/* Outside the panel, so no author text or `ui` option can hide, move, or restyle it. */}
        <EuiSpacer size="m" />
        <EuiText
          size="xs"
          color="subdued"
          textAlign="center"
          css={styles.notice}
          data-test-subj="workflowPageNotice"
        >
          <p>
            {PHISHING_NOTICE_AUTHOR}
            <br />
            {PHISHING_NOTICE_WARNING}
          </p>
        </EuiText>
        <EuiSpacer size="m" />
        <EuiFlexGroup
          justifyContent="center"
          alignItems="center"
          gutterSize="s"
          responsive={false}
          data-test-subj="workflowPagePoweredBy"
        >
          <EuiText size="xs" color="subdued">
            <span>{POWERED_BY}</span>
          </EuiText>
          <EuiFlexItem grow={false}>
            <EuiFlexGroup alignItems="center" gutterSize="xs" responsive={false}>
              <EuiIcon type="logoElastic" size="l" aria-hidden={true} />
              <ElasticWordmark />
            </EuiFlexGroup>
          </EuiFlexItem>
        </EuiFlexGroup>
      </div>
    </div>
  );
};

/** Mounts the page app. The server checked the secret in the URL before it served the app. */
export const renderPageApp = (coreStart: CoreStart, element: HTMLElement): (() => void) => {
  const pageLinkId = parseWorkflowPagePath(
    coreStart.http.basePath.remove(window.location.pathname)
  );
  ReactDOM.render(
    coreStart.rendering.addContext(<PageApp http={coreStart.http} pageLinkId={pageLinkId} />),
    element
  );
  return () => ReactDOM.unmountComponentAtNode(element);
};
