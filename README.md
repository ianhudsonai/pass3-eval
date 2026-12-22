# pass3-eval

**Zero-dependency, provider-agnostic CLI and standalone Dark HTML Benchmark Report viewer for `pass^3` prompt and skill evaluations.**

Single-shot prompt evals lie. A prompt that passes once (`pass@1`) often leaks hype, drops formatting, or breaks constraints on the second or third run. `pass3-eval` enforces four strict gates in one local command:

1. **Strict `pass^k` (`3/3`) consistency:** A case passes only when **all `k` independent runs** score `0` hard fails and meet the check threshold.
2. **Deterministic hard-fail pre-checks:** Regex forbidden/required patterns, word/char/line budgets, and custom script hooks (`exit 0` = pass) catch mechanical defects before an LLM judge ever runs.
3. **Order-swapped blind judging:** Every trial is judged twice — Pass A `(baseline, candidate)` and Pass B `(candidate, baseline)`. **Any disagreement between Pass A and Pass B automatically resolves to `NO`**, eliminating position bias and logging exact swap agreement.
4. **Zero-regression ratchet + `sealed.txt` anti-overfit gate:** Candidate changes are rejected if **any single check drops below baseline**, and a `>15%` train-vs-sealed holdout drop triggers an explicit overfitting warning.

---

## 60-Second Quickstart (Zero API Keys Required)

Requires **Node.js 22+**. Zero external runtime dependencies.

```bash
npx pass3-eval init my-eval
cd my-eval && npx pass3-eval run --dry-run
npx pass3-eval report runs/<timestamp>/results.json --out report.html
```

Open `report.html` directly in any browser — it is a single self-contained offline file with zero external CDNs.

---

## Why `pass@1` Lies

| Metric | What It Measures | Failure Mode It Hides |
|---|---|---|
| `pass@1` | One lucky trial passed | Flaky prompts that fail 1 out of 3 production runs |
| Single-order LLM judge | Candidate evaluated in one fixed slot | Position bias (judges systematically favor Response A or B) |
| Average score only | Mean quality went up | Silent regression on one critical constraint masked by gains on another |
| Train-only tuning | Prompt improved on seen examples | Overfitting to training wording that collapses on unseen inputs |
| **`pass^3` + swap + ratchet + `sealed.txt`** | **3/3 consistency, order-invariant verdicts, 0 check drops, holdout parity** | **Catches flakiness, judge bias, silent regressions, and overfitting** |

---

## Verified Real-World Benchmarks

Full 12-case production runs (`9 train + 3 sealed`, `k=3` trials per case = `27` train runs + `9` sealed runs, `135` binary check evaluations per suite), alongside a compact 4-case interactive showcase slice (`3 train + 1 sealed, k=3`) in [`examples/real-world-benchmarks/`](examples/real-world-benchmarks/):

| Skill / Workflow | Train Runs (Base → Cand) | Sealed Holdout | Checks (Train) | Swap Agreement | Ratchet Verdict |
|---|---|---|---|---|---|
| `linkedin-writer` *(9 train + 3 sealed, k=3)* | `0/27 → 27/27` (`9/9` pass^3) | `9/9` (`3/3` pass^3) | `135/135` *(plain baseline 86/135)* | `100.0%` *(0/135 disagreements)* | **KEEP** *(rejected regressive r2, kept r3)* |
| `cold-dm-contract` *(9 train + 3 sealed, k=3)* | `7/27 → 27/27` (`9/9` pass^3) | `9/9` (`3/3` pass^3 · `45/45`) | `130/135` *(27/27 pass >=4/5, 0 hard fails)* | `98.5%` *(2/135 disagreements → NO)* | **KEEP** *(rejected regressive v2 & v3, kept v1)* |

Generate the standalone dark HTML showcase report locally (includes both the full 12-case production summary table above and the compact 4-case interactive diff drawer fixture):

```bash
npm run demo:report
```

---

## CLI Reference

### `pass3-eval init [dir]`

Scaffolds a complete runnable suite:

```text
my-eval/
├── pass3.config.json   # Suite settings, adapter, judge adapter, concurrency
├── baseline.txt        # Control system prompt
├── candidate.txt       # Candidate system prompt under test
├── checks.json         # Deterministic hard-fail rules + blind judge checks
├── rubric.md           # Scoring guidance passed to the blind judge
├── sealed.txt          # Holdout case IDs kept untouched during prompt tuning
└── cases/              # Real inputs (.md, .txt, or .json)
```

### `pass3-eval run`

```bash
pass3-eval run \
  --config pass3.config.json \
  --runs 3 \
  --concurrency 6 \
  --subset all \
  --baseline baseline.txt \
  --candidate candidate.txt
```

| Flag | Default | Description |
|---|---|---|
| `--config <path>` | `./pass3.config.json` | Path to suite config |
| `--runs <k>` | `3` | Independent trials per case (`pass^k`) |
| `--concurrency <n>` | `6` | Max parallel `(case, trial)` executions |
| `--subset <mode>` | `all` | Run `train`, `sealed`, or `all` cases |
| `--baseline <file>` | from config | Override baseline prompt file |
| `--candidate <file>` | from config | Override candidate prompt file |
| `--adapter <name>` | from config | `mock`, `command`, `openai-compat`, or `gemini` |
| `--judge-adapter <name>` | same as adapter | Independent adapter for order-swapped judging |
| `--dry-run` | `false` | Fast zero-API-key deterministic run |
| `--out <path>` | `runs/<ts>/results.json` | Explicit ledger output file |
| `--json` | `false` | Print machine-readable summary JSON to stdout |

### `pass3-eval report <results.json>`

```bash
pass3-eval report runs/20261222-160000/results.json --out report.html
```

Produces a self-contained Dark-Editorial HTML report featuring:
- Top KPI strip: `Train pass^3`, `Sealed Holdout pass^3`, `Swap Agreement %`, `Hard Fails Delta`, and `Ratchet Verdict (KEEP / REJECT)`
- Check-by-check inline SVG bar comparison highlighting any regressions in red
- Case-by-case expandable diff drawers with Trial 1/2/3 tabs, verbatim outputs, deterministic pre-check reasons, and order-swapped Pass A / Pass B citations

---

## Pluggable Adapters

Configure `adapter` and `judgeAdapter` in `pass3.config.json`:

### 1. Local CLI / Agent Command (`command`)

Works with any CLI that accepts stdin or argument templates (`{prompt}`, `{system}`, `{combined}`, `{model}`):

```json
{
  "adapter": {
    "type": "command",
    "command": "agy",
    "args": ["-p", "--model", "gemini-4-neon"],
    "model": "gemini-4-neon"
  }
}
```

Also works with `claude -p`, `ollama run`, or custom Python scripts:

```json
{
  "adapter": {
    "type": "command",
    "command": "claude",
    "args": ["-p"],
    "model": "claude-sonnet"
  }
}
```

```json
{
  "adapter": {
    "type": "command",
    "command": "python3",
    "args": ["./scripts/run_prompt.py", "--model", "{model}"],
    "model": "local-pipeline"
  }
}
```

### 2. OpenAI-Compatible HTTP (`openai-compat`)

Works with OpenAI, OpenRouter, Groq, Together, LiteLLM, vLLM, or local Ollama (`/v1`):

```json
{
  "adapter": {
    "type": "openai-compat",
    "baseUrl": "https://api.openai.com/v1",
    "model": "gpt-4o-mini",
    "apiKeyEnv": "OPENAI_API_KEY"
  }
}
```

### 3. Google AI Studio REST (`gemini`)

```json
{
  "adapter": {
    "type": "gemini",
    "model": "gemini-2.5-flash",
    "apiKeyEnv": "GEMINI_API_KEY"
  }
}
```

### 4. Deterministic Mock (`mock`)

Fast, zero-network adapter built for CI pipelines and 3-second local dry runs.

---

## Deterministic Pre-Checks (`checks.json`)

```json
{
  "passThreshold": "all",
  "deterministic": [
    {
      "id": "no_hype",
      "label": "No hype buzzwords",
      "type": "forbidden_regex",
      "severity": "hard_fail",
      "patterns": ["game-changing", "cutting-edge", "🚀"]
    },
    {
      "id": "has_metric",
      "label": "Includes numeric metric",
      "type": "required_regex",
      "severity": "check",
      "pattern": "\\d+(?:\\.\\d+)?\\s*(?:ms|s|%|x)"
    },
    {
      "id": "word_budget",
      "label": "Between 45 and 160 words",
      "type": "word_count",
      "severity": "hard_fail",
      "min": 45,
      "max": 160
    },
    {
      "id": "custom_linter",
      "label": "Custom validator script",
      "type": "script",
      "severity": "hard_fail",
      "command": "node",
      "args": ["./scripts/validate-output.mjs"]
    }
  ],
  "judge": [
    {
      "id": "concrete_proof",
      "label": "Cites verifiable evidence",
      "description": "Includes a specific real detail rather than generic claims."
    }
  ]
}
```

Supported deterministic check types: `forbidden_regex`, `required_regex`, `word_count`, `char_count`, `line_count`, and `script` (receives output on stdin; `exit 0` passes).

---

## Development & Tests

```bash
npm test
```

Runs the full built-in `node:test` suite covering deterministic checks, order-swapped disagreement rejection, `pass^k` scoring, strict zero-regression ratchets, `sealed.txt` anti-overfit warnings, HTTP/command/mock adapters, HTML report generation, and end-to-end CLI commands.

## License

MIT — [Ian Hudson Vieira](LICENSE)
