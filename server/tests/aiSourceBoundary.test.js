import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

// "Only services/ai/llmService.js imports @google/genai" is a rule of this codebase (CLAUDE.md).
// This reads every source file and fails on any other mention of the SDK.
const SERVER = path.resolve(import.meta.dirname, '..');
const CLIENT = path.resolve(SERVER, '..', 'client');
const SKIP = new Set(['node_modules', 'dist', 'coverage', '.git']);
const ALLOWED = new Set([
  path.join(SERVER, 'src/services/ai/llmService.js'),
  path.join(SERVER, 'tests/llmService.test.js'), // replaces the module with vi.mock, imports nothing
  path.join(SERVER, 'tests/aiSourceBoundary.test.js'), // this file names the package it searches for
]);

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    if (SKIP.has(name)) return [];
    const full = path.join(dir, name);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });
}
const sources = (dir) => walk(dir).filter((f) => /\.(m?js|cjs|ts|tsx|jsx)$/.test(f));
const IMPORT =
  /(from\s+['"]@google\/genai|require\(\s*['"]@google\/genai|import\(\s*['"]@google\/genai|@google\/genai)/;

describe('the SDK boundary', () => {
  it('finds a sensible number of files (the scan is not empty)', () => {
    expect(sources(path.join(SERVER, 'src')).length).toBeGreaterThan(40);
  });

  it('only llmService.js mentions @google/genai in server/src, server/scripts and server/tests', () => {
    const offenders = ['src', 'scripts', 'tests']
      .flatMap((d) => sources(path.join(SERVER, d)))
      .filter((f) => !ALLOWED.has(f))
      .filter((f) => IMPORT.test(readFileSync(f, 'utf8')));
    expect(offenders.map((f) => path.relative(SERVER, f))).toEqual([]);
  });

  it('llmService.js really is the one importer', () => {
    expect(readFileSync(path.join(SERVER, 'src/services/ai/llmService.js'), 'utf8')).toMatch(
      /from '@google\/genai'/,
    );
  });

  it('the browser bundle never imports it', () => {
    const offenders = sources(path.join(CLIENT, 'src')).filter((f) =>
      IMPORT.test(readFileSync(f, 'utf8')),
    );
    expect(offenders).toEqual([]);
  });

  it('only llmService.js touches the client object (`.interactions.`, `GoogleGenAI`)', () => {
    const offenders = sources(path.join(SERVER, 'src'))
      .filter((f) => f !== path.join(SERVER, 'src/services/ai/llmService.js'))
      .filter((f) =>
        /GoogleGenAI|\.interactions\.create|generateContent/.test(readFileSync(f, 'utf8')),
      );
    expect(offenders.map((f) => path.relative(SERVER, f))).toEqual([]);
  });
});
