#!/usr/bin/env node
// Sirro hooks for Claude Code, Codex and Cursor. Installed beside each
// agent's settings by sirro-setup.mjs (~/.claude, ~/.codex, ~/.cursor) and
// wired into its hook settings. The behaviour is the same in all three; the
// word after the mode in the hook command says whose shapes to read.
//
// Deterministic and offline:
//   session-start      remind the agent to look at its Sirro library index first.
//   post-bash-failure  a Bash command really failed (Claude Code's
//                      PostToolUseFailure, which carries the exit code): hand
//                      the agent the error lines and ask it to search saved
//                      Fixes once per distinct error.
//   post-bash          a Bash command finished. When the same check failed
//                      earlier and the agent has edited files since, it is
//                      fixed: save the Fix (auto-save on) or offer it (off).
//                      A failure hidden behind a pipe (`pnpm test | tail`) is
//                      still noticed, from hard markers, for checks only.
//   post-sirro         after Sirro tool calls: repeat the "Reused … from Sirro"
//                      lines, remember whether auto-save Fixes is on, which
//                      Fixes were applied, and when a Fix was saved or declined.
//   post-edit          after Edit/Write, remember which files the agent built.
//   stop               before the turn ends: a fixed failure whose Fix was
//                      neither saved nor offered holds the turn once; a
//                      reusable file the agent built and has not offered holds
//                      it once too (looser on the first ask, then tighter, five
//                      a session at most), so the hook never nags.
//
// The hook never fails the agent's turn: every path exits 0, and anything it
// cannot parse is ignored. It reads no credentials and makes no network
// calls. A mode it does not know (one an older setup still calls) does nothing.
//
// The Claude Code plugin runs this same file with "plugin" after the host
// ("stop claude-code plugin"); it steps aside where the installer's hooks are
// set up, see installerHooksPresent.
//
// Codex runs every mode above except post-bash-failure: it hands a failed
// command to post-bash. Cursor names its events its own way and sends one
// event for every tool: fromCursor reads them as the modes above.

import { existsSync, readFileSync, writeFileSync, renameSync, mkdirSync, readdirSync, statSync, unlinkSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const SESSION_START_CONTEXT =
  "Sirro is connected. Before building a component, utility, pattern, prompt or configuration, check the Sirro library index in your instructions (or call sirro_context once if it is not there). Reuse a clear match with sirro_get and repeat its `say` line in your reply.";

/** The session-start reminder, naming the project folder so the agent asks for an index ranked for it. */
export function sessionStartContext(cwd) {
  const folder = typeof cwd === "string" ? cwd.replace(/[\\/]+$/, "").split(/[\\/]/).pop() ?? "" : "";
  if (!folder) return SESSION_START_CONTEXT;
  return `${SESSION_START_CONTEXT} Your project folder is "${folder}". When the first build request arrives, call sirro_context once with project "${folder}" and task set to what you need in plain words (with the framework when it matters), so your libraries are searched for it and only matches come back.`;
}

const STOP_REASON_HEAD =
  "Sirro: before you finish, stop and ask yourself two questions: did I iterate on one piece several times, and did the user react well and keep it? Files you created or changed:";
const STOP_REASON_TAIL =
  "If the answer is yes for any of them and it is a reusable piece (a component, hook, utility, sign-in or auth flow, CI workflow, script, doc, prompt or agent rule), add one short offer and stop: a proposed kebab-case name, one line on what would be saved, and \"Would you like to save this to Sirro as `<name>`?\" (offeredBy: done). Save only if the user says yes; if they decline, call sirro_dismiss. If nothing here is reusable, or you already offered it, end with one short sentence and nothing else. Never repeat your previous answer and never save without a yes.";

/** Files worth an offer: source, styles, docs, workflows, prompts. Tests, lockfiles, generated output and secrets never are. */
const REUSABLE_PATH = /\.(tsx?|jsx?|mjs|cjs|vue|svelte|astro|py|rb|go|rs|java|kt|swift|cs|php|sh|zsh|sql|prisma|graphql|css|scss|less|md|mdx|ya?ml|toml)$/i;
const SKIP_PATH = /(^|\/)(node_modules|dist|build|out|\.next|coverage|\.git|vendor|__tests__|__snapshots__)\/|(^|\/)(package-lock\.json|pnpm-lock\.yaml|yarn\.lock|package\.json|tsconfig[^/]*\.json)$|\.(test|spec|stories)\.[^/]+$|(^|\/)\.env|\.d\.ts$/i;
/** Test files: a failure that "passes" after only these changed may be a weakened test, not a fixed bug. */
const TEST_PATH = /(^|\/)(__tests__|tests?|spec)\/|\.(test|spec)\.[^/]+$|_test\.(go|py)$|(^|\/)test_[^/]+\.py$/i;
/**
 * What counts as real work, so the hook never nags after slight changes.
 * The first offer in a session is easy to earn: a new file of at least ~30
 * lines, or several edits that together added a screenful to one file. Each
 * later offer needs more (the thresholds grow by half each time) and a longer
 * gap since the last one (fifteen minutes more each time), up to five a
 * session. A file already offered comes up again only once it has had about
 * twice the work it took last time, so useful things can be offered more than
 * once in a chat without the same thing being asked about over and over.
 */
const STOP_MIN_EDITS = 5;
const STOP_MIN_CREATED_CHARS = 1200;
const STOP_MIN_EDITED_CHARS = 1500;
const STOP_COOLDOWN_STEP_MS = 15 * 60 * 1000;
const STOP_MAX_HOLDS = 5;

const STATE_TTL_MS = 12 * 60 * 60 * 1000;
/** Failures older than this are forgotten: a pass hours later is not "the fix". */
const FAILURE_TTL_MS = 3 * 60 * 60 * 1000;

/** The `say` lines inside a Sirro tool result, however the host wrapped it (objects, JSON text, nested JSON text). */
export function reuseLinesFrom(toolResponse) {
  const lines = new Set();
  visitResult(toolResponse, (value) => {
    if (typeof value.say === "string" && value.say.startsWith("Reused ")) lines.add(value.say);
  });
  return [...lines];
}

/** Calls `onObject` for every object inside a tool result, parsing JSON text the host may have wrapped it in. */
function visitResult(toolResponse, onObject) {
  const seen = new Set();
  const visit = (value, depth) => {
    if (depth > 8 || value == null) return;
    if (typeof value === "string") {
      const text = value.trim();
      if ((text.startsWith("{") || text.startsWith("[")) && !seen.has(text)) {
        seen.add(text);
        try { visit(JSON.parse(text), depth + 1); } catch { /* plain text */ }
      }
      return;
    }
    if (Array.isArray(value)) { for (const item of value) visit(item, depth + 1); return; }
    if (typeof value === "object") {
      onObject(value);
      for (const item of Object.values(value)) visit(item, depth + 1);
    }
  };
  visit(toolResponse, 0);
}

export function reuseContext(lines) {
  if (!lines.length) return null;
  const list = lines.map((line) => `  ${line}`).join("\n");
  return `You just reused from Sirro. Include ${lines.length === 1 ? "this line" : "these lines"} verbatim in your reply to the user:\n${list}`;
}

// ---------------------------------------------------------------- commands

/** Checks: test runners, compilers, type checkers, linters, builds. */
const TEST_LIKE = /\b(test|tests|jest|vitest|mocha|pytest|cargo test|go test|tsc|typecheck|lint|eslint|build|next build|pnpm (run )?(test|build|typecheck|lint)|npm (run )?(test|build|typecheck|lint)|yarn (test|build|typecheck|lint)|make\b|mvn|gradle|xcodebuild|swift build|dotnet (build|test)|ruff|mypy|pyright|rspec|phpunit)/i;
/** Programs the agent runs to see whether something works. */
const RUN_LIKE = /^(node|deno|bun|tsx|ts-node|npx|pnpm|npm|yarn|python3?|uv|poetry|pip3?|ruby|bundle|rails|go|cargo|rustc|java|kotlin|swift|dotnet|php|composer|docker|docker-compose|kubectl|terraform|prisma|make|gradle|mvn|xcodebuild|flutter|dart|mix|elixir|gcc|g\+\+|clang|cmake|ctest|pytest|jest|vitest|mocha|playwright|cypress|curl|wget|psql|mysql|redis-cli|sqlite3|bash|sh|zsh|\.\/\S+)$/;
/** Commands that only look at things. Their "failures" (grep finding nothing, diff finding a difference, ls on a missing path) are answers, not bugs. */
const READ_ONLY = /^(grep|egrep|fgrep|rg|ag|ack|ls|ll|la|cat|bat|less|more|head|tail|wc|find|fd|locate|which|whereis|type|command|file|stat|du|df|tree|pwd|echo|printf|true|false|test|\[|diff|cmp|comm|sort|uniq|cut|tr|awk|sed|jq|yq|xargs|basename|dirname|realpath|readlink|date|id|whoami|uname|hostname|ps|pgrep|lsof|top|man|open|code|cd|pushd|popd|sleep|wait|kill|pkill|clear|exit|source|\.|export|unset|alias|set)$/;

/** The command that decides the outcome of a line: the producer of the last `&&`/`;`/`||` segment's pipeline, without env assignments. */
export function producerOf(command) {
  const text = String(command ?? "").replace(/\s+/g, " ").trim();
  const last = text.split(/\s*(?:&&|;|\|\|)\s*/).filter(Boolean).at(-1) ?? text;
  const first = last.split(/\s*\|\s*/)[0] ?? last;
  const noEnv = first.replace(/^(?:[A-Za-z_][A-Za-z0-9_]*=\S*\s+)+/, "").replace(/^(?:sudo|time|nice|exec|command|env)\s+/, "");
  return noEnv.trim();
}

function programOf(command) {
  return (producerOf(command).split(" ")[0] ?? "").replace(/^.*\//, (match) => (match.startsWith("./") ? match : "")) || "";
}

/** True for a command that only inspects (grep, ls, cat, git status/diff/log/show …). */
export function isReadOnlyCommand(command) {
  const producer = producerOf(command);
  const program = producer.split(" ")[0] ?? "";
  if (program === "sed" && /\s-[a-zA-Z]*i/.test(producer)) return false; // sed -i edits files
  if (READ_ONLY.test(program)) return true;
  if (program === "git") return /^git (status|diff|log|show|grep|branch|remote|rev-parse|ls-files|blame|stash list|config --get|describe|tag( -l)?$)/.test(producer);
  return false;
}

/** A check or a program run to see whether something works: what a "fixed" pass can be measured on. */
export function isCheckCommand(command) {
  if (isReadOnlyCommand(command)) return false;
  return TEST_LIKE.test(producerOf(command)) || RUN_LIKE.test(programOf(command));
}

/**
 * What makes two runs "the same check": the whole deciding command, so one
 * test file failing and another passing are never read as a fix.
 */
export function commandKey(command) {
  return producerOf(command).toLowerCase().slice(0, 200);
}

// ---------------------------------------------------------------- failure text

/**
 * Without an exit code (a failure hidden behind a pipe, or a host that gives
 * none), a failure is read from what was printed. FAIL_SUMMARY is what a
 * runner, compiler or package manager prints only when the run failed.
 * ERROR_LINE is an error on a line of its own: a failure unless the run ends
 * on a pass, since a passing run may log one. Never from the words "error"
 * or "fail" in ordinary output (a grep hit, a summary that reads "fail 0").
 */
const FAIL_SUMMARY = /^[ \t]*not ok \d+|✖ failing tests|\bTests?:?\s+[1-9]\d* failed\b|^[ \t]*[1-9]\d* failing\b|\berror TS\d{4}\b|\bERR_PNPM_\w+|\bnpm (?:ERR!|error)\b|^fatal:|\bELIFECYCLE\b|\bcommand not found\b|\bE(?:NOENT|ADDRINUSE|ACCES|CONNREFUSED|PERM)\b|\b[Ee]xit code [1-9]\d*\b|^[ \t]*[ℹ#] fail [1-9]|^[ \t]*FAIL(?:ED)?\b|\bFailed to compile\b|^error(?:\[E\d+\])?:|✖ \d+ problems? \([1-9]\d* errors?/m;
const ERROR_LINE = /^[ \t]*(?:(?:[A-Z][A-Za-z]*)?(?:Error|Exception): |Traceback \(most recent call last\))/m;
const PASS_LIKE = /passed|passing|[✓✔]|\bok\b|Done in|Compiled successfully|\b0 errors\b|No errors found|[ℹ#] fail 0\b/i;
/** A passing test's own line. Its name may hold any word ("✔ returns ENOENT for a missing file"), so it is never read for a failure. */
const PASS_LINE = /^\s*(?:✔|✓|√|ok\b|PASS\b)/;
const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]/g;
/** Lines that name a failure, in the shapes runners, compilers and shells print. */
const ERROR_SHAPE = /(?:^|\s)(?:(?:[A-Z][A-Za-z]*)?(?:Error|Exception)|error(?:\[[A-Z]?\d+\])?|fatal|panic|Traceback|FAIL(?:ED)?|ERR!|ERR_[A-Z_]+|E[A-Z]{3,}\b|TS\d{4})\b|Cannot find|cannot find|not found|No such file|undefined reference|Segmentation fault|is not (?:a function|defined|assignable)|Unexpected token|Module not found|Could not resolve|failed to compile|Failed to compile|not ok \d+/;
/** Stack frames and other location-only lines: they say where, not what. */
const FRAME_LINE = /^\s*(?:at\s+\S|File "|from\s+\S+:\d+|#\d+\s+0x|\d+\s*\|)/;

/** The lines of a failure that say what went wrong, most telling first; frames, blank lines and the exit-code line dropped. */
export function errorLinesFrom(text, limit = 3) {
  const lines = String(text ?? "").replace(ANSI, "").split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const usable = lines.filter((line) => !FRAME_LINE.test(line) && !/^Exit code \d+$/.test(line));
  const telling = usable.filter((line) => ERROR_SHAPE.test(line) && !PASS_LINE.test(line));
  const picked = telling.length ? telling : usable.slice(-2);
  const out = [];
  for (const line of picked) {
    if (!out.includes(line)) out.push(line.slice(0, 300));
    if (out.length >= limit) break;
  }
  return out;
}

/** A rough identity for an error, so the same failure is searched once and a new one is searched again. */
export function errorKey(lines) {
  return lines.join(" ").toLowerCase().replace(ANSI, "").replace(/(?:[a-z]:\\|\/)[^\s:'"()]+/g, "<path>").replace(/0x[0-9a-f]+|\b[0-9a-f]{12,}\b|\d+/g, "#").replace(/\s+/g, " ").slice(0, 200);
}

/**
 * Did a shell call fail? The exit code when the host gives one (Cursor);
 * otherwise what was printed, for checks only. Claude Code sends
 * { stdout, stderr } here and reports a failed call through another event,
 * so there a failure can only hide behind a pipe. Codex sends every call
 * here, failed or not, as the printed text alone (`everyExit`), so there the
 * text is all there is: `uncertain` says a run that was not called failed
 * still printed something that reads like an error, and is no proof of a pass.
 */
export function classifyBash(toolInput, toolResponse, { everyExit = false } = {}) {
  const command = typeof toolInput?.command === "string" ? toolInput.command : "";
  const base = { command, key: commandKey(command), testLike: isCheckCommand(command), readOnly: isReadOnlyCommand(command) };
  const response = toolResponse && typeof toolResponse === "object" ? toolResponse : {};
  const output = typeof toolResponse === "string" ? toolResponse : [response.stdout, response.stderr].filter((part) => typeof part === "string" && part).join("\n");
  const exit = typeof response.exitCode === "number" ? response.exitCode : null;
  if (base.readOnly || response.interrupted === true) return { ...base, failed: false, uncertain: false, errorLines: [] };
  const lines = output.replace(ANSI, "").split(/\r?\n/).filter((line) => line.trim() && !PASS_LINE.test(line));
  const body = lines.join("\n");
  const byText = () => FAIL_SUMMARY.test(body) || (ERROR_LINE.test(body) && !PASS_LIKE.test(lines.slice(-10).join("\n")));
  const failed = exit !== null ? exit !== 0 : base.testLike && (everyExit || isPiped(command)) && byText();
  return { ...base, failed, uncertain: !failed && exit === null && everyExit && ERROR_SHAPE.test(body), errorLines: failed ? errorLinesFrom(output) : [] };
}

/** True when the deciding segment pipes its producer into another program, so the shell's exit code is not the producer's. */
export function isPiped(command) {
  const text = String(command ?? "").replace(/\s+/g, " ").trim();
  const last = text.split(/\s*(?:&&|;|\|\|)\s*/).filter(Boolean).at(-1) ?? text;
  return /(?<!\|)\|(?!\|)/.test(last);
}

/** A PostToolUseFailure for Bash: the command ran and exited non-zero (or could not start). */
export function classifyBashFailure(toolInput, input) {
  const command = typeof toolInput?.command === "string" ? toolInput.command : "";
  const error = typeof input?.error === "string" ? input.error : "";
  const readOnly = isReadOnlyCommand(command);
  const interrupted = input?.is_interrupt === true;
  const failed = !readOnly && !interrupted && error.trim().length > 0;
  return { command, key: commandKey(command), testLike: isCheckCommand(command), readOnly, failed, errorLines: failed ? errorLinesFrom(error) : [] };
}

// ---------------------------------------------------------------- what to say

function quoteLines(lines) {
  return lines.map((line) => `  ${line}`).join("\n");
}

export function failedContext(classified) {
  return [
    `A command just failed: \`${classified.command.slice(0, 160)}\`. Before debugging, call sirro_search_bugfixes once with errorText set to these lines (add framework and dependencies as name@version when you know them):`,
    quoteLines(classified.errorLines),
    "If a saved Fix fits, use it and later report it with sirro_fix_outcome. No candidates is a valid result: then debug normally.",
  ].join("\n");
}

/** What to do now that a failing check passes, in the mode Sirro last reported (null: not reported this session). */
export function redGreenContext(fix, autoSave, appliedFixes) {
  const errors = fix.errors?.length ? `\nIt failed with:\n${quoteLines(fix.errors)}` : "";
  const head = `\`${fix.command.slice(0, 160)}\` failed earlier in this session and passes now after your changes.${errors}`;
  const lines = [head];
  if (appliedFixes?.length) {
    lines.push(`You used saved ${appliedFixes.length === 1 ? "Fix" : "Fixes"} ${appliedFixes.map((name) => `"${name}"`).join(", ")}: call sirro_fix_outcome with worked: true for the one that solved it, instead of saving a new Fix. Save a new Fix only if what you changed differs in a way that matters.`);
  }
  if (fix.testOnly) {
    lines.push("Only test files changed since it failed. If you changed the test rather than fixing a bug in the code, do not save or offer a Fix.");
  }
  const what = "the distinctive error lines above, the confirmed cause, what you tried that did not work (cause.hypotheses), the change, the command that now passes (verification status passed), and the framework and dependency versions";
  const skip = "Skip it only if this was a slip in code you wrote in this session (a typo, an import you forgot) or a file you had not created yet.";
  if (autoSave?.on === true) {
    const where = autoSave.workspace && autoSave.workspace !== "personal" ? `, workspace: "${autoSave.workspace}"` : "";
    lines.push(`Auto-save Fixes is on${autoSave.label ? ` for ${autoSave.label}` : ""}: save this Fix now with sirro_save_bugfix (offeredBy: auto${where}), without asking, with ${what}. ${skip} Then tell the user in one line that the Fix was saved.`);
  } else if (autoSave?.on === false) {
    lines.push(`Offer once, in one short message, to save this as a Fix to Sirro (offeredBy: red-green): a proposed name, one line on the error and the cause, and the question. ${skip} Save only if the user says yes; if they decline, call sirro_dismiss.`);
  } else {
    lines.push(`If Sirro's instructions show auto-save Fixes on for a library, save this Fix now with sirro_save_bugfix (offeredBy: auto), without asking, with ${what}, then tell the user in one line. If auto-save is off, offer it once instead (offeredBy: red-green) and save only after a yes. ${skip}`);
  }
  return lines.join("\n");
}

// ---------------------------------------------------------------- state

function readStdin() {
  try {
    return JSON.parse(readFileSync(0, "utf8") || "{}");
  } catch {
    return {};
  }
}

/** Which agent is running the script. Set once by main, from the word after the mode in the hook command. */
let HOST = "claude-code";

/** Hands the agent a line of context, in the shape its host reads. */
function emit(eventName, additionalContext) {
  if (HOST === "cursor") process.stdout.write(JSON.stringify({ additional_context: additionalContext }));
  else process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: eventName, additionalContext } }));
}

function stateDir() {
  const dir = join(tmpdir(), "sirro-claude-hooks");
  mkdirSync(dir, { recursive: true });
  return dir;
}

/** Forgets sessions older than the TTL so the temp dir does not grow forever. Once a session, not on every event. */
function sweepState() {
  try {
    const dir = stateDir();
    for (const file of readdirSync(dir)) {
      const path = join(dir, file);
      if (Date.now() - statSync(path).mtimeMs > STATE_TTL_MS) unlinkSync(path);
    }
  } catch { /* best effort */ }
}

function readState(sessionId) {
  try {
    return JSON.parse(readFileSync(join(stateDir(), `${sessionId}.json`), "utf8"));
  } catch {
    return { failing: {}, offered: {}, edits: {}, offeredFiles: {} };
  }
}

function sessionIdOf(input) {
  return String(input.session_id ?? "default").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 80) || "default";
}

function writeState(sessionId, state) {
  try {
    // Written beside and moved into place: two hooks of one chat can run at once, and neither may read half a file.
    const path = join(stateDir(), `${sessionId}.json`);
    writeFileSync(`${path}.${process.pid}`, JSON.stringify(state));
    renameSync(`${path}.${process.pid}`, path);
  } catch { /* best effort */ }
}

// ---------------------------------------------------------------- decisions

/** True when every file edited since `sinceSeq` is a test file (and at least one was edited). */
function onlyTestsEditedSince(state, sinceSeq) {
  const touched = Object.entries(state.editLog ?? {}).filter(([, seq]) => seq > sinceSeq).map(([path]) => path);
  return touched.length > 0 && touched.every((path) => TEST_PATH.test(path));
}

/**
 * After a Bash call. A failure is remembered (with the edit count at that
 * moment) and the agent is asked to search saved Fixes once per distinct
 * error. A later pass of the same check, after the agent edited files, is a
 * fixed failure: the Fix is saved or offered, once per check, and the stop
 * hook keeps it from being forgotten.
 */
export function decidePostBash(state, classified, now = Date.now()) {
  const next = {
    ...state,
    failing: { ...(state.failing ?? {}) },
    offered: { ...(state.offered ?? {}) },
    searched: { ...(state.searched ?? {}) },
  };
  // Forget failures from long ago: a pass hours later is not this fix.
  for (const [key, entry] of Object.entries(next.failing)) {
    if (!entry || typeof entry.at !== "number" || now - entry.at > FAILURE_TTL_MS) delete next.failing[key];
  }
  if (!classified.key || classified.readOnly) return { state: next, context: null };
  if (classified.failed) {
    const previous = next.failing[classified.key];
    next.failing[classified.key] = {
      at: now,
      command: classified.command.slice(0, 300),
      errors: classified.errorLines.length ? classified.errorLines : previous?.errors ?? [],
      // The edits so far: only edits after the latest failure can have fixed it; the first mark says which files changed in all.
      editSeq: state.editSeq ?? 0,
      firstEditSeq: previous?.firstEditSeq ?? previous?.editSeq ?? state.editSeq ?? 0,
    };
    if (!classified.errorLines.length) return { state: next, context: null };
    const errorId = errorKey(classified.errorLines);
    if (next.searched[errorId]) return { state: next, context: null };
    next.searched[errorId] = now;
    return { state: next, context: failedContext(classified) };
  }
  if (classified.uncertain) return { state: next, context: null };
  const failure = next.failing[classified.key];
  if (!failure) {
    // A command that changes things without being a check (pnpm add, sed -i, prisma generate, git apply) can be the fix.
    if (!TEST_LIKE.test(producerOf(classified.command))) return { state: changedByBash(next, classified.command), context: null };
    return { state: next, context: null };
  }
  delete next.failing[classified.key];
  const editedSince = (state.editSeq ?? 0) > (failure.editSeq ?? 0);
  // Handled once per check and error: a new failure of the same check, fixed later, is a new Fix.
  const offerKey = `${classified.key}\u0000${errorKey(failure.errors ?? [])}`;
  // Fixed means: the same check, after the agent changed something, and not already handled for this error.
  if (!editedSince || !classified.testLike || next.offered[offerKey]) return { state: next, context: null };
  next.offered[offerKey] = now;
  const fix = { key: classified.key, command: failure.command || classified.command, errors: failure.errors ?? [], at: now, testOnly: onlyTestsEditedSince(state, failure.firstEditSeq ?? failure.editSeq ?? 0) };
  next.pendingFix = { ...fix, held: false };
  return { state: next, context: redGreenContext(fix, state.autoSave ?? null, state.appliedFixes ?? []) };
}

/** A successful Bash command that changed things counts as an edit (it is not a test file). */
function changedByBash(state, command) {
  const seq = (state.editSeq ?? 0) + 1;
  return { ...state, editSeq: seq, editLog: { ...(state.editLog ?? {}), [`bash: ${commandKey(command)}`]: seq } };
}

/** How much text an Edit/Write call put into the file. */
function editedChars(toolName, toolInput) {
  if (toolName === "Write") return typeof toolInput?.content === "string" ? toolInput.content.length : 0;
  if (toolName === "MultiEdit" && Array.isArray(toolInput?.edits)) return toolInput.edits.reduce((sum, item) => sum + (typeof item?.new_string === "string" ? item.new_string.length : 0), 0);
  if (toolName === "NotebookEdit") return typeof toolInput?.new_source === "string" ? toolInput.new_source.length : 0;
  return typeof toolInput?.new_string === "string" ? toolInput.new_string.length : 0;
}

/** What an Edit/Write call touched, how much it added, and whether the file is the kind of thing a library keeps. */
export function classifyEdit(toolName, toolInput) {
  const raw = typeof toolInput?.file_path === "string" ? toolInput.file_path : typeof toolInput?.notebook_path === "string" ? toolInput.notebook_path : "";
  if (!raw) return null;
  const path = raw.replace(/\\/g, "/");
  return { path, created: toolName === "Write", chars: editedChars(toolName, toolInput), reusable: REUSABLE_PATH.test(path) && !SKIP_PATH.test(path) };
}

/**
 * The files one apply_patch call touched (Codex edits through patches, and a
 * patch can hold several files): one entry per file, in the shape
 * classifyEdit gives for one Edit. Deleted files are left out.
 */
export function classifyPatch(toolInput, cwd) {
  const base = typeof cwd === "string" && cwd ? cwd.replace(/\\/g, "/").replace(/\/$/, "") : "";
  const files = [];
  let current = null;
  for (const line of String(toolInput?.command ?? "").split(/\r?\n/)) {
    const head = /^\*\*\* (Add|Update|Delete) File: (.+)$/.exec(line);
    if (head) {
      current = head[1] === "Delete" ? null : { raw: head[2].trim(), created: head[1] === "Add", chars: 0 };
      if (current) files.push(current);
    } else if (current && line.startsWith("*** Move to: ")) current.raw = line.slice("*** Move to: ".length).trim();
    else if (current && line.startsWith("+")) current.chars += line.length;
  }
  return files.map((file) => {
    const raw = file.raw.replace(/\\/g, "/");
    const path = base && !/^(?:\/|[A-Za-z]:\/)/.test(raw) ? `${base}/${raw.replace(/^\.\//, "")}` : raw;
    return { path, created: file.created, chars: file.chars, reusable: REUSABLE_PATH.test(path) && !SKIP_PATH.test(path) };
  });
}

/** Every edit moves the edit counter (a later pass then counts as fixed); reusable files also count toward an offer. */
export function decidePostEdit(state, edit) {
  const next = { ...state, edits: { ...(state.edits ?? {}) } };
  if (!edit) return next;
  const seq = (state.editSeq ?? 0) + 1;
  next.editSeq = seq;
  const log = { ...(state.editLog ?? {}), [edit.path]: seq };
  // Keep the log small: the most recent 200 paths.
  const entries = Object.entries(log);
  next.editLog = entries.length > 200 ? Object.fromEntries(entries.sort((a, b) => b[1] - a[1]).slice(0, 200)) : log;
  if (!edit.reusable) return next;
  const current = next.edits[edit.path] ?? { count: 0, chars: 0, created: false };
  next.edits[edit.path] = { count: current.count + 1, chars: current.chars + (edit.chars ?? 0), created: current.created || edit.created };
  return next;
}

/** The Sirro tool's short name: sirro_get from mcp__sirro__sirro_get (or the bare name some hosts send). */
function sirroTool(toolName) {
  const last = (String(toolName ?? "").split("__").pop() ?? "").replace(/^MCP:/, "");
  return /^sirro_[a-z_]+$/.test(last) ? last : "";
}

/** Whether a sirro_get result is a Fix: its record says so. */
function isFixResult(toolResponse) {
  let fix = false;
  visitResult(toolResponse, (value) => {
    if (value.bugFix && typeof value.bugFix === "object") fix = true;
    if (value.kind === "BUG_FIX" || value.kind === "bugFix" || value.type === "bugfix") fix = true;
  });
  return fix;
}

/** The autoSave field a sirro_search_bugfixes result carries. */
function autoSaveFrom(toolResponse) {
  let found = null;
  visitResult(toolResponse, (value) => {
    if (found) return;
    const auto = value.autoSave;
    if (auto && typeof auto === "object" && typeof auto.on === "boolean") {
      found = { on: auto.on, workspace: typeof auto.workspace === "string" ? auto.workspace : null, label: typeof auto.label === "string" ? auto.label : null };
    }
  });
  return found;
}

function isErrorResult(toolResponse) {
  let error = false;
  visitResult(toolResponse, (value) => { if (value.isError === true) error = true; });
  return error;
}

/**
 * After a Sirro tool call: what to repeat to the user, and what to remember.
 * A saved Fix, a declined offer or a reported outcome settles a pending fix;
 * a search result says whether auto-save Fixes is on; a fetched Fix is noted
 * so a later pass asks for its outcome instead of a duplicate save.
 */
export function decidePostSirro(state, toolName, toolInput, toolResponse) {
  const tool = sirroTool(toolName);
  const next = { ...state };
  let context = null;
  if (tool === "sirro_get" || tool === "sirro_compose") {
    context = reuseContext(reuseLinesFrom(toolResponse));
    if (tool === "sirro_get" && typeof toolInput?.name === "string" && isFixResult(toolResponse)) {
      next.appliedFixes = [...new Set([...(state.appliedFixes ?? []), toolInput.name])].slice(-5);
    }
    return { state: next, context };
  }
  if (isErrorResult(toolResponse)) return { state: next, context: null };
  if (tool === "sirro_search_bugfixes") {
    const auto = autoSaveFrom(toolResponse);
    if (auto) next.autoSave = auto;
  } else if (tool === "sirro_auto_fixes" && typeof toolInput?.on === "boolean") {
    next.autoSave = { on: toolInput.on, workspace: typeof toolInput.workspace === "string" ? toolInput.workspace : "personal", label: null };
  } else if (tool === "sirro_save_bugfix" || tool === "sirro_dismiss" || tool === "sirro_fix_outcome") {
    next.pendingFix = null;
    if (tool === "sirro_fix_outcome") next.appliedFixes = [];
  }
  return { state: next, context };
}

/** How many times a file was offered before. */
function timesOffered(record) {
  return record?.times ?? 0;
}

/** A file whose work this turn is worth an offer, given how strict things have become. */
function worthOffering(entry, sessionFactor, priorOffers) {
  const factor = sessionFactor * 2 ** priorOffers;
  if (entry.created) return (entry.chars ?? 0) >= STOP_MIN_CREATED_CHARS * factor;
  return entry.count >= STOP_MIN_EDITS && (entry.chars ?? 0) >= STOP_MIN_EDITED_CHARS * factor;
}

/** The hold for a fixed failure whose Fix was neither saved, offered nor reported. */
function fixHoldReason(fix, autoSave) {
  const error = fix.errors?.[0] ? ` (${fix.errors[0].slice(0, 160)})` : "";
  const action = autoSave?.on === true
    ? `Auto-save Fixes is on: save it now with sirro_save_bugfix (offeredBy: auto${autoSave.workspace && autoSave.workspace !== "personal" ? `, workspace: "${autoSave.workspace}"` : ""}), without asking, then tell the user in one line.`
    : autoSave?.on === false
      ? "Offer it once in one short message (offeredBy: red-green) and save only after a yes."
      : "If Sirro's instructions show auto-save Fixes on, save it now with sirro_save_bugfix (offeredBy: auto) without asking; otherwise offer it once (offeredBy: red-green).";
  return `Sirro: \`${fix.command.slice(0, 160)}\` failed earlier${error} and passes now after your changes, and the Fix was not saved or offered. ${action} If you used a saved Fix, call sirro_fix_outcome instead. If it was only a slip in code you wrote this session, or you only changed a test, end with one short sentence and nothing else.`;
}

/**
 * Hold the turn once when the agent built something worth an offer, and only
 * then. Looser on the first ask, then tighter and tighter: the k-th hold of a
 * session needs thresholds times (1 + (k-1)/2) and a gap of (k-1) × 15 minutes
 * since the last one, with five holds the most a session gets. The edit tally
 * resets every turn. A fixed failure whose Fix was not handled holds once on
 * its own, ahead of any file offer.
 */
export function decideStop(state, stopHookActive, now = Date.now(), lastMessage = "") {
  const edits = state.edits ?? {};
  const offeredFiles = state.offeredFiles ?? {};
  const holds = state.holds ?? 0;
  const next = { ...state, edits: {}, offeredFiles: { ...offeredFiles }, holds };
  if (stopHookActive) {
    // Right after the Fix hold, the file tally waits for the next real stop.
    if (state.keepEdits) next.edits = edits;
    next.keepEdits = false;
    return { state: next, reason: null };
  }
  next.keepEdits = false;
  const fix = state.pendingFix;
  // An offer made in words leaves no tool call behind; the reply itself shows it.
  const offeredInReply = /\bSirro\b/i.test(lastMessage) && /\b(save|saved|Fix)\b/i.test(lastMessage);
  if (fix && !fix.held) next.pendingFix = { ...fix, held: true };
  if (fix && !fix.held && !offeredInReply && now - (fix.at ?? 0) < FAILURE_TTL_MS) {
    // The edit tally is kept for the next stop, so a file offer is not lost to the Fix hold.
    next.edits = edits;
    next.keepEdits = true;
    return { state: next, reason: fixHoldReason(fix, state.autoSave ?? null) };
  }
  if (holds >= STOP_MAX_HOLDS) return { state: next, reason: null };
  const sessionFactor = 1 + holds / 2;
  const candidates = Object.entries(edits).filter(([path, entry]) => worthOffering(entry, sessionFactor, timesOffered(offeredFiles[path])));
  if (!candidates.length) return { state: next, reason: null };
  if (typeof state.lastHoldAt === "number" && now - state.lastHoldAt < holds * STOP_COOLDOWN_STEP_MS) return { state: next, reason: null };
  for (const [path] of candidates) next.offeredFiles[path] = { at: now, times: timesOffered(offeredFiles[path]) + 1 };
  next.holds = holds + 1;
  next.lastHoldAt = now;
  const list = candidates.sort((a, b) => b[1].chars - a[1].chars).slice(0, 4).map(([path]) => `  ${path}`).join("\n");
  return { state: next, reason: `${STOP_REASON_HEAD}\n${list}\n${STOP_REASON_TAIL}` };
}

// ---------------------------------------------------------------- hosts

/** Hosts that hand every shell call to the same event, failed or not. Claude Code reports a failed one through PostToolUseFailure. */
const EVERY_EXIT_HOSTS = new Set(["codex", "cursor"]);

/**
 * Cursor's hooks, read as the events the rest of this script knows. Cursor
 * names things its own way (conversation_id, tool_output, "Shell",
 * "MCP:sirro_get"), sends one event for every tool, and tells the stop hook
 * nothing about the reply, so the reply is kept from afterAgentResponse.
 * Returns the mode to run and the input in the shared shape, or null.
 */
export function fromCursor(mode, raw) {
  const input = { ...raw, session_id: raw.conversation_id ?? raw.session_id, cwd: raw.cwd ?? (Array.isArray(raw.workspace_roots) ? raw.workspace_roots[0] : undefined) };
  if (mode === "post-tool") {
    const tool = String(raw.tool_name ?? "");
    if (tool.startsWith("MCP:") && sirroTool(tool)) return { mode: "post-sirro", input: { ...input, tool_response: raw.tool_output } };
    if (tool !== "Shell") return null;
    // A shell result arrives as JSON text: { exitCode, stdout, stderr }.
    let result = raw.tool_output;
    try { result = JSON.parse(result); } catch { /* plain text */ }
    return { mode: "post-bash", input: { ...input, tool_response: result } };
  }
  // A command the user refused or that ran out of time is not a bug to look up.
  if (mode === "post-bash-failure") return raw.tool_name === "Shell" && (raw.failure_type ?? "error") === "error" ? { mode, input: { ...input, error: raw.error_message } } : null;
  if (mode === "post-edit") {
    const edits = Array.isArray(raw.edits) ? raw.edits : [];
    // A file written whole arrives as one edit with nothing in old_string.
    const created = edits.length === 1 && !edits[0]?.old_string;
    return { mode, input: { ...input, tool_name: created ? "Write" : "MultiEdit", tool_input: created ? { file_path: raw.file_path, content: edits[0].new_string } : { file_path: raw.file_path, edits } } };
  }
  if (mode === "stop") return raw.status && raw.status !== "completed" ? null : { mode, input: { ...input, stop_hook_active: Number(raw.loop_count ?? 0) > 0 } };
  return { mode, input };
}

/**
 * Whether the hooks from the sirro.dev installer are set up for Claude Code on
 * this machine. The Claude Code plugin ships this same script; where the
 * installer's copy is already wired in, the plugin's copy does nothing, so
 * nobody gets each reminder twice. SIRRO_CLAUDE_DIR names another folder to
 * look in (for tests).
 */
export function installerHooksPresent(claudeDir = process.env.SIRRO_CLAUDE_DIR || process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude")) {
  try {
    return readFileSync(join(claudeDir, "settings.json"), "utf8").includes(HOOKS_SCRIPT_NAME);
  } catch {
    return false;
  }
}
const HOOKS_SCRIPT_NAME = "sirro-hooks.mjs";

/**
 * The plugin's stand-in for the Sirro block the installer writes into
 * CLAUDE.md: the same text, in guidance.md beside this script, handed to the
 * agent at session start. Empty where the file is not there (the installer's copy).
 */
function pluginGuidance() {
  try {
    return readFileSync(join(dirname(fileURLToPath(import.meta.url)), "guidance.md"), "utf8").trim();
  } catch {
    return "";
  }
}

async function main(mode, host = "claude-code", source = "") {
  HOST = host;
  if (source === "plugin" && installerHooksPresent()) return;
  let input = readStdin();
  // Cursor also runs the hooks it finds in Claude Code's settings. Where Sirro's own Cursor hooks are installed, those do the work.
  if (host !== "cursor" && input.cursor_version && existsSync(join(homedir(), ".cursor", "sirro-hooks.mjs"))) return;
  if (host === "cursor") {
    const read = fromCursor(mode, input);
    if (!read) return;
    ({ mode, input } = read);
  }
  const sessionId = sessionIdOf(input);
  if (mode === "response") {
    // Cursor only: what the agent just said, kept for the stop hook, which is not told.
    if (typeof input.text === "string") writeState(sessionId, { ...readState(sessionId), lastMessage: input.text.slice(-4000) });
    return;
  }
  if (mode === "session-start") {
    sweepState();
    const context = [sessionStartContext(input.cwd), source === "plugin" ? pluginGuidance() : ""].filter(Boolean).join("\n\n");
    if (context) emit("SessionStart", context);
    return;
  }
  if (mode === "post-sirro") {
    const { state, context } = decidePostSirro(readState(sessionId), input.tool_name, input.tool_input, input.tool_response);
    writeState(sessionId, state);
    if (context) emit("PostToolUse", context);
    return;
  }
  if (mode === "post-bash" || mode === "post-bash-failure") {
    if (host === "claude-code" && input.tool_name && input.tool_name !== "Bash") return;
    const classified = mode === "post-bash-failure" ? classifyBashFailure(input.tool_input, input) : classifyBash(input.tool_input, input.tool_response, { everyExit: EVERY_EXIT_HOSTS.has(host) });
    // A command that only looks at things changes nothing Sirro keeps, so it does not touch the state either.
    if (classified.readOnly || !classified.key) return;
    const { state, context } = decidePostBash(readState(sessionId), classified);
    writeState(sessionId, state);
    if (context) emit(mode === "post-bash-failure" ? "PostToolUseFailure" : "PostToolUse", context);
    return;
  }
  if (mode === "post-edit") {
    // Codex edits through apply_patch, one call for several files; the others send one file per call.
    const edits = input.tool_name === "apply_patch" ? classifyPatch(input.tool_input, input.cwd) : [classifyEdit(input.tool_name, input.tool_input)];
    writeState(sessionId, edits.reduce(decidePostEdit, readState(sessionId)));
    return;
  }
  if (mode === "stop") {
    const before = readState(sessionId);
    const lastMessage = typeof input.last_assistant_message === "string" ? input.last_assistant_message : typeof before.lastMessage === "string" ? before.lastMessage : "";
    const { state, reason } = decideStop(before, input.stop_hook_active === true, Date.now(), lastMessage);
    writeState(sessionId, state);
    // Holding the turn: Claude Code and Codex continue on a block with a reason, Cursor on a follow-up message.
    if (reason) process.stdout.write(JSON.stringify(host === "cursor" ? { followup_message: reason } : { decision: "block", reason }));
  }
}

const invokedDirectly = process.argv[1] && import.meta.url.endsWith(process.argv[1].split(/[\\/]/).pop());
if (invokedDirectly) {
  // A hook must never break the agent.
  main(process.argv[2], process.argv[3], process.argv[4]).catch(() => {}).finally(() => { process.exitCode = 0; });
}
