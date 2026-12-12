import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { chapters, exercises } from '../course.mjs';
import { checkProof, closeLean } from '../lean-engine.mjs';

after(closeLean);

test('12 ordered chapters each contain six indexed lessons and further reading', () => {
  assert.equal(chapters.length, 12);
  assert.equal(exercises.size, 72);
  for (const [i, chapter] of chapters.entries()) {
    assert.equal(chapter.id, i + 1);
    assert.match(chapter.title, /\S/);
    assert.match(chapter.description, /\S/);
    assert.ok(chapter.reading.length > 0);
    for (const { title, url } of chapter.reading) {
      assert.match(title, /\S/);
      assert.equal(new URL(url).protocol, 'https:');
    }
    assert.equal(chapter.levels.length, 6);
    for (const [j, level] of chapter.levels.entries()) {
      const id = `${chapter.id}-${j + 1}`;
      assert.equal(exercises.get(id), level, id);
      for (const field of ['title', 'concept', 'intro', 'task', 'statement', 'solution', 'explanation']) {
        assert.match(level[field], /\S/, `${id} ${field}`);
      }
      assert.match(level.statement, /:=\s*by\s*$/, id);
      if (level.setup !== undefined) assert.equal(typeof level.setup, 'string', id);
      assert.ok(Array.isArray(level.hints) && level.hints.length === 2, id);
      for (const hint of level.hints) assert.match(hint, /\S/, id);
    }
  }
});

for (const chapter of chapters) {
  test(`Lean opens and solves every exercise in ${chapter.id} ${chapter.title}`, async () => {
    for (const [index, level] of chapter.levels.entries()) {
      const name = `${chapter.id}-${index + 1} ${level.title}`;
      const initial = await checkProof(level, '');
      assert.equal(initial.status, 'incomplete', `${name} ${JSON.stringify(initial)}`);
      assert.equal(initial.goals.length, 1, name);
      assert.match(initial.goals[0], /⊢\s*\S/, name);

      const solved = await checkProof(level, level.solution);
      assert.equal(solved.status, 'passed', `${name} ${JSON.stringify(solved)}`);
      assert.deepEqual(solved.goals, [], name);
    }
  });
}
