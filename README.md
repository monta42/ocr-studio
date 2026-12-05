# OCR Studio: a GUI for Open Code Review

**A web interface (GUI) for [Open Code Review](https://github.com/alibaba/open-code-review) (OCR), with Claude Code or opencode as the AI code reviewer.** Review a diff or audit whole files, triage the findings, let the agent fix them behind a second safety check, and verify the result, all in your browser. With Claude Code you don't need an API key: it uses your existing login. With opencode you can use any provider it is logged in to.

> **Credit where it's due.** OCR Studio was created by **[Hung Ngo](https://github.com/hungnv26)**. The original project is **[hungnv26/ocr-studio](https://github.com/hungnv26/ocr-studio)**, and all of its core design (the review workbench, safe fixing, verification, guardrails) is their work. Thank you, Hung!
>
> This fork ([monta42/ocr-studio](https://github.com/monta42/ocr-studio)) adds:
> - **opencode** as an alternative agent to Claude Code, for reviews, questions, fixes and checks
> - **Check if resolved**, which asks the agent whether a finding is still present in the current code
> - **Runs from the OCR CLI**: import and triage `ocr review` / `ocr scan` sessions you started in the terminal

**Keywords:** Open Code Review GUI · OCR GUI · OCR web UI · code review interface · code review dashboard · AI code review · LLM code review · Claude Code GUI · opencode GUI · review findings triage · automated code fixes · local, self-hosted code review tool

> OCR Studio is an independent project. It is not affiliated with or endorsed by Alibaba, Anthropic or the opencode authors.

![The OCR Studio review workbench: findings grouped by file on the left, the selected finding with code, suggested change and applied fix on the right](docs/screenshots/workbench.png)

```
OCR (deterministic)                Claude Code or opencode (judgement)   You
──────────────────                 ───────────────────────────────────   ───
pick reviewable files  ──►  one isolated, read-only agent run     ──►  triage findings,
match review rules          per rule group, in parallel                "Fix with …",
                            returns structured findings                check, undo, export
```

## Requirements

- **Node.js 20+**
- **Git 2.41+**
- **[Claude Code](https://claude.com/claude-code)**, installed and logged in. OCR Studio finds the `claude` CLI on your `PATH` or the copy bundled with the Claude desktop app, and you can also set a path in Settings.
- Or, instead of or next to Claude Code, **[opencode](https://opencode.ai)** with at least one provider logged in (`opencode auth login`). It is found on your `PATH` or in `~/.opencode/bin`.
- macOS or Linux. Windows should work for reviewing but hasn't been tested.

The `ocr` CLI is installed automatically as an npm dependency; you don't need a global install. If you already have `ocr` installed (for example with `npm install -g @alibaba-group/open-code-review`), OCR Studio finds it too and uses the newest copy. Settings lists every copy it found, and you can pick one or set a path.

## Install and start

```bash
git clone https://github.com/monta42/ocr-studio.git   # this fork, with opencode
# or the original: https://github.com/hungnv26/ocr-studio.git
cd ocr-studio
npm install
npm start          # opens http://localhost:4317
```

On macOS you can also double-click **`OCR Studio.command`**.

Then choose a repository and either **Review changes** (uncommitted work, a branch, or one commit) or **Scan files**.

## A quick tour

**Triage, ask, fix.** Each finding shows its code and the reviewer's suggestion. Ask the agent (Claude Code or opencode) about it right there, let it fix it, or have it check whether the problem is already resolved. Every fix gets a second, independent check before it stays in your code.

![A fixed finding with its patch, the checker's verdict, and Claude's answer to "Could this be a false positive?"](docs/screenshots/fix-and-ask.png)

**Fix in batches, safely.** Pick how changes are applied, tell the agent how to fix them, and start on a new branch. Changes the checker isn't sure about wait for you in an approval wizard.

| Fix dialog | Approval wizard |
|---|---|
| ![Fix dialog with apply mode, instructions, git state and a new-branch option](docs/screenshots/fix-dialog.png) | ![Approval wizard showing the checker's reasoning and the diff, with Apply and Discard](docs/screenshots/approval-wizard.png) |

**See what changed, then prove it worked.** The Changes tab shows every line the fixes touched, with per-change undo and a one-click commit. Verify fixes re-reviews the fixed files and sorts the results.

| Changes | Verify & compare |
|---|---|
| ![Changes tab with per-hunk undo and a generated commit message](docs/screenshots/changes.png) | ![Verification results: resolved, still there, new, still open](docs/screenshots/verify-compare.png) |

**Home, scans and per-project guardrails.**

| Home | Scan & audit | Project guardrails |
|---|---|---|
| ![Home page: what needs your attention, recent reviews, weekly usage](docs/screenshots/home.png) | ![Scan page with a folder tree and audit goals](docs/screenshots/scan.png) | ![Project page with protected paths, notes, a check command and learned dismissals](docs/screenshots/project.png) |

## What you can do

| Page | What it's for |
|---|---|
| **Home** | What needs your decision across all reviews, what's running, recent reviews, projects, and this week's usage. |
| **Review changes** | Review uncommitted work, a branch vs. its base (like a PR), or a single commit. |
| **Scan files** | Audit whole files: pick folders in a tree (or "changed in last 30 days"), choose a goal, and see files, lines and time before starting. |
| **Projects** | One page per repo: guardrails (with templates and suggestions mined from the repo), learned "not a bug" dismissals, default model, history and a findings trend. |
| **History** | Every review, filterable by project, type and text. A second tab lists the runs you started with the OCR CLI. |
| **Review rules** | Which OCR checklist applies to any file path. |
| **Settings** | Tool health, which `ocr` binary to use, the OCR agent's model, opencode model and variant, default agent, editor (VS Code, Cursor, Zed, Xcode, Android Studio, JetBrains, Sublime; "Automatic" picks by file type), theme, density, parallelism. |

The sidebar's **project switcher** sets the project for every page.

### The review workbench

- **Two-pane triage**: a compact list on the left, grouped by file or severity, and the full finding on the right. A card view is still available.
- **Filters**: Open, Needs you, Fixed, Ignored or All; severity chips; type; *high confidence only* (the reviewer rates each finding); and full-text search.
- **Triage progress**: "32 / 76 handled", plus ETA while a review runs.
- **Keyboard**: `j`/`k` move · `x` select · `f` fix · `F` fix with instructions · `d` done · `i` ignore · `o` reopen · `a` review waiting changes · `q` ask · `r` check if resolved · `c` code · `e` editor · `/` search · `1`–`5` filters · `?` help.
- **Talk to findings**:
  - **Agent switch** in the review header picks who asks, fixes and checks: Claude or opencode.
  - **Ask** answers questions read-only, inline, with quick questions like "Could this be a false positive?".
  - **Check if resolved** has the agent read the current code and say whether the problem is *resolved*, *still present*, *partly resolved* or *unclear*, with a reason and one-click Mark done / Reopen. Works on one finding, a selection, or every fixed finding at once (**Check fixed findings**), including ones fixed by hand or by a later commit.
  - **Fix with instructions** tells the agent how you want something fixed.
  - **Ignore with a reason** can remember it, so future reviews of the project stop reporting it.
  - **Copy for Claude Code** gives you a ready prompt for your own session.
- **Tabs**:
  - **Changes**: everything the fixes changed since before the first one, with per-hunk undo (which reopens the finding), committed/uncommitted state, and **Commit fixes** with a generated message.
  - **Files**: a sortable table with per-file verdicts and notes.
  - **Activity**: per-batch summaries and the timeline.
  - **Code**: the highlighted file or diff with findings pinned to their lines.
  - **Compare**: shown on verification runs.
- **Fix dialog**: choose auto-apply-safe or ask-me-first, give instructions, see the git state, create an `ocr-fixes/<date>` branch, or commit your work first.
- **Approval wizard**: step through every waiting change (`a` apply, `d` discard, arrow keys to move).
- **Verify fixes**: re-reviews the fixed files and sorts results into *resolved*, *still there*, *new* and *still open*.
- **Export**: Markdown (copy or download), JSON, SARIF, or the fixes as a `.patch`.
- **Runs from the OCR CLI**: *History → From the OCR CLI* lists every `ocr review` / `ocr scan` you ran yourself (read from `~/.opencodereview/sessions` via `ocr session … --json`), with target, model, files, comments and whether it finished. **Import & open** turns one into a normal review, so its findings can be triaged, asked about, fixed and checked here. Importing again opens the same review. A project page links to its own CLI runs.
- **Permalinks**: `#/review/<id>/<finding>`.

## Safe fixing

Automatic fixes can be wrong in ways a code review won't catch, such as changing connection lifecycle or certificate handling. So every fix goes through these steps:

1. **Guardrails**: per project, set from the 🛡️ Guardrails button.
   - **Never edit**: path patterns the agent may not touch. Fixes there are *blocked*.
   - **Notes**: facts like "the key in `client.ts` is a public client key". The reviewer won't flag them, and the fixer and checker treat them as rules.
   - **Check command**: your build or tests, run after each batch of fixes.
2. **Careful fixer**: the agent reads comments and callers first, and refuses changes to lifecycle, threading, TLS, auth, keys, endpoints, config or public APIs that it can't fully verify.
3. **Independent checker**: a second, read-only run of the same agent judges the actual patch as *safe*, *risky* or *wrong*.
   - In **Auto-apply safe** mode, only *safe* patches stay applied.
   - *Risky* patches wait for your approval, and *wrong* ones are rejected. Neither touches your files unless you click Apply.
   - In **Ask me first** mode, every patch waits for approval.
4. **Batches with backups**: every file is backed up before the first edit in a batch. **Undo whole batch** restores those files exactly, even when individual undo is impossible.
5. **Re-check applied fixes**: older reviews show a button that runs the checker over fixes applied without one. It flags the risky ones without changing code.

## Reviewers

- **Claude Code** (default) — uses your existing Claude Code login. Choose Haiku / Sonnet / Opus and thinking effort. Reviews run with `Read`, `Grep`, `Glob` only. Your personal hooks, MCP servers and skills are not loaded, so runs are fast and can't stall.
- **opencode** — uses any provider opencode is logged in to. Set the model (`provider/model`, see `opencode models`) and an optional variant in Settings. Each run gets its own opencode agent through `OPENCODE_CONFIG_CONTENT` that denies everything except `read`, `grep`, `glob` and `list` (plus `edit` of the one target file for fixes), so there is no shell, web or sub-agent access. opencode has no structured-output flag, so the answer is asked for as JSON in the prompt, parsed, and asked for once more if it doesn't parse.
- **OCR built-in agent** — OCR's own agent with an API key. Optional; enable with `ocr config provider`. In Settings you can pick any provider and model from your OCR config (`~/.opencodereview/config.json`, including custom providers). It's passed per run as `--provider` / `--model`, so you don't have to run `ocr config model` to switch, and your OCR config isn't changed. It runs OCR's own full review, so the *Look for* focus areas and the scan *Audit goal* don't apply to it (they're greyed out); the context you type is passed on as `--background`. Asking, fixing and checking findings still use Claude Code or opencode.

The agent for asking, fixing and checking is set in Settings (**Default agent**) and can be switched per browser with the switch at the top of every review, independently of who did the reviewing.

## Privacy and data

- Everything runs on your machine. The server listens on `127.0.0.1` only and rejects requests from other sites.
- Code leaves your machine only through Claude Code or opencode (whichever you use), the same way as when you use them directly.
- Reviews, guardrails, settings and fix backups are stored in `~/.ocr-studio`, never in your repository. Delete that folder to remove them.

## Notes

- Claude Code is auto-detected, including the CLI bundled with the Claude desktop app, and binaries that can't run on this Mac (e.g. old x86 builds) are skipped. Set a path in Settings to override.
- The server listens on `127.0.0.1` only and rejects requests from other sites.
- Per-repo rules: add `.opencodereview/rule.json` ([docs](https://open-codereview.ai/docs/review-rules)).
- Env vars: `PORT` (default 4317), `NO_OPEN=1` to skip opening the browser, `OCR_STUDIO_HOME` to move the data folder.
- Cost figures are the estimates Claude Code or opencode report. On a Claude subscription, usage counts toward your plan's limits rather than producing a bill. opencode reports $0 for providers it has no prices for (for example coding-plan subscriptions), but token counts are still shown.
- opencode keeps its own session history for OCR Studio's runs (titled "OCR Studio"); Claude Code runs are not persisted.
- With opencode, the model has to follow the JSON answer format from the prompt. Small or weak models sometimes don't, which shows up as failed batches; pick a stronger model in Settings if that happens.

## Development

There is no build step: the server is plain Node (`server/`) and the UI is plain ES modules (`public/js/`).

```bash
npm run check                                   # syntax-check every module
PORT=4318 NO_OPEN=1 OCR_STUDIO_HOME=/tmp/ocr-dev npm start   # a throwaway instance
```

Issues and pull requests are welcome.

## License

[MIT](LICENSE) © 2026 Hung Ngo, the original author. The changes in this fork are released under the same license.

Third-party components keep their own licenses:
- Open Code Review ([Apache-2.0](https://github.com/alibaba/open-code-review/blob/main/LICENSE)), used as the `ocr` CLI dependency
- highlight.js (BSD-3-Clause)
