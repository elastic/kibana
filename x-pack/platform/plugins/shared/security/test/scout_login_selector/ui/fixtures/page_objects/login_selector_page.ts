/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaUrl, Locator, ScoutPage } from '@kbn/scout';

import { LOGIN_TIMEOUT_MS } from '../constants';

export interface Credentials {
  username: string;
  password: string;
}

/**
 * What the page shows after a login: Kibana chrome, the reset session page (the user has no
 * Kibana privileges), or a custom element for chromeless apps.
 */
export type ExpectedLoginResult = 'chrome' | 'error' | Locator;

export class LoginSelectorPage {
  public readonly selector: Locator;
  public readonly usernameInput: Locator;
  public readonly passwordInput: Locator;
  public readonly submitButton: Locator;
  public readonly help: Locator;
  public readonly helpLink: Locator;
  public readonly backToLoginLink: Locator;
  public readonly backToSelectorLink: Locator;
  public readonly errorMessage: Locator;
  public readonly userMenuAvatar: Locator;
  public readonly resetSessionButton: Locator;

  constructor(
    private readonly page: ScoutPage,
    private readonly kbnUrl: KibanaUrl,
    private readonly defaultCredentials: Credentials
  ) {
    this.selector = page.testSubj.locator('loginSelector');
    this.usernameInput = page.testSubj.locator('loginUsername');
    this.passwordInput = page.testSubj.locator('loginPassword');
    this.submitButton = page.testSubj.locator('loginSubmit');
    this.help = page.testSubj.locator('loginHelp');
    this.helpLink = page.testSubj.locator('loginHelpLink');
    this.backToLoginLink = page.testSubj.locator('loginBackToLoginLink');
    this.backToSelectorLink = page.testSubj.locator('loginBackToSelector');
    this.errorMessage = page.testSubj.locator('loginErrorMessage');
    this.userMenuAvatar = page.testSubj.locator('userMenuAvatar');
    this.resetSessionButton = page.testSubj.locator('ResetSessionButton');
  }

  /** The card that starts the login with the given provider. */
  card(providerType: string, providerName: string): Locator {
    return this.page.testSubj.locator(`loginCard-${providerType}/${providerName}`);
  }

  async goto(): Promise<void> {
    await this.page.goto(this.kbnUrl.get('/login'));
    await this.waitForSelector();
  }

  /** Ends the session the way a user does, and waits for the login selector. */
  async logout(): Promise<void> {
    await this.page.goto(this.kbnUrl.get('/logout'));
    await this.waitForSelector();
  }

  async waitForSelector(): Promise<void> {
    await this.selector.waitFor({ state: 'visible', timeout: LOGIN_TIMEOUT_MS });
  }

  async waitForForm(): Promise<void> {
    await this.usernameInput.waitFor({ state: 'visible', timeout: LOGIN_TIMEOUT_MS });
  }

  async selectLoginMethod(providerType: string, providerName: string): Promise<void> {
    await this.card(providerType, providerName).click();
  }

  /** Fills and submits the username and password form, then waits for the login result. */
  async submitForm(
    credentials: Credentials = this.defaultCredentials,
    expectedResult: ExpectedLoginResult = 'chrome'
  ): Promise<void> {
    await this.waitForForm();
    await this.usernameInput.fill(credentials.username);
    await this.passwordInput.fill(credentials.password);
    await this.submitButton.click();
    await this.waitForLoginResult(expectedResult);
  }

  /** Logs in from the login selector with the given provider. */
  async login(
    providerType: string,
    providerName: string,
    {
      credentials = this.defaultCredentials,
      expectedResult = 'chrome',
    }: { credentials?: Credentials; expectedResult?: ExpectedLoginResult } = {}
  ): Promise<void> {
    await this.waitForSelector();
    await this.selectLoginMethod(providerType, providerName);
    if (providerType === 'basic') {
      await this.submitForm(credentials, expectedResult);
      return;
    }
    await this.waitForLoginResult(expectedResult);
  }

  private async waitForLoginResult(expectedResult: ExpectedLoginResult): Promise<void> {
    const target =
      expectedResult === 'chrome'
        ? this.userMenuAvatar
        : expectedResult === 'error'
          ? this.resetSessionButton
          : expectedResult;
    await target.waitFor({ state: 'visible', timeout: LOGIN_TIMEOUT_MS });
  }
}
