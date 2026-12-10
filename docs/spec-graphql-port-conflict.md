# Recognize development port conflict — shipping spec

## What and for whom
Move the Recognize-only Vite development server off 7853 so the separately assigned GraphQL field access lab can use its registered Docker port without serving or polling the wrong app.

## Acceptance criteria
- `vite.config.js` uses `strictPort: true` on loopback port 5173; the development API proxy remains on Recognize's 7852.
- The conversion record names the new development-only endpoint. No Docker, runtime Host, product or API behavior changes.
- The Vite configuration imports successfully and reports 5173 and strict binding; the production build still works.

## Unhappy paths
- An occupied 5173 must fail explicitly rather than silently move to another port.
- Do not rebuild or restart Recognize's shared Docker service during this shipping-only change.

## Out of scope
No GraphQL, shelf or meta changes, no other Recognize development work, no tenant, Real, credential, pin, deployment or merge.
