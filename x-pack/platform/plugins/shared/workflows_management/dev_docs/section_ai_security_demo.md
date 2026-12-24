# Demo workflow for security alert triage

Build a three-section workflow that captures a simulated failed-login alert, triages it, and prepares an analyst handoff. The demo uses a manual trigger and synthetic data so it can run without security data or action connectors.

## Set up the canvas

1. Open Workflows in Kibana at `http://localhost:5601`. Enable **Elastic Workflows: Experimental Features** in Advanced Settings and reload if needed. **Create with AI** requires access to Agent Builder and a configured LLM connector.
2. Choose **Create workflow** and then **Start manually**. Select **Graph** in the bottom bar if needed.
3. Add a **Manual** trigger and close its configuration panel. Leave the trigger inputs empty.
4. Click the **+** on the outgoing wire from the trigger. Search for **Section** in the Actions menu and select it.
5. In the section's **Form** tab, use the pencil next to the step name to set the name shown below. Use **Add optional** to reveal **Title** and **Description** if the fields are hidden. Paste the description as one paragraph and close the panel. Leave the section empty so **Create with AI** appears.

## Capture alert

Set the step name to `capture_alert` and the title to **Capture alert**. Paste this description.

> Simulate a VPN alert for demo.analyst on vpn-gateway-01. There were eight failed sign-ins in ten minutes, followed by a successful sign-in from the same source. Capture the details the triage section will need and leave a short intake record in the execution log so an analyst can see what was received.

Click **Create with AI**. Wait for **Capture alert** to highlight and show its proposed nodes with **Accept** and **Reject**. Click **Reject** to show the box return to empty, then generate it again and click **Accept**. The accepted nodes should remain and the highlight should clear.

## Triage severity

Click the **+** on the outgoing wire from the **Capture alert** section frame to add another top-level **Section**. Set its step name to `triage_severity` and its title to **Triage severity**. Paste this description.

> Assess the alert captured by the preceding section. Treat five or more failed sign-ins followed by a success from the same source as high priority, since someone may have gained access. Treat five or more failures without that follow-up as medium priority, and fewer than five as low priority. Record the priority and the evidence behind it in the execution log, and make the decision available for the analyst handoff.

Close the panel and click **Create with AI**. Check that the classification and triage log are inside this section and that **Capture alert** is unchanged. Click **Accept**.

## Prepare analyst handoff

Click the **+** on the outgoing wire from the **Triage severity** frame. Add a **Section** named `prepare_handoff` with the title **Prepare analyst handoff**. Paste this description.

> Prepare a handoff for the next analyst using the alert and the triage decision. Summarize who was affected, where the activity happened, and why it received its priority. Recommend a follow-up that matches the risk. For a high-priority alert, ask the analyst to verify whether the successful VPN sign-in was expected and review activity in that session. Record the handoff in the execution log and keep any follow-up as a recommendation for the analyst.

Close the panel and click **Create with AI**. Review the proposed handoff in Graph and click **Accept**.

## Run the demo

1. Close the Agent Builder sidebar for more canvas room. Use **Fit to view** if needed. Look for the **Manual** trigger and three populated section frames. The generated node count and layout can vary.
2. Click **Run workflow** and confirm the run. Check the execution log for the intake record, the high-priority decision based on eight failures followed by a success, and the recommendation to verify the successful sign-in and review the session.
3. To keep the demo, open **Workflow settings**, set **Workflow name** to **Security alert triage demo**, close the settings panel, and click **Save** in the editor.

If Kibana prompts you to review the full proposal in YAML, use the **YAML** view to **Decline All**, then return to **Graph** and retry **Create with AI** on the empty section.
