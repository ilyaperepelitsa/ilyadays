// Node-only checks of the actual React markup and draft persistence. No DOM or app store.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import ts from 'typescript';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { defaultProgram } from '../../src/lib/fitness/program-edit.mjs';
import { newGym, setAvailability } from '../../src/lib/fitness/gyms.mjs';
import { saveItem } from '../../src/lib/fitness/gym-inventory.mjs';
import { blockedGymSwaps, gymSetup, previewGymMix, programRevision, reviewSetup } from '../../src/lib/fitness/gym-options.mjs';

// Teach this isolated test process to import just the TS/TSX modules under test.
// Seed the four filter hooks on the server. Slot components use their real initial state.
const fixture = 'data:text/javascript,export const {useState,useMemo}=globalThis.matrixFixture';
let initial;
globalThis.matrixFixture = { useMemo: React.useMemo, useState: x => React.useState(initial.length ? initial.shift() : x) };
const loader = registerHooks({
  resolve(id, context, next) {
    if (id === 'react' && context.parentURL.endsWith('/GymOptions.tsx')) return { url: fixture, shortCircuit: true };
    if (id.startsWith('@/') || id === './EquipmentEvidence') {
      const path = id.startsWith('@/') ? new URL('../../src/' + id.slice(2), import.meta.url) : new URL(id, context.parentURL);
      for (const ext of ['', '.ts', '.tsx']) {
        if (existsSync(new URL(path.href + ext))) return { url: path.href + ext, shortCircuit: true };
      }
    }
    return next(id, context);
  },
  load(url, context, next) {
    if (!/\.tsx?$/.test(url)) return next(url, context);
    const source = ts.transpileModule(readFileSync(new URL(url), 'utf8'), {
      fileName: url, compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
    }).outputText;
    return { format: 'module', source, shortCircuit: true };
  },
});
const { GymOptions } = await import('../../src/components/fitness/program/GymOptions.tsx');
const { readProgramDraft, writeProgramDraft, clearProgramDraft } = await import('../../src/components/fitness/program/draftStore.ts');
loader.deregister();
delete globalThis.matrixFixture;

const at = '2026-01-01T00:00:00Z';
const program = defaultProgram();
const first = saveItem(newGym('Sample', at, 'first'), {
  id: 'unit', name: 'Demo', exerciseIds: ['plate-loaded-chest-press'], confidence: 'probable', source: 'Synthetic source',
}, at);
const second = setAvailability(newGym('Annex', at, 'second'), 'plate-loaded-chest-press', 'missing', at);
const target = 'plate-loaded-chest-press';
const mix = { gymId: first.id, programId: program.id, revision: programRevision(program), choices: [
  { dayKey: 'A', slotId: 'A1', from: 'machine-chest-press', to: target, reviewed: reviewSetup(gymSetup(first, target)) },
] };
const draft = previewGymMix(program, first, mix, at);
const noWrite = () => assert.fail('Rendering should have no effects');
function render(lang, gym = '', day = '', props = {}, template = '') {
  initial = [template, gym, day, true];
  const node = React.createElement(GymOptions, { lang, program, gyms: [first, second], mix: null, setMix: noWrite,
    onAdd: noWrite, activeId: second.id, ...props });
  const html = renderToStaticMarkup(node);
  assert.equal(initial.length, 0);
  return html;
}
function row(html, slot, id) {
  return html.split('data-slot-id="' + slot + '"')[1].split('</tbody>')[0]
    .split('data-exercise-id="' + id + '"')[1].split('</tr>')[0];
}

for (const lang of ['en', 'ru']) {
  test(lang + ' matrix renders matching columns, day rows, labelled controls and focused evidence', () => {
    const html = render(lang);
    assert.equal(html.match(/scope="col"/g).length, 3);
    assert.equal(html.match(/data-testid="option-slot"/g).length, 20);
    assert.equal(html.match(/<label>[^<]+<select/g).length, 3);
    assert.match(html, /role="region" tabindex="0" aria-label="[^"]+"/i);
    assert.match(html, /aria-expanded="true"/);
    assert.match(html, /<summary aria-label="[^"]+Sample/);
    const a = row(html, 'A1', target);
    assert.match(a, /data-gym-id="first" data-state="probable"/);
    assert.match(a, /data-gym-id="second" data-state="missing"/);
    assert.ok(!html.includes('preview-swap'));
    const one = render(lang, first.id, 'A');
    assert.ok(one.includes('data-focused="true"'));
    assert.ok(!one.includes('data-day-key="B"'));
    assert.ok(!one.includes('data-gym-id="second"'));
    assert.match(row(one, 'A1', target), /data-testid="preview-swap".*aria-label="[^"]*A1/);
    assert.match(row(one, 'A1', 'smith-bench-press'), /preview-swap.*data-state="unknown"/);
    assert.ok(!row(render(lang, second.id, 'A'), 'A1', target).includes('preview-swap'));
    assert.ok(!render(lang, first.id, 'A', { onAdd: undefined }).includes('preview-swap'));
    assert.ok(!render(lang, first.id, '', {}, 'legs-addon').includes('preview-swap'));
    const preview = render(lang, first.id, 'B', { mix });
    assert.match(preview, /fpr-mx-preview.*data-state="probable".*matrix-to-draft/);
    assert.ok(!preview.includes('data-slot-id="A1"'));
    assert.match(render(lang, first.id, 'A', { program: draft, saved: program }), /matrix-draft-checks.*data-state="probable"/);
  });

  test(lang + ' empty programs, empty days and filtered exercises without swaps have clear states', () => {
    const empty = { ...program, days: [] };
    assert.match(render(lang, '', '', { program: empty }), /No exercises match|По вашим фильтрам нет/);
    const custom = { ...program, preferences: { bodyScope: 'full', excludedGroups: ['glutes'] }, days: [
      { ...program.days[0], slots: [{ ...program.days[0].slots[0], exerciseId: 'leg-extension' }] },
      { ...program.days[1], slots: [] },
    ] };
    assert.match(render(lang, first.id, 'B', { program: custom }), /No exercises on this day|В этот день нет/);
    assert.match(render(lang, first.id, 'A', { program: custom }), /No alternatives match|Нет замен/);
  });
}

test('tab drafts isolate account, base version and default plan, preserve references and omit sources', t => {
  const data = new Map();
  globalThis.window = { sessionStorage: { getItem: k => data.get(k), setItem: (k, v) => data.set(k, v), removeItem: k => data.delete(k) } };
  t.after(() => { delete globalThis.window; });
  const ref = { gymId: first.id, dayKey: 'A', slotId: 'A1', to: target };
  writeProgramDraft('a', program, draft, [{ ...ref, reviewed: mix.choices[0].reviewed }]);
  assert.ok(!JSON.stringify([...data.values()]).includes('Synthetic source'));
  for (const other of [defaultProgram('strength', 2), { ...program, version: program.version + 1 },
    { ...program, updatedAt: at }, { ...program, id: 'different' }]) {
    assert.equal(readProgramDraft('a', other), null);
  }
  assert.equal(readProgramDraft('b', program), null);
  const restored = readProgramDraft('a', program);
  assert.deepEqual(restored.matrix, [ref]);
  assert.equal(restored.program.days[0].slots[0].exerciseId, target);
  assert.ok(!('matrix' in restored.program));
  assert.equal(blockedGymSwaps({ first }, restored.matrix).length, 1);
  clearProgramDraft();
  assert.equal(data.size, 0);
});
