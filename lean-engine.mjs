import { execFile, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { readFile } from 'node:fs/promises';
import { promisify } from 'node:util';

const root = new URL('./', import.meta.url);
const executable = process.platform === 'win32' ? 'lean.exe' : 'lean';
const installed = join(process.env.ELAN_HOME || join(homedir(), '.elan'), 'toolchains',
  'leanprover--lean4---v4.36.0', 'bin', executable);
const lean = process.env.LEAN_BIN || (existsSync(installed) ? installed : 'lean');
const nativeWorker = process.env.LEAN_WORKER && resolve(process.env.LEAN_WORKER);
const sysroot = nativeWorker && dirname(dirname(nativeWorker));
const options = { cwd: root, windowsHide: true };
const allowedAxioms = new Set(['propext', 'Quot.sound', 'Classical.choice']);

export async function getLeanVersion() {
  if (nativeWorker) return (await readFile(join(sysroot, 'version.txt'), 'utf8')).trim();
  const { stdout } = await promisify(execFile)(lean, ['--short-version'], {
    ...options, timeout: 12_000, maxBuffer: 16_384,
  });
  return stdout.trim();
}

let worker;
let generation = 0;

// Keep imports in memory, but do not keep a Node CLI or a test runner alive.
function hold(child, active) {
  for (const handle of [child, child.stdin, child.stdout, child.stderr]) {
    if (active) handle.ref?.();
    else handle.unref?.();
  }
}

function startWorker() {
  // The desktop distribution includes a compiled copy of ProofWorker.lean.
  // Keep its imports independent from an existing Lean or Lake installation.
  const env = { ...process.env, LEAN_SYSROOT: sysroot, LEAN_NUM_THREADS: '2' };
  delete env.LEAN_PATH;
  delete env.LEAN_SRC_PATH;
  const child = nativeWorker
    ? spawn(nativeWorker, [], { ...options, env })
    : spawn(lean, ['-j2', '-M2048', '--run', 'ProofWorker.lean'], options);
  let buffer = '', log = '', closed = false, started = false;
  let waiting;

  function stop(message = 'Lean 进程已停止，请重新运行。') {
    if (closed) return;
    closed = true;
    if (worker?.child === child) worker = undefined;
    if (waiting) {
      clearTimeout(waiting.timer);
      waiting.reject(new Error(message));
      waiting = undefined;
    }
    child.kill();
  }

  // Exactly one outstanding response. A timeout discards this process so
  // that its late response can never be mistaken for the next submission.
  function readLine(timeoutMs, timeoutMessage) {
    return new Promise((resolve, reject) => {
      if (closed) return reject(new Error('Lean 进程已停止，请重新运行。'));
      hold(child, true);
      const timer = setTimeout(() => stop(timeoutMessage), timeoutMs);
      waiting = { resolve, reject, timer };
    });
  }

  child.on('error', () => stop('无法启动 Lean 4，请检查 LEAN_BIN 和工具链。'));
  child.on('exit', () => stop('Lean 意外退出，请检查版本是否为 4.36.0。' + log));
  child.stdin.on('error', () => stop());
  child.stderr.setEncoding('utf8').on('data', chunk => {
    log = (log + chunk).slice(-1024);
  });
  child.stdout.setEncoding('utf8').on('data', chunk => {
    buffer += chunk;
    if (buffer.length > 256 * 1024) return stop('Lean 输出过长，请简化证明后重试。');
    const end = buffer.indexOf('\n');
    if (end < 0) return;
    const line = buffer.slice(0, end).trim();
    buffer = buffer.slice(end + 1);
    if (!waiting || buffer) return stop('Lean 输出异常，请重新运行。');
    clearTimeout(waiting.timer);
    hold(child, false);
    waiting.resolve(line);
    waiting = undefined;
  });

  const ready = readLine(nativeWorker ? 120_000 : 60_000, 'Lean 启动超时，请检查工具链后重试。').then(line => {
    if (line !== 'READY') {
      stop();
      throw new Error('Lean 初始化失败，请检查是否安装了 4.36.0。' + line.slice(0, 512));
    }
    started = true;
  });

  async function submit(request) {
    const result = readLine(8_000, '证明检查超时，请简化证明后重试。');
    child.stdin.write(JSON.stringify(request) + '\n');
    const response = await result;
    try {
      const data = JSON.parse(response);
      if (Array.isArray(data.messages)) return data;
    } catch {
      stop();
    }
    throw new Error('Lean 未返回有效结果，请检查证明后重试。');
  }

  return { child, ready, stop, submit, isReady: () => started && !closed };
}

export function leanReady() {
  return worker?.isReady() ?? false;
}

export async function warmupLean() {
  worker ??= startWorker();
  await worker.ready;
}

export function closeLean() {
  generation++;
  worker?.stop();
}

// Bounded, serial work queue. A failed proof does not prevent later checks.
let tail = Promise.resolve();
let pending = 0;
async function enqueue(request) {
  if (pending >= 8) throw new Error('等待检查的证明太多，请稍后重试。');
  pending++;
  const ticket = generation;
  const job = tail.then(async () => {
    if (ticket !== generation) throw new Error('Lean 已停止。');
    const active = worker ??= startWorker();
    await active.ready;
    return active.submit(request);
  });
  tail = job.catch(() => {});
  try {
    return await job;
  } finally {
    pending--;
  }
}

function parseResult({ messages, axioms }, headerLines, proofLines) {
  const diagnostics = [], goals = [];
  for (const msg of messages) {
    if (msg.kind === 'Tactic.unsolvedGoals') {
      goals.push(...msg.data.replace(/^unsolved goals\n/, '').trim().split(/\n\n(?=\S)/));
      continue;
    }
    if (msg.isSilent && msg.severity !== 'error') continue;
    const line = Math.min(proofLines, Math.max(1, msg.pos.line - headerLines));
    const column = msg.pos.line > headerLines ? Math.max(1, msg.pos.column - 1) : 1;
    diagnostics.push({
      line, column,
      message: msg.data,
      severity: msg.severity === 'information' ? 'info' : msg.severity,
    });
  }
  if (diagnostics.some(d => d.severity === 'error')) return { status: 'error', goals, diagnostics };
  if (goals.length) return { status: 'incomplete', goals, diagnostics };
  // Fail closed, including when elaboration stopped without a declaration.
  if (!Array.isArray(axioms) || axioms.some(name => !allowedAxioms.has(name))) {
    diagnostics.push({
      line: 1, column: 1, severity: 'error',
      message: '无法确认完整证明。请去掉占位符，并只使用 Lean 的标准公理。',
    });
    return { status: 'error', goals, diagnostics };
  }
  return { status: 'passed', goals, diagnostics };
}

/** Only the proof body is user input. The level must come from the server. */
export async function checkProof(level, proof) {
  const start = performance.now();
  const duration = () => Math.round(performance.now() - start);
  if (typeof proof !== 'string' || Buffer.byteLength(proof) > 8192 || proof.includes('\0')) {
    return {
      status: 'error', goals: [], durationMs: duration(),
      diagnostics: [{
        line: 1, column: 1, severity: 'error',
        message: '请提交有效的证明文本，大小不能超过 8 KiB。',
      }],
    };
  }
  const header = level.statement.trim();
  const name = header.match(/^(?:theorem|def)\s+([^\s({\[:]+)/u)?.[1];
  if (!name || !/:=\s*by$/u.test(header)) throw new Error('关卡的声明格式无效。');
  const lines = (proof.trim() ? proof : 'skip').replace(/\r\n?/g, '\n').split('\n');
  const source = header + '\n' + lines.map(line => '  ' + line).join('\n') + '\n';
  const response = await enqueue({ setup: level.setup || '', source, name });
  return {
    ...parseResult(response, header.split('\n').length, lines.length),
    durationMs: duration(),
  };
}
