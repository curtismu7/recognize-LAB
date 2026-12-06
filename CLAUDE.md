# recognize-LAB

Demo-tier local standalone: face approval of held agent tool calls with PingOne Recognize. Catalog D156, port 7852, proxy `https://local.ping-devops.com:8443/recognize/`.

- Node 26; `npm ci`; `npm test` (`node --test test/*.test.js` plus vitest); `npm run doctor`. Heavy runs go to the Air (`air-test`); say when they ran locally.
- Agents work in Mock only. Never call a real tenant or Recognize; Real runs are owner-only. Never print `.env` values, client secrets or JWTs from a Real run.
- The check lives in `server/src/approvalCheck.js`; its order is the contract the UI, help, story and tests repeat. Change them together.
- Race safety: `finish(w, h, status)` ends only its own pending hold; `present()` latches per hold (`check_running`) and re-checks the live hold after each await (`superseded`); a hold's issued nonces die with it. Keep the race tests in `test/api.test.js` and `test/real.test.js` red-first if you touch these.
- Mock sign-in needs `ALLOW_MOCK_SIGNIN=1`, IDP unset or mock, loopback bind or `RECOGNIZE_PUBLISH=loopback`, and no proxy but the lab proxy (rule 11).
- Real config refuses placeholder or non-Recognize URLs; test-only URLs work only with `NODE_ENV=test`.
- Never edit vendored files (see README); re-vendor and regenerate the pin. Only `.example`/`.invalid` domains in shipped files.
- Web fixtures come from the real server: `node scripts/capture-web-fixtures.mjs` (JWTs replaced).
- Keep the row in `~/Development/UI-STANDARD-STATUS.md` current.
