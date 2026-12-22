/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expectIsViewOnly, getPolicySettingsFormTestSubjects, exactMatchText } from '../mocks';
import type { AppContextTestRender } from '../../../../../../common/mock/endpoint';
import { createAppRootMockRenderer } from '../../../../../../common/mock/endpoint';
import { FleetPackagePolicyGenerator } from '../../../../../../../common/endpoint/data_generators/fleet_package_policy_generator';
import React, { useState } from 'react';
import { EuiFieldText } from '@elastic/eui';
import { useLicense as _useLicense } from '../../../../../../common/hooks/use_license';
import { createLicenseServiceMock } from '../../../../../../../common/license/mocks';
import { licenseService as licenseServiceMocked } from '../../../../../../common/hooks/__mocks__/use_license';
import type { AdvancedSectionProps } from './advanced_section';
import { AdvancedSection } from './advanced_section';
import userEvent from '@testing-library/user-event';
import { cloneDeep } from 'lodash';
import { AdvancedPolicySchema } from '../../../../../../../common/endpoint/service/policy/advanced_policy_schema';
import { within } from '@testing-library/react';
import { set } from '@kbn/safer-lodash-set';

jest.setTimeout(15_000); // Costly tests, hitting 2 seconds execution time locally
jest.mock('../../../../../../common/hooks/use_license');
jest.mock('@elastic/eui', () => {
  const actual = jest.requireActual('@elastic/eui');
  // Pass-through spy so tests can count how often each setting's input renders
  return { ...actual, EuiFieldText: jest.fn(actual.EuiFieldText) };
});

const useLicenseMock = _useLicense as jest.Mock;

const CUSTOM_YARA_RESCAN_INTERVAL_KEYS = [
  'windows.advanced.memory_protection.user_yara_rescan_interval_seconds',
  'mac.advanced.memory_protection.user_yara_rescan_interval_seconds',
  'linux.advanced.memory_protection.user_yara_rescan_interval_seconds',
] as const;

const REGISTRY_CREDENTIAL_HARDENING_KEY =
  'windows.advanced.kernel.registry_credential_hardening.descendants';

describe('Policy Advanced Settings section', () => {
  const testSubj = getPolicySettingsFormTestSubjects('test').advancedSection;

  let formProps: AdvancedSectionProps;
  let mockedContext: AppContextTestRender;
  let render: (expanded?: boolean) => Promise<ReturnType<AppContextTestRender['render']>>;
  let renderResult: ReturnType<AppContextTestRender['render']>;

  const clickShowHideButton = async () => {
    await userEvent.click(renderResult.getByTestId(testSubj.showHideButton));
  };

  const getCysRowContainer = (key: (typeof CUSTOM_YARA_RESCAN_INTERVAL_KEYS)[number]) =>
    testSubj.settingRowTestSubjects(key).container;

  beforeEach(() => {
    mockedContext = createAppRootMockRenderer();

    formProps = {
      policy: new FleetPackagePolicyGenerator('seed').generateEndpointPackagePolicy().inputs[0]
        .config.policy.value,
      onChange: jest.fn(),
      mode: 'edit',
      'data-test-subj': testSubj.container,
    };

    render = async (expanded = true) => {
      renderResult = mockedContext.render(<AdvancedSection {...formProps} />);

      if (expanded) {
        await clickShowHideButton();
        expect(renderResult.getByTestId(testSubj.settingsContainer));
      }

      return renderResult;
    };
  });

  it('should render initially collapsed', async () => {
    await render(false);

    expect(renderResult.queryByTestId(testSubj.settingsContainer)).toBeNull();
  });

  it('should expand and collapse section when button is clicked', async () => {
    await render(false);

    expect(renderResult.queryByTestId(testSubj.settingsContainer)).toBeNull();

    await clickShowHideButton();

    expect(renderResult.getByTestId(testSubj.settingsContainer));
  });

  it('should show warning callout', async () => {
    const { getByTestId } = await render(true);

    expect(getByTestId(testSubj.warningCallout));
  });

  it('should render all advanced options', async () => {
    const fieldsWithDefaultValues = [
      'mac.advanced.capture_env_vars',
      'linux.advanced.capture_env_vars',
      'mac.ransomware.mode',
    ];

    await render(true);

    const expectedRenderedOptions = AdvancedPolicySchema.filter(
      (advancedOption) =>
        !(CUSTOM_YARA_RESCAN_INTERVAL_KEYS as readonly string[]).includes(advancedOption.key)
    );

    expectedRenderedOptions.forEach((advancedOption) => {
      const optionTestSubj = testSubj.settingRowTestSubjects(advancedOption.key);
      const renderedRow = within(renderResult.getByTestId(optionTestSubj.container));

      expect(renderedRow.getByTestId(optionTestSubj.textField));
      expect(renderedRow.getByTestId(optionTestSubj.label)).toHaveTextContent(
        exactMatchText(advancedOption.key)
      );
      expect(renderedRow.getByTestId(optionTestSubj.versionInfo)).toHaveTextContent(
        advancedOption.first_supported_version
      );

      if (advancedOption.last_supported_version) {
        expect(renderedRow.getByTestId(optionTestSubj.versionInfo)).toHaveTextContent(
          advancedOption.last_supported_version
        );
      }

      if (fieldsWithDefaultValues.includes(advancedOption.key)) {
        expect(renderedRow.getByTestId<HTMLInputElement>(optionTestSubj.textField).value).not.toBe(
          ''
        );
      } else {
        expect(renderedRow.getByTestId<HTMLInputElement>(optionTestSubj.textField).value).toBe('');
      }
    });
  });

  describe('and when license is lower than Platinum', () => {
    beforeEach(() => {
      const licenseServiceMock = createLicenseServiceMock();
      licenseServiceMock.isPlatinumPlus.mockReturnValue(false);

      useLicenseMock.mockReturnValue(licenseServiceMock);
    });

    afterEach(() => {
      useLicenseMock.mockReturnValue(licenseServiceMocked);
    });

    it('should not render options that require platinum license', async () => {
      await render(true);

      AdvancedPolicySchema.forEach((advancedOption) => {
        if (advancedOption.license === 'platinum') {
          expect(
            renderResult.queryByTestId(
              testSubj.settingRowTestSubjects(advancedOption.key).container
            )
          ).toBeNull();
        } else if (advancedOption.license && advancedOption.license !== 'enterprise') {
          throw new Error(
            `${advancedOption.key}: Unknown license value: ${advancedOption.license}`
          );
        }
      });
    });
  });

  describe('and when rendered in View mode', () => {
    beforeEach(() => {
      formProps.mode = 'view';
    });

    it('should render with no form fields', async () => {
      await render();

      expectIsViewOnly(renderResult.getByTestId(testSubj.settingsContainer));
    });

    it('should render options in expected content', async () => {
      const option1 = AdvancedPolicySchema[0];
      const option2 = AdvancedPolicySchema[4];

      set(formProps.policy, option1.key, 'foo');
      set(formProps.policy, option2.key, ''); // test empty value

      const { getByTestId } = await render();

      expectIsViewOnly(renderResult.getByTestId(testSubj.settingsContainer));
      expect(getByTestId(testSubj.settingRowTestSubjects(option1.key).container)).toHaveTextContent(
        exactMatchText('linux.advanced.agent.connection_delayInfo 7.9+foo')
      );
      expect(getByTestId(testSubj.settingRowTestSubjects(option2.key).container)).toHaveTextContent(
        exactMatchText('linux.advanced.artifacts.global.intervalInfo 7.9+—')
      );
    });
  });

  describe('and when license is lower than Enterprise', () => {
    beforeEach(() => {
      const licenseServiceMock = createLicenseServiceMock();
      licenseServiceMock.isEnterprise.mockReturnValue(false);

      useLicenseMock.mockReturnValue(licenseServiceMock);
      mockedContext.setExperimentalFlag({ customYaraSignaturesEnabled: true });
    });

    afterEach(() => {
      useLicenseMock.mockReturnValue(licenseServiceMocked);
    });

    it('should not render options that require enterprise license', async () => {
      await render(true);

      for (const advancedOption of AdvancedPolicySchema) {
        if (advancedOption.license === 'enterprise') {
          expect(
            renderResult.queryByTestId(
              testSubj.settingRowTestSubjects(advancedOption.key).container
            )
          ).toBeNull();
        }
      }
    });
  });

  describe('agent connection_delay', () => {
    const connectionDelayKeys = [
      'linux.advanced.agent.connection_delay',
      'mac.advanced.agent.connection_delay',
      'windows.advanced.agent.connection_delay',
    ] as const;

    const updatedPolicyFromLastChange = () =>
      (formProps.onChange as jest.Mock).mock.calls.at(-1)[0].updatedPolicy;

    const getInputValue = (key: string) =>
      within(renderResult.container).getByTestId<HTMLInputElement>(key).value;

    const rerenderWithPolicy = (policy: AdvancedSectionProps['policy']) => {
      formProps.policy = policy;
      renderResult.rerender(<AdvancedSection {...formProps} />);
    };

    const setConnectionDelayOnEveryOs = async () => {
      let policy = formProps.policy;
      for (const key of connectionDelayKeys) {
        (formProps.onChange as jest.Mock).mockClear();
        await userEvent.click(renderResult.getByTestId(key));
        await userEvent.paste('66');
        policy = updatedPolicyFromLastChange();
        rerenderWithPolicy(policy);
      }
      return policy;
    };

    it('writes connection_delay for every OS without dropping existing advanced settings', async () => {
      await render(true);

      expect(formProps.policy.linux.advanced).not.toHaveProperty('agent');
      expect(formProps.policy.mac.advanced).not.toHaveProperty('agent');
      expect(formProps.policy.windows.advanced).toBeUndefined();

      const expectedPolicy = cloneDeep(formProps.policy);
      for (const key of connectionDelayKeys) {
        set(expectedPolicy, key, '66');
      }

      expect(await setConnectionDelayOnEveryOs()).toEqual(expectedPolicy);
    });

    it('removes connection_delay when cleared', async () => {
      await render(true);
      const policyBeforeEdit = cloneDeep(formProps.policy);

      await setConnectionDelayOnEveryOs();

      let policy = formProps.policy;
      for (const key of connectionDelayKeys) {
        (formProps.onChange as jest.Mock).mockClear();
        await userEvent.clear(renderResult.getByTestId(key));
        policy = updatedPolicyFromLastChange();
        rerenderWithPolicy(policy);
      }

      expect(policy.linux.advanced).toEqual(policyBeforeEdit.linux.advanced);
      expect(policy.mac.advanced).toEqual(policyBeforeEdit.mac.advanced);
      expect(policy.windows.advanced).toBeUndefined();
    });

    it('keeps the input controlled when a cleared field leaves its parent object in place', async () => {
      const key = 'linux.advanced.agent.connection_delay';
      set(formProps.policy, key, '66');
      // A sibling keeps `linux.advanced.agent` alive once `connection_delay` is deleted
      set(formProps.policy, 'linux.advanced.agent.sibling_key', 'keep');
      const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});

      try {
        await render(true);
        expect(getInputValue(key)).toBe('66');

        await userEvent.clear(renderResult.getByTestId(key));
        const policy = updatedPolicyFromLastChange();
        rerenderWithPolicy(policy);

        expect(policy.linux.advanced.agent).toEqual({ sibling_key: 'keep' });
        expect(getInputValue(key)).toBe('');
        expect(
          consoleErrorSpy.mock.calls.filter(([message]) =>
            String(message).includes('changing a controlled input to be uncontrolled')
          )
        ).toEqual([]);
      } finally {
        consoleErrorSpy.mockRestore();
      }
    });
  });

  describe('custom YARA signatures advanced settings', () => {
    it('should hide custom YARA rescan interval options when the experimental flag is off', async () => {
      mockedContext.setExperimentalFlag({ customYaraSignaturesEnabled: false });
      await render(true);

      for (const key of CUSTOM_YARA_RESCAN_INTERVAL_KEYS) {
        expect(renderResult.queryByTestId(getCysRowContainer(key))).toBeNull();
      }
    });

    describe('and custom YARA signatures experimental flag is enabled', () => {
      beforeEach(() => {
        mockedContext.setExperimentalFlag({ customYaraSignaturesEnabled: true });
      });

      it('should show custom YARA rescan interval options on Enterprise when no PLI upsell is present', async () => {
        await render(true);

        for (const key of CUSTOM_YARA_RESCAN_INTERVAL_KEYS) {
          expect(renderResult.getByTestId(getCysRowContainer(key))).toBeInTheDocument();
        }
      });

      it('should persist an edited custom YARA rescan interval value on the matching policy path', async () => {
        const key = 'windows.advanced.memory_protection.user_yara_rescan_interval_seconds';
        await render(true);

        const input = renderResult.getByTestId(key);
        await userEvent.click(input);
        await userEvent.paste('45');

        const updatedPolicy = (formProps.onChange as jest.Mock).mock.calls.at(-1)[0].updatedPolicy;
        expect(
          updatedPolicy.windows.advanced.memory_protection.user_yara_rescan_interval_seconds
        ).toBe('45');
      });

      describe('and license is lower than Enterprise', () => {
        beforeEach(() => {
          const licenseServiceMock = createLicenseServiceMock();
          licenseServiceMock.isEnterprise.mockReturnValue(false);

          useLicenseMock.mockReturnValue(licenseServiceMock);
        });

        afterEach(() => {
          useLicenseMock.mockReturnValue(licenseServiceMocked);
        });

        it('should hide custom YARA rescan interval options when license is below Enterprise', async () => {
          await render(true);

          for (const key of CUSTOM_YARA_RESCAN_INTERVAL_KEYS) {
            expect(renderResult.queryByTestId(getCysRowContainer(key))).toBeNull();
          }
        });
      });

      it('should hide custom YARA rescan interval options when a CYS PLI upsell message is present', async () => {
        mockedContext.startServices.upselling.setMessages({
          endpoint_custom_yara_signatures:
            'To apply custom YARA signatures, you must add Endpoint Complete to your project.',
        });

        await render(true);

        for (const key of CUSTOM_YARA_RESCAN_INTERVAL_KEYS) {
          expect(renderResult.queryByTestId(getCysRowContainer(key))).toBeNull();
        }
      });
    });
  });

  describe('registry credential hardening advanced setting', () => {
    const getRchRowContainer = () =>
      testSubj.settingRowTestSubjects(REGISTRY_CREDENTIAL_HARDENING_KEY).container;

    it('should hide the registry credential hardening option when the experimental flag is off', async () => {
      mockedContext.setExperimentalFlag({ registryCredentialHardening: false });
      await render(true);

      expect(renderResult.queryByTestId(getRchRowContainer())).toBeNull();
    });

    describe('and the registryCredentialHardening experimental flag is enabled', () => {
      beforeEach(() => {
        mockedContext.setExperimentalFlag({ registryCredentialHardening: true });
      });

      it('should show the registry credential hardening option on Enterprise when no PLI upsell is present', async () => {
        await render(true);

        expect(renderResult.getByTestId(getRchRowContainer())).toBeInTheDocument();
      });

      describe('and license is lower than Enterprise', () => {
        beforeEach(() => {
          const licenseServiceMock = createLicenseServiceMock();
          licenseServiceMock.isEnterprise.mockReturnValue(false);

          useLicenseMock.mockReturnValue(licenseServiceMock);
        });

        afterEach(() => {
          useLicenseMock.mockReturnValue(licenseServiceMocked);
        });

        it('should hide the registry credential hardening option when license is below Enterprise', async () => {
          await render(true);

          expect(renderResult.queryByTestId(getRchRowContainer())).toBeNull();
        });
      });

      it('should hide the registry credential hardening option when a PLI upsell message is present', async () => {
        mockedContext.startServices.upselling.setMessages({
          endpoint_registry_credential_hardening:
            'To apply registry credential hardening, you must add Endpoint Complete to your project.',
        });

        await render(true);

        expect(renderResult.queryByTestId(getRchRowContainer())).toBeNull();
      });
    });
  });

  describe('when the parent passes a new onChange on every edit', () => {
    const key = 'linux.advanced.agent.connection_delay';

    it('calls the latest onChange', async () => {
      await render(true);
      const latestOnChange = jest.fn();
      renderResult.rerender(<AdvancedSection {...formProps} onChange={latestOnChange} />);

      await userEvent.type(renderResult.getByTestId(key), '7');

      expect(formProps.onChange).not.toHaveBeenCalled();
      expect(latestOnChange).toHaveBeenCalledTimes(1);
      expect(
        latestOnChange.mock.calls[0][0].updatedPolicy.linux.advanced.agent.connection_delay
      ).toBe('7');
    });

    let latestPolicy: AdvancedSectionProps['policy'];

    // Mirrors the Fleet integration editor, which recreates its change handler on every edit
    const Parent = () => {
      const [policy, setPolicy] = useState(formProps.policy);
      latestPolicy = policy;
      return (
        <AdvancedSection
          {...formProps}
          policy={policy}
          onChange={({ updatedPolicy }) => setPolicy(updatedPolicy)}
        />
      );
    };

    it('keeps every edit when several settings are edited in a row', async () => {
      const secondKey = 'mac.advanced.agent.connection_delay';
      renderResult = mockedContext.render(<Parent />);
      await clickShowHideButton();

      await userEvent.type(renderResult.getByTestId(key), '7');
      await userEvent.type(renderResult.getByTestId(secondKey), '9');

      expect(latestPolicy.linux.advanced.agent.connection_delay).toBe('7');
      expect(latestPolicy.mac.advanced.agent.connection_delay).toBe('9');
    });

    it('only re-renders the edited setting', async () => {
      renderResult = mockedContext.render(<Parent />);
      await clickShowHideButton();
      const euiFieldTextMock = jest.mocked(EuiFieldText);
      euiFieldTextMock.mockClear();

      await userEvent.type(renderResult.getByTestId(key), '7');

      const renderedSettings = new Set(euiFieldTextMock.mock.calls.map(([{ name }]) => name));
      expect([...renderedSettings]).toEqual([key]);
    });
  });
});
