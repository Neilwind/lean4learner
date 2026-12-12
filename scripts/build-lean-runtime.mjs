// Maintainer build step for the Windows x64 package. No package manager needed.
// node scripts/build-lean-runtime.mjs [path-to-the-unpacked-Lean-toolchain]
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

if (process.platform !== 'win32' || process.arch !== 'x64') {
  throw new Error('Build the native release using Node.js for Windows x64.')
}

const project = fileURLToPath(new URL('../', import.meta.url))
const work = join(project, '.tmp', 'portable-lean')
const dest = join(work, 'lean')
const version = readFileSync(join(project, 'lean-toolchain'), 'utf8').trim().split(':v')[1]
const elanHome = process.env.ELAN_HOME || join(homedir(), '.elan')
const source = resolve(process.argv[2] || join(elanHome, 'toolchains', 'leanprover--lean4---v' + version))
const env = { ...process.env, LEAN_SYSROOT: source, LEAN_NUM_THREADS: '2' }
delete env.LEAN_PATH
delete env.LEAN_SRC_PATH
const run = (tool, ...args) => execFileSync(join(source, 'bin', tool + '.exe'), args, {
  cwd: project, env, windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit']
})

if (run('lean', '--short-version').trim() !== version || !run('lean', '--version').includes('x86_64-w64-windows')) {
  throw new Error('Expected the official Windows x64 release of Lean ' + version)
}
if (source === dest) throw new Error('Use a separate input toolchain directory.')
mkdirSync(join(dest, 'bin'), { recursive: true })

// On Windows, shared Lean libraries provide the interpreter symbols used by tactics.
const cFile = join(work, 'ProofWorker.c')
const worker = join(dest, 'bin', 'ProofWorker.exe')
console.log('Compiling ProofWorker.lean with Lean ' + version)
run('lean', '-j2', '-M2048', '-c', cFile, 'ProofWorker.lean')
// Keep C assertions, but avoid embedding local paths in their diagnostics.
run('leanc', '-O1', `-ffile-prefix-map=${source}=lean-toolchain`, `-ffile-prefix-map=${resolve(project)}=.`,
  '-o', worker, cFile, '-leanshared', '-Wl,-s', '-Wl,--no-insert-timestamp')

// Resolve the same imports as ProofWorker.lean, including transitive dependencies.
// This avoids redistributing Lake, compiler sources, IDE indexes or unused modules.
const probe = join(work, 'Imports.lean')
writeFileSync(probe, `import Lean.Elab.Frontend
open Lean
unsafe def main : IO Unit := do
  initSearchPath (← findSysroot)
  let env ← importModules #[{module := \`Std}] {} 0
  for mod in env.header.moduleNames do
    IO.println mod
`)
const modules = run('lean', '-j2', '--run', probe).trim().split(/\r?\n/)
if (!modules.includes('Std') || modules.some(name => !/^(?:Init|Std)(?:\.\w+)*$/.test(name))) {
  throw new Error('Unexpected module list. Check the toolchain and ProofWorker imports.')
}

let bytes = statSync(worker).size
function copy(relative) {
  const path = join(dest, relative)
  if (!existsSync(dirname(path))) mkdirSync(dirname(path), { recursive: true })
  copyFileSync(join(source, relative), path)
  bytes += statSync(path).size
}
for (const name of ['LICENSE', 'LICENSES']) copy(name)
for (const name of ['libInit_shared', 'libleanshared', 'libleanshared_1', 'libleanshared_2']) {
  copy(join('bin', name + '.dll'))
}
for (const module of modules) {
  const relative = join('lib', 'lean', ...module.split('.'))
  for (const ext of ['.olean', '.olean.server', '.olean.private']) copy(relative + ext)
}
writeFileSync(join(dest, 'version.txt'), version + '\n')
console.log(modules.length + ' Lean modules, ' + (bytes / 2**20).toFixed(1) + ' MiB in ' + dest)
