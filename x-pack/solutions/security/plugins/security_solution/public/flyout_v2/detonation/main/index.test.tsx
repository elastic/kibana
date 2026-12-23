/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render } from '@testing-library/react';
import { __IntlProvider as IntlProvider } from '@kbn/i18n-react';
import { DetonationReport, DETONATION_LOADING_TEST_ID } from '.';
import { useIsDetonationJobDone } from '../detonation_jobs';
import { REPORT } from '../report_data';

const navigateToApp = jest.fn();

jest.mock('../../../common/lib/kibana', () => ({
  useKibana: () => ({ services: { application: { navigateToApp } } }),
}));
jest.mock('../detonation_jobs', () => ({
  useIsDetonationJobDone: jest.fn(),
}));
jest.mock('./content', () => ({
  Content: ({ noAiSummary }: { noAiSummary: boolean }) => (
    <div data-test-subj="detonationContentMock" data-no-ai-summary={String(noAiSummary)} />
  ),
}));
jest.mock('./tabs/table_tab', () => ({
  TableTab: () => <div data-test-subj="detonationTableTabMock" />,
}));
jest.mock('./tabs/json_tab', () => ({
  JsonTab: () => <div data-test-subj="detonationJsonTabMock" />,
}));
jest.mock('./footer', () => ({
  DETONATION_TAKE_ACTION_TEST_ID: 'detonationReportTakeAction',
  useTakeActionPanels: () => [{ id: 0, items: [{ name: 'Isolate host' }] }],
}));

const onClose = jest.fn();
const onCancel = jest.fn();

const renderReport = (props: Partial<React.ComponentProps<typeof DetonationReport>> = {}) =>
  render(
    <IntlProvider locale="en">
      <DetonationReport onClose={onClose} {...props} />
    </IntlProvider>
  );

describe('<DetonationReport />', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(useIsDetonationJobDone).mockReturnValue(true);
  });

  describe('report', () => {
    it('shows the file name with the verdict, and a Detonation badge under it', () => {
      const { getByTestId, queryByText } = renderReport({ skipDetonation: true });

      expect(getByTestId('detonationReportHeader')).toHaveTextContent(REPORT.fileName);
      expect(getByTestId('detonationVerdictBadge')).toHaveTextContent('Malicious');
      expect(getByTestId('detonationTypeBadge')).toHaveTextContent('Detonation');
      // The "Detonation report" heading above the title is gone.
      expect(queryByText('Detonation Report')).not.toBeInTheDocument();
      expect(queryByText('Detonation report')).not.toBeInTheDocument();
    });

    it('shows the report metadata in info blocks', () => {
      const { getByTestId } = renderReport({ skipDetonation: true });

      const header = getByTestId('detonationReportHeader');
      expect(header).toHaveTextContent('Report ID');
      expect(getByTestId('detonationReportId')).toHaveTextContent(REPORT.reportId);
      expect(header).toHaveTextContent('SHA-256');
      expect(getByTestId('detonationSha256')).toHaveTextContent(REPORT.sha256);
      expect(header).toHaveTextContent('Submitted');
      expect(header).toHaveTextContent('Source');
      expect(header).toHaveTextContent(REPORT.sourceLink);
    });

    it('has an Overview, a Table and a JSON tab, and no Activity tab', () => {
      const { getByTestId, queryByTestId, queryByText } = renderReport({ skipDetonation: true });

      expect(getByTestId('detonationTab-overview')).toHaveTextContent('Overview');
      expect(getByTestId('detonationTab-table')).toHaveTextContent('Table');
      expect(getByTestId('detonationTab-json')).toHaveTextContent('JSON');
      expect(queryByTestId('detonationTab-activity')).not.toBeInTheDocument();
      expect(queryByText('Activity')).not.toBeInTheDocument();
    });

    it('shows the Overview tab first', () => {
      const { getByTestId, queryByTestId } = renderReport({ skipDetonation: true });

      expect(getByTestId('detonationTab-overview')).toHaveAttribute('aria-selected', 'true');
      expect(getByTestId('detonationContentMock')).toBeInTheDocument();
      expect(queryByTestId('detonationTableTabMock')).not.toBeInTheDocument();
      expect(queryByTestId('detonationJsonTabMock')).not.toBeInTheDocument();
    });

    it('shows the Table tab and the JSON tab when they are selected', () => {
      const { getByTestId, queryByTestId } = renderReport({ skipDetonation: true });

      fireEvent.click(getByTestId('detonationTab-table'));
      expect(getByTestId('detonationTableTabMock')).toBeInTheDocument();
      expect(queryByTestId('detonationContentMock')).not.toBeInTheDocument();

      fireEvent.click(getByTestId('detonationTab-json'));
      expect(getByTestId('detonationJsonTabMock')).toBeInTheDocument();
      expect(queryByTestId('detonationTableTabMock')).not.toBeInTheDocument();
    });

    it('renders the report content, passing noAiSummary', () => {
      const { getByTestId } = renderReport({ skipDetonation: true, noAiSummary: true });

      expect(getByTestId('detonationContentMock')).toHaveAttribute('data-no-ai-summary', 'true');
    });

    it('has the Take action menu in the footer and no Copy permalink button', () => {
      const { getByTestId, queryByTestId, queryByText } = renderReport({ skipDetonation: true });

      expect(getByTestId('detonationReportTakeAction')).toHaveTextContent('Take action');
      expect(queryByTestId('detonationReportCopyPermalink')).not.toBeInTheDocument();
      expect(queryByText('Copy permalink')).not.toBeInTheDocument();
    });

    it('shows the report once the detonation job is done', () => {
      jest.mocked(useIsDetonationJobDone).mockReturnValue(false);
      const { queryByTestId, rerender } = renderReport({ jobId: 'job-1' });
      expect(queryByTestId(DETONATION_LOADING_TEST_ID)).toBeInTheDocument();

      // The report is memoized, and in the app the job hook updates its own state, so a changed
      // prop stands in for that update here.
      jest.mocked(useIsDetonationJobDone).mockReturnValue(true);
      rerender(
        <IntlProvider locale="en">
          <DetonationReport onClose={onClose} jobId="job-1" fileName="done.exe" />
        </IntlProvider>
      );

      expect(queryByTestId(DETONATION_LOADING_TEST_ID)).not.toBeInTheDocument();
      expect(queryByTestId('detonationTypeBadge')).toBeInTheDocument();
    });
  });

  describe('progress', () => {
    it('shows the detonating state with the file name, and a way to cancel it', () => {
      jest.mocked(useIsDetonationJobDone).mockReturnValue(false);
      const { getByTestId } = renderReport({ jobId: 'job-1', fileName: 'a.exe', onCancel });

      expect(getByTestId(DETONATION_LOADING_TEST_ID)).toBeInTheDocument();
      expect(getByTestId('detonationLoadingIllustration')).toBeInTheDocument();
      expect(getByTestId('detonationStatusFileName')).toHaveTextContent('a.exe');

      fireEvent.click(getByTestId('detonationCancel'));
      fireEvent.click(getByTestId('confirmModalConfirmButton'));
      expect(onCancel).toHaveBeenCalledTimes(1);
    });

    it('keeps the detonation running when the cancellation is not confirmed', () => {
      const { getByTestId, queryByTestId } = renderReport({ status: 'in_progress', onCancel });

      fireEvent.click(getByTestId('detonationCancel'));
      fireEvent.click(getByTestId('confirmModalCancelButton'));

      expect(onCancel).not.toHaveBeenCalled();
      expect(queryByTestId('detonationCancelConfirmModal')).not.toBeInTheDocument();
    });

    it('shows the queued state', () => {
      const { getByTestId } = renderReport({ status: 'queued' });

      expect(getByTestId('detonationStatusIcon-queued')).toBeInTheDocument();
      expect(getByTestId('detonationCancel')).toBeInTheDocument();
    });

    it('shows the error state without a cancel button', () => {
      const { getByTestId, queryByTestId } = renderReport({ status: 'error' });

      expect(getByTestId('detonationErrorCallout')).toBeInTheDocument();
      expect(queryByTestId('detonationCancel')).not.toBeInTheDocument();
    });

    it('navigates to the Detonate page', () => {
      const { getByTestId } = renderReport({ status: 'queued' });

      fireEvent.click(getByTestId('detonationSeeDetonations'));

      expect(navigateToApp).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ deepLinkId: 'detonate' })
      );
    });
  });
});
