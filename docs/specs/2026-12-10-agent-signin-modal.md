# Agent-required sign-in modal spec

**Status:** agreed  **Owner:** curtismu7  **Tier:** 2 (bug fix in a demo UI)

## Goal

When the agent needs authentication, immediately open the existing pi.flow sign-in dialog in Mock and Real. Present the agent's request as a red error, and give the dialog's Log in action a red background. Keep Mock sign-in simulated; do not change any vendored component.

## Acceptance criteria

1. A successful `/api/chat` response with `signinNeeded: true` sets the turn outcome to `ERROR`, exposes its message as an alert, and calls the shell's dialog-opening callback.
2. The existing dialog appears in both modes. Its Log in button uses the existing red primary-button styling.
3. Dialog submission in Mock still calls `POST /api/signin` with `{}` and signs in the simulated persona; Real submits the supplied username and password.
4. The current prompt picker retains its visible fill, 600 ms pause and exactly-one-submit behavior. Evidence resizing remains unchanged.
5. Focused tests cover the responses and dialog in both modes; the repository tests/build and Mock-only desktop/phone, light/dark browser checks pass.

## Unhappy paths

- An ordinary agent question must not open the dialog or receive an error outcome.
- A failed `/api/chat` request remains an error and must not impersonate a successful sign-in request.
- Closing the dialog leaves the signed-out user signed out and does not submit credentials.
- Cancelling or editing a picked prompt retains the existing single-submit protection.

## Out of scope

Live Recognize configuration, real credentials/face scans, shared/vendored file edits, Step Detail alternatives, and the separate Agent/Evidence layout branch. Publication or merging requires the owner's separate approval.
