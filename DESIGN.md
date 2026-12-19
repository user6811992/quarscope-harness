# QuarScope Design System

QuarScope is a local-first analysis instrument: quiet, dark, legible, and
verdict-first. The UI should feel like a trustworthy lab console rather than a
marketing site or chat toy. This file is the reference for QuarScope Harness and
QuarScope RE UI work, including the landing page refresh.

## Principles

1. **Evidence before decoration.** Verdicts, evidence ids (`ev_0001`), and
   citations (`[A1]`) are the primary visual objects. Decorative chrome stays
   quiet.
2. **Local-first honesty.** Show what stayed on the machine and what left it
   (disclosure block, offline badges, stale/regenerate notices). Never imply
   signing, cloud analysis, or malware certainty that does not exist.
3. **Dense but calm.** Analysts scan many rows. Use clear hierarchy, generous
   line-height for prose, compact tables/monospace for hashes and ids.
4. **Recoverable actions.** Destructive or executing actions need an explicit
   confirmation step and a visible result/error state. Nothing destructive is a
   single silent click.
5. **No generic AI aesthetic.** No purple gradients, glassmorphism cards,
   emoji-only status, or vague "AI-powered" copy. Use the QuarScope palette and
   concrete labels.

## Color tokens

### QuarScope RE (`public/re.css`)

| Token | Value | Use |
|---|---|---|
| `--bg` | `#0c1322` | Page background |
| `--panel` | `#121b2e` | Panels, top bar |
| `--panel-2` | `#17233b` | Inputs, nested surfaces, code |
| `--border` | `#2a3a5c` | Dividers, control borders |
| `--text` | `#e8eefb` | Body text |
| `--muted` | `#9fb0cf` | Secondary text (never the only signal for a status) |
| `--accent` | `#57b6ff` | Links, focus ring, primary actions |
| `--accent-ink` | `#041323` | Text on accent |
| `--good` | `#4ed39a` | Verified / pass |
| `--warn` | `#f0b95b` | Caveats, stale report notice |
| `--bad` | `#ff7b7b` | Errors, failed verification |

### QuarScope Harness (`public/style.css`)

Harness follows the same roles with its own theme tokens: dark default
(`--bg #0d1117`, `--panel #161b22`, `--fg #c9d1d9`, `--accent #58a6ff`,
`--border #30363d`), light, high-contrast, and Solarized themes. Always use
tokens instead of hard-coded colors.

### Contrast

Text and controls must meet WCAG 2.2 AA: 4.5:1 for normal text, 3:1 for large
text and UI boundaries. Do not encode verdicts with color alone; always pair
with text (Verified / High-risk, etc.).

## Typography

- **UI/prose:** `"Segoe UI", system-ui, -apple-system, sans-serif`, 15px base,
  1.5 line-height.
- **Code, hashes, ids, paths:** `Consolas, "Cascadia Mono", monospace` at
  `0.92em`; hashes can truncate visually but must be copyable in full.
- **Scale:** page title 1.2rem, section headings 1.05rem, labels 0.82-0.85rem,
  hints 0.8rem. Avoid font sizes below 0.75rem for readable content.
- **Line length:** prose and reports cap around 70-90ch; tables may scroll
  horizontally inside `.table-wrap`.

## Spacing, radius, layout

- Spacing steps: 0.25rem, 0.45rem, 0.75rem, 1rem, 1.25rem, 1.5rem.
- Radius: 10px for panels/modals (`--radius`), 7px for buttons/inputs, 4px for
  inline code and citation pills.
- RE workspace is a three-pane layout (cases, case workspace, playbook/analyst)
  collapsing to two columns under 1100px and one column under 760px.
- Touch/click targets: minimum 32px tall (buttons, rows, citation links). Keep
  primary actions in one predictable action bar.

## Components

- **Buttons:** `.btn` default, `.btn-primary` for the main next action,
  `.btn-ghost` for navigation, `.btn-danger` for destructive actions,
  `.btn-sm` for table rows. Disabled controls use reduced opacity and
  `cursor: not-allowed`; explain why nearby when non-obvious.
- **Pills/status:** `.pill` plus status text; use semantic colors sparingly.
- **Notices:** `.notice` for stale/regenerate state; never auto-hide an error.
- **Viewer/modal:** `role="dialog"`, `aria-modal="true"`, labelled title,
  Escape/backdrop/close button, focus moved into dialog and returned to the
  opener on close.
- **Reports:** verdict first, then evidence table, findings with citations and
  `ev_` ids, gaps/limitations, ATT&CK/relations (marked as hypotheses),
  disclosure, and integrity hashes. Markdown rendering must escape untrusted
  sample strings.
- **Citation links:** `[A1]` and `ev_0001` render as keyboard-focusable
  `.cite-link` buttons that open the artifact viewer. Keep the raw token text.

## Motion

- Motion is functional only (status transitions, loading indicators).
- Honor `prefers-reduced-motion: reduce`: disable non-essential animations,
  transitions, and smooth scrolling (`public/re.css` and `public/style.css`).
- Never flash or blink for alerts.

## Accessibility checklist (WCAG 2.2 AA)

- Every page has a skip link targeting the main landmark/workspace.
- Semantic landmarks (`header`, `nav`, `main`/labelled regions), logical heading
  order, one `h1` per page.
- Every input has a visible/programmatic label; placeholders are not labels.
- Full keyboard operation; visible `:focus-visible` outline on every
  interactive element; no keyboard traps.
- Dialogs: Escape closes, focus is moved in and returned, background is not
  reachable by keyboard while open.
- Dynamic status/errors use `role="status"`/`aria-live="polite"` or
  `role="alert"`; do not rely on color alone.
- Respect reduced motion; maintain 4.5:1 text contrast in every theme.
- Re-run keyboard-only and browser smoke checks after UI changes.

## Voice and content

- Verdict-first and concrete: "Review recommended — static review score
  67/100" not "Malware detected".
- Always disclose limitations and heuristic nature (static score is not a
  malware verdict; ATT&CK/relations are hypotheses).
- Say what was verified, what was not checked, and where data lives.
- Prefer "local", "offline", "evidence", "case", "artifact", "disclosure".
- Avoid hype, fear-based malware claims, and claims about signing until a
  certificate is actually in use.

## Do / Don't

| Do | Don't |
|---|---|
| Use theme tokens and semantic status classes | Hard-code colors or use color alone for status |
| Put verdict + citations before details | Bury the verdict in long prose |
| Show errors visibly and keep retry/next step obvious | Auto-dismiss errors or hide failed checks |
| Label hypotheses explicitly | Present ATT&CK/relations as attribution or proof |
| Keep modals keyboard-accessible | Ship focus traps or mouse-only modal close |

Reference: `google-labs-code/design.md` format direction (design tokens +
principles + a11y checks), adapted for the QuarScope product surfaces.
