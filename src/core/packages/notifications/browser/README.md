# @kbn/core-notifications-browser

Use `core.notifications.toasts` for brief feedback. Keep the [returned toast](src/toasts/toasts_api.ts) if you need to remove it when an operation finishes. Simple toasts can queue during setup. **Wait until start for `toasts.addError`**: its [details action](../browser-internal/src/toasts/toasts_api.tsx) needs Rendering and Overlays even though both phases expose the same toast interface.

If your plugin needs to delay toasts while another prompt is visible, obtain `core.notifications.coordinator('myPlugin')` during setup. The [coordinator](src/notification_coordinator.ts) is absent from start. Give each participant a unique name.

Use `optInToCoordination(prompts$, ({ locked, controller }) => !locked || controller === 'myPlugin')` to wait while another participant, such as the toast service, holds the lock. Allowing your own updates through lets an empty list release the lock. Calling `acquireLock()` throws only when a different owner holds the lock. Release any manually acquired lock when the prompt closes so [buffered toasts](../README.md) can appear.

At [start](src/notifications_contracts.ts), use `showErrorDialog` for a full error dialog. Check `feedback.isEnabled()` or `tours.isEnabled()` before showing those prompts: [feedback](../browser-internal/src/feedback/feedback_service.ts) follows the global `hideFeedback` setting, while [tours](../browser-internal/src/tours/tours_service.ts) can be hidden globally or in the current space with `hideAnnouncements`.

Toasts are announced automatically. For a change without a toast, such as a filtered result count, use [screenReader.notify](src/screen_reader/screen_reader_api.ts) with localized text and a stable `key` to replace pending updates. Show feedback about an open modal inside it because VoiceOver may miss announcements outside it.

In tests, import [notificationServiceMock](mocks.ts) from `@kbn/core-notifications-browser/mocks`. Use `createSetupContract()` or `createStartContract()` to match the caller's phase.
