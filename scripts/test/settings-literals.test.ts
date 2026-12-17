import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { CONFIG_FILE_NAME, CONFIG_FILE_VARIABLE, REPO_ROOT, SCRIPT_SETTINGS } from '../lib/config.ts';

// The owner's rule (2026-12-15, task 012): tunable values live in one configuration module per part of the app.
// This check reads every source file outside those modules and refuses: reading one environment variable
// (`process.env.X`), naming a setting's environment variable or the configuration file's name in code, or repeating
// a setting's default path, file name or number. Comments are not code and are not checked. Exclusions are listed in docs/settings.md.
const CONFIG_MODULES = ['apps/api/src/config.ts', 'apps/web/src/config.ts', 'scripts/lib/config.ts'];
const SOURCE_ROOTS = ['apps/api/src', 'apps/web/src', 'scripts'];
const EXTRA_FILES = ['apps/web/next.config.ts'];
const SKIPPED_FOLDERS = new Set(['node_modules', 'test', 'dist', '.next']);

/** Numbers below this are counts, indexes and small factors, not tunable values on their own. */
const SMALLEST_CHECKED_NUMBER = 100;
/** Unit factors, not settings: milliseconds per second (a clock that ticks each second, seconds from a time). */
const UNIT_FACTORS = new Set([1000]);
/** Strings this short ("db") are too common to be a setting's default by accident. */
const SHORTEST_CHECKED_TEXT = 4;

type Spec = { env?: string; default: unknown };
/** The API and web catalogues are loaded at run time: their packages compile with other module settings. */
async function catalogue(file: string, name: string): Promise<Spec[]> {
  const module = (await import(join(REPO_ROOT, file))) as Record<string, Record<string, Spec>>;
  return Object.values(module[name]!);
}
const specs: Spec[] = [
  ...(await catalogue('apps/api/src/config.ts', 'SETTINGS')),
  ...(await catalogue('apps/web/src/config.ts', 'WEB_SETTINGS')),
  ...Object.values(SCRIPT_SETTINGS),
];
const variables = new Set([...specs.flatMap((spec) => (spec.env === undefined ? [] : [spec.env])), CONFIG_FILE_VARIABLE]);
const texts = new Set([CONFIG_FILE_NAME, ...specs.flatMap((spec) => (typeof spec.default === 'string' && spec.default.length >= SHORTEST_CHECKED_TEXT ? [spec.default] : []))]);
const numbers = new Set(specs.flatMap((spec) => (typeof spec.default === 'number' && spec.default >= SMALLEST_CHECKED_NUMBER && !UNIT_FACTORS.has(spec.default) ? [spec.default] : [])));

function sourceFiles(): string[] {
  const found: string[] = [];
  const walk = (folder: string) => {
    for (const entry of readdirSync(join(REPO_ROOT, folder), { withFileTypes: true })) {
      const path = `${folder}/${entry.name}`;
      if (entry.isDirectory()) { if (!SKIPPED_FOLDERS.has(entry.name)) walk(path); }
      else if (/\.(ts|tsx|mts)$/.test(entry.name) && !entry.name.endsWith('.d.ts') && !entry.name.startsWith('vitest.config')) found.push(path);
    }
  };
  SOURCE_ROOTS.forEach(walk);
  return [...found, ...EXTRA_FILES].filter((file) => !CONFIG_MODULES.includes(file)).sort();
}

const isProcessEnv = (node: ts.Node) =>
  ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'process' && node.name.text === 'env';

function problems(file: string): string[] {
  const text = readFileSync(join(REPO_ROOT, file), 'utf8');
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const found: string[] = [];
  const at = (node: ts.Node) => `${file}:${source.getLineAndCharacterOfPosition(node.getStart()).line + 1}`;
  const visit = (node: ts.Node) => {
    if ((ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) && isProcessEnv(node.expression)) {
      found.push(`${at(node)} reads ${node.getText()}`);
    }
    if (ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node) || ts.isJsxText(node)) {
      const value = node.text;
      for (const name of variables) if (new RegExp(`\\b${name}\\b`).test(value)) found.push(`${at(node)} names ${name}`);
      if (texts.has(value)) found.push(`${at(node)} repeats the default "${value}"`);
    }
    if (ts.isNumericLiteral(node) && numbers.has(Number(node.text.replaceAll('_', '')))) {
      found.push(`${at(node)} repeats the default ${node.text}`);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

describe('settings stay in their configuration modules', () => {
  it('finds the source files and every catalogue', () => {
    const files = sourceFiles();
    expect(files).toContain('apps/api/src/runs/runs.worker.ts');
    expect(files).toContain('apps/web/src/app/settings/page.tsx');
    expect(files).toContain('scripts/lib/db.ts');
    expect([...variables].sort()).toEqual(['BT_CONFIG_FILE', 'POSTGRES_DB', 'POSTGRES_PASSWORD', 'POSTGRES_PORT', 'POSTGRES_USER']);
    expect(texts.has('docs/.agent-runs') && texts.has('backlog.config.json') && numbers.has(65_000) && numbers.has(600_000)).toBe(true);
  });

  it('no other module reads a variable, names one or repeats a default', () => {
    expect(sourceFiles().flatMap(problems)).toEqual([]);
  });

  it('catches each kind of literal', () => {
    const check = (code: string) => {
      const source = ts.createSourceFile('sample.ts', code, ts.ScriptTarget.Latest, true);
      const hits: string[] = [];
      const visit = (node: ts.Node) => {
        if ((ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) && isProcessEnv(node.expression)) hits.push('env');
        if (ts.isStringLiteralLike(node) && texts.has(node.text)) hits.push('text');
        if (ts.isNumericLiteral(node) && numbers.has(Number(node.text.replaceAll('_', '')))) hits.push('number');
        ts.forEachChild(node, visit);
      };
      visit(source);
      return hits;
    };
    expect(check('const port = process.env.POSTGRES_PORT;')).toEqual(['env']);
    expect(check("const folder = 'docs/.agent-runs';")).toEqual(['text']);
    expect(check('setTimeout(tick, 60_000);')).toEqual(['number']);
    expect(check('readApiConfig(process.env); // 60_000 in a comment')).toEqual([]);
  });
});
