import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { checkProof, closeLean, getLeanVersion, leanReady, warmupLean } from '../lean-engine.mjs';

const first = { statement: 'theorem first_proof (n : Nat) : n + 0 = n := by' };
const pair = { statement: 'theorem pair (P Q : Prop) (p : P) (q : Q) :\n    P ∧ Q := by' };

after(closeLean);

test('runs the local Lean 4 compiler and accepts equivalent proofs', async () => {
  assert.equal(leanReady(), false);
  const [version] = await Promise.all([getLeanVersion(), warmupLean()]);
  assert.equal(leanReady(), true);
  assert.match(version, /^4\./);
  for (const proof of ['rfl', 'exact Nat.add_zero n', 'omega', 'simp -- sorry is not a tactic here']) {
    const result = await checkProof(first, proof);
    assert.equal(result.status, 'passed', JSON.stringify(result));
    assert.deepEqual(result.goals, []);
    assert.ok(Number.isFinite(result.durationMs));
  }
});

test('reports the real initial, split and remaining goals of concurrent submissions', async () => {
  const results = await Promise.all(['', 'constructor', 'constructor\nexact p', 'exact ⟨p, q⟩']
    .map(proof => checkProof(pair, proof)));
  assert.deepEqual(results.map(r => r.status), ['incomplete', 'incomplete', 'incomplete', 'passed']);
  assert.deepEqual(results.map(r => r.goals.length), [1, 2, 1, 0]);
  assert.match(results[0].goals[0], /⊢ P ∧ Q/);
  assert.match(results[1].goals[0], /⊢ P$/);
  assert.match(results[2].goals[0], /⊢ Q$/);
});

test('diagnostics refer to the proof body, including multiline statements and CRLF', async () => {
  const result = await checkProof(pair, 'constructor\r\nexact p\r\nexact p');
  assert.equal(result.status, 'error');
  const diagnostic = result.diagnostics.find(d => d.severity === 'error');
  assert.equal(diagnostic.line, 3);
  assert.equal(diagnostic.column, 1);
  assert.match(diagnostic.message, /mismatch/i);
  const traced = await checkProof(first, 'trace_state\nrfl');
  assert.equal(traced.status, 'passed');
  assert.equal(traced.diagnostics[0].severity, 'info');
});

test('fresh environment per check, including custom definitions and axioms', async () => {
  const level = {
    setup: 'def double (x : Nat) := x + x',
    statement: 'theorem twice (n : Nat) : double n = 2 * n := by',
  };
  assert.equal((await checkProof(level, 'unfold double\nomega')).status, 'passed');
  assert.equal((await checkProof({ ...level, setup: '' }, 'unfold double\nomega')).status, 'error');
  const withAxiom = { setup: 'axiom miracle : False', statement: 'theorem impossible : False := by' };
  const rejected = await checkProof(withAxiom, 'exact miracle');
  assert.equal(rejected.status, 'error');
  assert.match(rejected.diagnostics[0].message, /公理/);
});

test('rejects incomplete terms, extra commands, metaprogramming and native evaluation', async () => {
  for (const proof of [
    'sorry', 'admit', 'exact sorryAx _ true', 'exact _', 'exact by sorry',
    'rfl\ntheorem extra : True := by trivial', 'rfl\n#eval 1 + 1', 'rfl\nexit',
    'run_tac pure ()\nrfl', 'exact by_elab pure default', 'let x := IO.println 2\nrfl',
    'set_option maxHeartbeats 0 in rfl', 'native_decide', 'decide +native',
  ]) {
    const result = await checkProof(first, proof);
    assert.equal(result.status, 'error', proof);
    assert.ok(result.diagnostics.some(d => d.severity === 'error'), proof);
  }
  assert.equal((await checkProof(first, 'rfl')).status, 'passed');
});

test('rejects malformed input and oversized UTF-8 submissions', async () => {
  for (const proof of ['你'.repeat(3000), null, undefined, 'rfl\0']) {
    assert.equal((await checkProof(first, proof)).status, 'error');
  }
});

test('shutdown cancels queued work and clears the readiness flag', async () => {
  assert.equal(leanReady(), true);
  const request = checkProof(first, 'rfl');
  closeLean();
  assert.equal(leanReady(), false);
  await assert.rejects(request, /已停止/);
});
