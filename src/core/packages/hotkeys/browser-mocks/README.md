# @kbn/core-hotkeys-browser-mocks

Public mocks for core's browser-side hotkeys service, for use in plugin and package tests.

```ts
import { hotkeysServiceMock } from '@kbn/core-hotkeys-browser-mocks';

const hotkeys = hotkeysServiceMock.createStartContract();
hotkeys.register.mockReturnValue(handle);
```
