# Final UI conversion: recognize-LAB

Date: 2026-12-06   Standard: docs/specs/2026-11-29-final-ui-standard.md @ AI-DEMO-Standalone main `89f0fdbe`   PR: none yet (new lab, built on the standard)
Classification: agent run **chat** (scripted agent, agent-run components, held call on a Beat) · business story **yes** (PingAir default; finance, health, retail) · Story **yes** (13 steps, Mock) · take **no**
State at the end: **complete locally**; repo, shelf, proxy and release wait for the owner's go.

- [x] 2 Palette and shared packages: vendored byte-for-byte from shared at `89f0fdbe` (every vendored folder compared with `diff -rq`: no content differences), pins in place, `test/vendored-pins.test.js` passes. No DIVERGED file.
- [x] 3 Header: shared TopMenu, one row of at most 64 px (measured 56–59 px from 360 to 1920 px, light and dark), Shelf link (`check-shelf-link`: OK), `GET /api/shelf` answered by the vendored shelf-link-server.
- [x] 4 Mode modal: Mock says everything is simulated and nothing leaves the machine; Real names exactly what is real (PingOne sign-in, the Recognize face check, the server's verification) and that the agent, policy and tools stay simulated. Real is disabled with the missing settings named until the owner's `.env` is complete; placeholders keep it off (server test).
- [x] 5 Agent run: shared agent-run chat with chips, Sequence default, evidence column, GatewayTrace of every approval presented, run observability. Exception below: the held call is a Beat card, not the rule 31 ChatPanel.
- [x] 6 Story: 13 steps from `video/captions.md` (opening slide, 11 steps, closing slide); result steps wait for "N of N hops"; entering Story from Real switches to Mock. Played end to end in the browser at 1600 and 375 px, 11 of 11 bubbles, with no console errors.
- [x] 7 Ping names: PingOne, PingOne Recognize, PingOne Privilege (only to say the gateway does not run this check today). Real claims that are not yet owner-verified say UNVERIFIED.
- [x] 8 Airline default: PingAir Airlines (shared brand), the `airlines` pack.
- [ ] 9 Take: N/A, no recorded take for this lab.
- [x] 10 README, CLAUDE.md, content-pack.json, docs/shelf-entry.json (D156, 7852, `recognize-LAB/docker-compose.yml`; passes demo-shelf-LAB `validateDemos` with its tag list) and talk track agree.
- [x] 11 Checks: `check-css.sh` no failures (notes only); `check-ui-patterns.mjs` 0 enforced, advisories listed below; `check-shelf-link.mjs` OK.
- [x] Browser: 1600 and 375 px, light and dark, signed out and signed in; screenshots read. Proxy-URL proof after the Docker build is recorded in the step 3 report.
- [x] Independent review: core reviewed and fixed; web reviewed 2026-12-06 (5 blocking: reload lost the held card, a signed-out send signed in and wiped the prompt, Story skipped sign-in below 1100 px, the page title, Done after a 4xx; all fixed with fail-first tests, plus the How it works step Story skipped at every width); integration reviewed 2026-12-06 (2 blocking: the shelf entry failed the shelf validator, exception sources were overstated; both fixed).

## Exceptions to the standard

Sources: 1 and 2 are owner decisions (spec `docs/specs/2026-12-05-recognize-lab.md`, decisions 6 and 7, 2026-12-06). 3 and 4 were builder choices to keep the header to one row; the owner kept both on 2026-12-06.

1. **The held call is a Beat card in the agent-run chat, not rule 31's ChatPanel.** The face approval is the story's moment; the Beat shows the call details, the countdown, the misuse panel (Mock) and the face buttons in one place. Owner decision 6.
2. **Sign-in shows in Mock too, as the simulated persona.** The approval is bound to the signed-in person, so Mock needs a person. One press signs in Emma Hartley, labelled simulated, under rule 11's guards (`ALLOW_MOCK_SIGNIN=1`; IDP unset or `mock` — rule 11 asks for `IDP=mock`, and unset is accepted here so a plain `npm start` works, a builder choice; loopback or the lab proxy only).
3. **(Owner kept, 2026-12-06.) The story pack select lives in the Menu sheet,** keeping the bar to one row (as cimd-LAB's verticals).
4. **(Owner kept, 2026-12-06.) Header compact rules in `app.css`:** container queries on the shell hide row items by width (Present and Help below 1500, Story and View below 1300, the sign-in slot below 1100, the nav below 600; the Menu sheet carries each), the bar's own padding changes by media query, and the long title is set smaller below 1100 and 600 px. These set brand font sizes, which ui-patterns reports as advisory B1.

## Advisories left (ui-patterns, all advisory)

- **P9** two primary buttons: the sheet's Sign in (signed out, under 600 px) and the Beat's face button (only with a hold, which needs a signed-in person). They never show in the same state.
- **T5** type under 13 px in the vendored `story/story.css` (shared; not edited here).
- **B1** brand font sizes: exception 4.
- **face-approve.html** (P1, P2, P3, H1, M1): the Recognize scanner page inside the face dialog's frame. It is not an app page: no shell, no mode toggle, its own CSP.

## Known limits

- A prompt sent while signed out stays as a turn ("Please sign in first"); signing in starts a fresh chat, so it is typed again.
- `customer.config.example.json` and `content/customer-story.fixture.json` follow the kit's shape; nothing in the lab reads them yet.
- The page-CSP server test needs a build (`npm run build` first, as CI does); without `dist/` it is skipped and says so.
- The Vite dev server uses 5173 with `strictPort` (dev only, loopback); it is not a registered shelf port. Port 7853 belongs to graphql-field-access-LAB's Docker runtime.
- The app page sends its own CSP (connect-src 'self', frame-ancestors 'self'), so the same-origin scanner frame cannot call out through the parent; the scanner page sends frame-ancestors 'self'.
- Two red fills can show when signed out (Sign in in the bar and Send once text is typed); they are different actions in the same view. Left as is.

- The agent dock extends about 10 px past its column at some widths; this comes from the shared agent-run component.
- The web tests run on jsdom 26, as the labs that vendor the same shared tests do; on jsdom 31 three vendored tests (fullScreen Topology spacing, story rail and spotlight) fail on style serialization.
- Tests ran on this Mac, not the Air (unreachable on 2026-12-06).
