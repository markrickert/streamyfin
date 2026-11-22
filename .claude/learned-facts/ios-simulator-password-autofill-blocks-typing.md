# Password AutoFill makes a secure field untypeable in the iOS simulator

**Date**: 2026-11-22
**Category**: build-and-tooling
**Key files**: `e2e/suites/screenshots/flows/ios-disable-autofill.yml`, `e2e/suites/screenshots/flows/bootstrap-seerr-mobile.yml`

## Detail

With Settings, General, AutoFill & Passwords, "AutoFill Passwords and Passkeys" on, the simulator draws a yellow "Automatic Strong Password cover view text" over every secure text field. The keyboard never opens, `inputText` types nothing, and the flow carries on with an empty field. The Seerr plugin page, with its password and API key fields, is one. Turn the setting off once per simulator with `ios-disable-autofill.yml`; it changes the simulator, not the app. With it off, dismissing the keyboard after a password can already submit the login form, so the button a flow taps next may be gone: make that tap optional.
