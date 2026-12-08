# AI tool usage proof (Muaz)

Tencent WorkBuddy wrote the first draft of the modules listed in the second table below. Each draft came from a written spec in `prompts/`, was checked with the scripts in `web/tests/`, and was then reviewed and tuned outside WorkBuddy. The decision rule (`web/js/rules.js`), the repeated-run harness (`web/js/runs.js`), the energy panel wiring (`web/js/energy-ui.js`) and the check scripts `check-sim.js` and `run-before-after.js` were written outside WorkBuddy.

Since those drafts (Wed 9 Dec): the page layout (`web/index.html`, `web/css/app.css`), the board and crew phone (`web/js/dashboard.js`), the guided run (`web/js/tour.js`), the Results tab (`web/js/proof.js`), the stale-data states, and the queue response in `web/js/sim.js` and `web/js/rules.js` were rewritten or added outside WorkBuddy. The tables below describe the first drafts.

| # | Screenshot | What it shows |
|---|---|---|
| 01 | `01-workbuddy-prompt-simulator.jpg` | The first prompt (simulator + dashboard) sent to WorkBuddy, model GLM-5.4 |
| 02 | `02-workbuddy-self-test-finds-bug.jpg` | WorkBuddy running its own checks and fixing a bug in the simulator |
| 03 | `03-workbuddy-browser-test-finds-dashboard-bug.jpg` | WorkBuddy testing the page in a browser and finding a dashboard bug |
| 04 | `04-workbuddy-prompt-crew-alert.jpg` | The second prompt: QR code, push alert and crew page |
| 05 | `05-workbuddy-two-tasks-deepseek-standins.jpg` | Two tasks running side by side; the forecast and energy stand-ins on Deepseek-V4.1-Flash |
| 06 | `06-workbuddy-result-crew-alert-qr-push.jpg` | WorkBuddy's report for the QR encoder, push module and crew page |
| 07 | `07-workbuddy-result-four-panels.jpg` | WorkBuddy's report for the plan-ahead, door screen, heatmap and journey panels |
| 08 | `08-workbuddy-deepseek-forecast-report.jpg` | Deepseek's forecast stand-in: test results and its own notes on the limits |
| 09 | `09-workbuddy-result-network-view.jpg` | GLM-5.4 result for the "How the data travels" tab and the link what-if (spec `prompts/05-network-view-spec.md`) |

| Prompt spec | Model | Files it produced |
|---|---|---|
| `prompts/01-sim-dashboard-spec.md` | GLM-5.4 | `web/index.html`, `web/css/app.css`, `web/js/{rng,bus,sim,floor,dashboard,app}.js` |
| `prompts/02-crew-alert-spec.md` | GLM-5.4 | `web/js/{qr,push}.js`, `web/crew.html`, `web/css/crew.css`, two check scripts |
| `prompts/03-forecast-energy-standin-spec.md` | Deepseek-V4.1-Flash | `web/standin/forecast_standin.py`, `web/data/*.json`, `web/standin/energy.js`, one check script |
| `prompts/04-panels-spec.md` | GLM-5.4 | `web/js/{plan,door,heat,journey}.js`, `web/door.html`, `web/css/panels.css`, one check script |
| `prompts/05-network-view-spec.md` | GLM-5.4 | `web/js/{link,net}.js`, `web/css/net.css`, one check script |

The account name is blanked out in the screenshots.
