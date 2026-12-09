# Face approval for agent actions

**Tier: Demo.** A scripted agent chats with a signed-in person. Reads run straight away. A risky call (a refund over $200, any miles transfer, any contact email change) is held until the person approves it with a PingOne Recognize face check. The signed result is bound to that one call, person, agent and nonce, and the lab's server checks it before the call runs. The thresholds are the lab's rules, not product defaults.

Scaffolded from agent-session-guard-LAB (structure, packaging and vendored components); the scenario, server and check are new. The Recognize Web SDK details come from the muse-LAB Real spike.

## Run and test

- Node 26: `npm ci && npm test` (server and web suites)
- Local app: `npm start`, or Docker on OrbStack: `docker compose up --build -d` (publishes `127.0.0.1:7852` only)
- Open it through the lab proxy: `https://local.ping-devops.com:8443/recognize/`
- Preflight: `npm run doctor`. Reset a running lab: `npm run reset`. Build: `npm run build`.

The app has two pages, Agent chat and How it works, plus Story mode (13 steps, Mock only), four story packs (PingAir default; finance, health and retail), presenter mode, a talk track and the run-observability panel.

## Mock and Real

**Mock** is the default and needs no settings. Everything is simulated: the agent, the lab gateway, the tools and the face check. Two buttons stand in for the camera, and a key the lab makes when it starts signs the result (labelled mock-issued). Mock sign-in is the simulated Emma Hartley and is allowed only with `ALLOW_MOCK_SIGNIN=1` on a loopback bind or behind the lab proxy. Mock also offers misuse buttons that present an approval the check must refuse.

**Real** is owner-run. The sign-in is PingOne (pi.flow, username and password, never stored), and the PingOne Recognize Web SDK checks the face in a framed page. The lab's server fetches the Recognize key set and runs the same check. The agent, the rules and the tools stay simulated in Real. Real stays off until the owner fills in this lab's own `.env` from `.env.example` and restarts; any placeholder value keeps it off. The key set address and the claim names are UNVERIFIED until an owner run confirms them.

The lab's server stands in for the gateway. The PingOne Privilege gateway does not run this check today, and this lab creates no Privilege objects.

## The check, in order

Token form, algorithm (ES256 or RS256), key in the key set, signature, expiry, the person (`username` equals the signed-in user), the signed transaction (`td`, exactly the fields the server issued), its nonce (issued for this hold, never used), the call details (tool, risky arguments, person, agent, and the exact issued string), and freshness (300 seconds). Source: `server/src/approvalCheck.js`.

## Shared components

Vendored byte-for-byte from AI-DEMO-Standalone `shared/` at main `2082f7c`: top-menu, agent-run, evidence, story, signin-dialog, floating-dialog, gateway-trace, run-observability, mode-modal, help-dialog, talk-track, th-bridge, diagram-kit, error-boundary, shelf-link-server and `standalone-ui.css`. Pin files and `test/vendored-pins.test.js` check the local bytes. Never edit a vendored copy; re-vendor and regenerate its pin. Exceptions to the final UI standard are listed in `docs/FINAL-UI-CONVERSION.md`.

## Third-party notices

This lab includes [elkjs 0.12.2](https://github.com/kieler/elkjs/tree/0.12.2) (Eclipse Layout Kernel), used unmodified under the [Eclipse Public License 2.0](https://www.eclipse.org/legal/epl-2.0/). Its complete license is in [`THIRD-PARTY-NOTICES/elkjs-EPL-2.0.txt`](THIRD-PARTY-NOTICES/elkjs-EPL-2.0.txt); source code is available from the linked elkjs project. It is also offered under GPL-3.0-or-later; this lab uses the EPL-2.0 option.

Specification: `docs/specs/2026-12-05-recognize-lab.md` in AI-DEMO-Standalone.
