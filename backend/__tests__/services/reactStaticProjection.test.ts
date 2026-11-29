import { describe, expect, it } from 'vitest';
import { buildStaticProjection, buildStaticProjectionResult } from '../../src/services/reactStaticProjection.js';
import type { ProjectIndex, ProjectIndexFileStatus, ReactSourceLocation } from '../../src/types/reactProject.js';

function makeSourceLocation(file: string, startLine: number, startColumn: number, endLine: number, endColumn: number): ReactSourceLocation {
  return { file, startLine, startColumn, endLine, endColumn, startOffset: 0, endOffset: 0 };
}

function makeProjectIndex(overrides: Partial<ProjectIndex> = {}): ProjectIndex {
  return {
    snapshotId: 'a'.repeat(64),
    completeness: 'complete',
    files: [],
    parseErrors: [],
    imports: [],
    exports: [],
    componentReferences: [],
    targets: [],
    limitsHit: [],
    aliasConfig: 'available',
    externalImportCount: 0,
    routeCandidates: [],
    ...overrides,
  };
}

describe('reactStaticProjection', () => {
  const acceptedFiles = new Map([
    ['src/App.tsx', "export const App = () => <main><img src='/a.png' /></main>;"],
    ['src/Button.tsx', "export const Button = ({label}) => <button>{label}</button>;"],
    ['src/Dynamic.tsx', "export const Dynamic = () => <div>{Math.random()}</div>;"],
  ]);

  it('projects a simple native element tree from JSX', () => {
    const index = makeProjectIndex({
      files: [
        { relativePath: 'src/App.tsx', status: 'parsed', reason: null, byteLength: 100 },
      ],
    });
    const projections = buildStaticProjection(index, acceptedFiles);

    expect(projections.length).toBeGreaterThan(0);
    const proj = projections.find(p => p.file === 'src/App.tsx');
    expect(proj).toBeDefined();
    expect(proj!.html).toContain('<main>');
    expect(proj!.html).toContain('<img src="/a.png">');
    expect(proj!.html).not.toContain('className');
    expect(proj!.shell).toBe('generated');
    expect(Array.isArray(proj!.sourceMapping)).toBe(true);
    if (Array.isArray(proj!.sourceMapping)) {
      expect(proj!.sourceMapping.some(m => m.generatedPath.endsWith('/img[1]') && m.sourceFile === 'src/App.tsx' && m.startLine === 1)).toBe(true);
    }
  });

  it('escapes attribute values with special characters', () => {
    const files = new Map([['src/Escaped.tsx', "export const E = () => <img alt='Tom & \"Jerry\"' />;"]]);
    const index = makeProjectIndex({
      files: [{ relativePath: 'src/Escaped.tsx', status: 'parsed', reason: null, byteLength: 100 }],
    });
    const projections = buildStaticProjection(index, files);

    const proj = projections.find(p => p.file === 'src/Escaped.tsx');
    expect(proj).toBeDefined();
    expect(proj!.html).toContain('alt="Tom &amp; &quot;Jerry&quot;"');
  });

  it('converts React attributes to HTML equivalents', () => {
    const files = new Map([['src/Attrs.tsx', "export const A = () => <label htmlFor=\"foo\" className=\"bar\">Text</label>;"]]);
    const index = makeProjectIndex({
      files: [{ relativePath: 'src/Attrs.tsx', status: 'parsed', reason: null, byteLength: 100 }],
    });
    const projections = buildStaticProjection(index, files);

    const proj = projections.find(p => p.file === 'src/Attrs.tsx');
    expect(proj).toBeDefined();
    expect(proj!.html).toContain('for="foo"');
    expect(proj!.html).toContain('class="bar"');
    expect(proj!.html).not.toContain('htmlFor');
    expect(proj!.html).not.toContain('className');
  });

  it('omits event handlers and style objects', () => {
    const files = new Map([['src/Events.tsx', "export const E = () => <button onClick={fn} style={{color: 'red'}}>Click</button>;"]]);
    const index = makeProjectIndex({
      files: [{ relativePath: 'src/Events.tsx', status: 'parsed', reason: null, byteLength: 100 }],
    });
    const projections = buildStaticProjection(index, files);

    const proj = projections.find(p => p.file === 'src/Events.tsx');
    expect(proj).toBeDefined();
    expect(proj!.html).not.toContain('onClick');
    expect(proj!.html).not.toContain('style');
    expect(proj!.html).toContain('<button>Click</button>');
  });

  it('omits dynamic children and records omission', () => {
    const files = new Map([['src/Conditional.tsx', "export const C = () => <div>{cond && <button>Save</button>}</div>;"]]);
    const index = makeProjectIndex({
      files: [{ relativePath: 'src/Conditional.tsx', status: 'parsed', reason: null, byteLength: 100 }],
    });
    const projections = buildStaticProjection(index, files);

    const proj = projections.find(p => p.file === 'src/Conditional.tsx');
    expect(proj).toBeDefined();
    expect(proj!.html).not.toContain('<button>Save</button>');
    expect(proj!.omissions).toContainEqual(expect.objectContaining({ reason: 'dynamic-branch' }));
  });

  it('omits component with spread attributes', () => {
    const files = new Map([['src/Spread.tsx', "export const S = () => <Custom {...props} />;"]]);
    const index = makeProjectIndex({
      files: [{ relativePath: 'src/Spread.tsx', status: 'parsed', reason: null, byteLength: 100 }],
    });
    const projections = buildStaticProjection(index, files);

    const proj = projections.find(p => p.file === 'src/Spread.tsx');
    expect(proj).toBeDefined();
    expect(proj!.html).not.toContain('<Custom');
    expect(proj!.omissions).toContainEqual(expect.objectContaining({ reason: 'spread-attributes' }));
  });

  it('does not inline unresolved component and records unexpanded-component', () => {
    const files = new Map([['src/App.tsx', "import { Button } from './Missing';\nexport const App = () => <Button label='Save' />;"]]);
    const index = makeProjectIndex({
      files: [
        { relativePath: 'src/App.tsx', status: 'parsed', reason: null, byteLength: 100 },
      ],
      componentReferences: [
        { file: 'src/App.tsx', tag: 'Button', status: 'unresolved', targetFile: null, targetExport: null, loc: makeSourceLocation('src/App.tsx', 2, 1, 2, 10) },
      ],
    });
    const projections = buildStaticProjection(index, files);

    const proj = projections.find(p => p.file === 'src/App.tsx');
    expect(proj).toBeDefined();
    expect(proj!.html).not.toContain('<Button');
    expect(proj!.omissions).toContainEqual(expect.objectContaining({ reason: 'unexpanded-component' }));
  });

  it('does not inline component with dynamic body', () => {
    const files = new Map([
      ['src/App.tsx', "import { Dynamic } from './Dynamic';\nexport const App = () => <Dynamic />;"],
      ['src/Dynamic.tsx', "export const Dynamic = () => <div>{Math.random()}</div>;"],
    ]);
    const index = makeProjectIndex({
      files: [
        { relativePath: 'src/App.tsx', status: 'parsed', reason: null, byteLength: 100 },
        { relativePath: 'src/Dynamic.tsx', status: 'parsed', reason: null, byteLength: 100 },
      ],
      componentReferences: [
        { file: 'src/App.tsx', tag: 'Dynamic', status: 'resolved', targetFile: 'src/Dynamic.tsx', targetExport: 'Dynamic', loc: makeSourceLocation('src/App.tsx', 2, 1, 2, 10) },
      ],
      imports: [
        { from: 'src/App.tsx', specifier: './Dynamic', resolvedPath: 'src/Dynamic.tsx', status: 'resolved', cycle: false, isDynamic: false },
      ],
    });
    const projections = buildStaticProjection(index, files);

    const proj = projections.find(p => p.file === 'src/App.tsx');
    expect(proj).toBeDefined();
    expect(proj!.html).not.toContain('<Dynamic');
    expect(proj!.omissions).toContainEqual(expect.objectContaining({ reason: 'dynamic-body' }));
  });

  it('produces page root for native HTML file', () => {
    const files = new Map([
      ['public/index.html', '<!DOCTYPE html><html><body><h1>Hello</h1></body></html>'],
    ]);
    const index = makeProjectIndex({
      files: [
        { relativePath: 'public/index.html', status: 'ignored-non-script', reason: 'html-file', byteLength: 100 },
      ],
    });
    const projections = buildStaticProjection(index, files);

    const htmlProj = projections.find(p => p.id === 'public/index.html');
    expect(htmlProj).toBeDefined();
    expect(htmlProj!.inputKind).toBe('native-html');
    expect(htmlProj!.html).toContain('<h1>Hello</h1>');
    expect(htmlProj!.shell).toBe('user-html');
  });

  it('produces at most 20 projections per request', () => {
    const manyFiles = new Map<string, string>();
    const indexFiles: ProjectIndexFileStatus[] = [];
    const routeCandidates = [];
    for (let i = 1; i <= 25; i++) {
      manyFiles.set(`src/Page${i}.tsx`, `export const Page${i} = () => <div>Page ${i}</div>;`);
      indexFiles.push({ relativePath: `src/Page${i}.tsx`, status: 'parsed', reason: null, byteLength: 100 });
      routeCandidates.push({
        path: `/page-${i}`,
        file: `src/Page${i}.tsx`,
        element: 'static',
        loc: makeSourceLocation(`src/Page${i}.tsx`, 1, 1, 1, 20),
      });
    }
    const index = makeProjectIndex({ files: indexFiles, routeCandidates });
    const result = buildStaticProjectionResult(index, manyFiles);

    const scanned = result.artifacts.filter(p => p.ibmStatus === 'scanned');
    expect(scanned.length).toBe(20);
    expect(result.skippedRoots.filter(o => o.reason === 'projection-cap').length).toBe(5);
  });

  it('produces no JSX projection and pageRoots ambiguous when two page-like modules exist with no route data, while still scanning public/index.html', () => {
    const files = new Map([
      ['src/PageA.tsx', 'export const PageA = () => <main><h1>A</h1></main>;'],
      ['src/PageB.tsx', 'export const PageB = () => <main><h1>B</h1></main>;'],
      ['public/index.html', '<!DOCTYPE html><html><body><img src="/a.png"></body></html>'],
    ]);
    const index = makeProjectIndex({
      files: [
        { relativePath: 'src/PageA.tsx', status: 'parsed', reason: null, byteLength: 100 },
        { relativePath: 'src/PageB.tsx', status: 'parsed', reason: null, byteLength: 100 },
        { relativePath: 'public/index.html', status: 'ignored-non-script', reason: 'html-file', byteLength: 100 },
      ],
    });

    const result = buildStaticProjectionResult(index, files);
    expect(result.pageRoots).toBe('ambiguous');
    expect(result.artifacts.filter(a => a.inputKind === 'static-projection')).toHaveLength(0);
    const nativeHtml = result.artifacts.find(a => a.id === 'public/index.html');
    expect(nativeHtml).toBeDefined();
    expect(nativeHtml!.inputKind).toBe('native-html');
    expect(nativeHtml!.ibmStatus).toBe('scanned');
  });

  it('inlines a resolved pure component with literal prop substitution', () => {
    const files = new Map([
      ['src/App.tsx', "import { Button } from './Button';\nexport const App = () => <main><Button label=\"Save\" /></main>;"],
      ['src/Button.tsx', 'export const Button = ({ label }) => <button type="submit">{label}</button>;'],
    ]);
    const index = makeProjectIndex({
      files: [
        { relativePath: 'src/App.tsx', status: 'parsed', reason: null, byteLength: 100 },
        { relativePath: 'src/Button.tsx', status: 'parsed', reason: null, byteLength: 100 },
      ],
      imports: [
        { from: 'src/App.tsx', specifier: './Button', resolvedPath: 'src/Button.tsx', status: 'resolved', cycle: false, isDynamic: false },
      ],
      exports: [
        { file: 'src/Button.tsx', name: 'Button', localName: 'Button', kind: 'named' },
      ],
      componentReferences: [
        { file: 'src/App.tsx', tag: 'Button', status: 'resolved', targetFile: 'src/Button.tsx', targetExport: 'Button', loc: makeSourceLocation('src/App.tsx', 2, 31, 2, 54) },
      ],
    });

    const result = buildStaticProjectionResult(index, files);
    const proj = result.artifacts.find(p => p.file === 'src/App.tsx');
    expect(proj).toBeDefined();
    expect(proj!.html).toContain('<main><button type="submit">Save</button></main>');
  });

  it('does not call IBM when projected body is empty', () => {
    const files = new Map([['src/Empty.tsx', "export const E = () => <div>{dynamic()}</div>;"]]);
    const index = makeProjectIndex({
      files: [{ relativePath: 'src/Empty.tsx', status: 'parsed', reason: null, byteLength: 100 }],
    });
    const projections = buildStaticProjection(index, files);

    const proj = projections.find(p => p.file === 'src/Empty.tsx');
    expect(proj).toBeDefined();
    expect(proj!.ibmStatus).toBe('not_scanned');
    expect(proj!.omissions).toContainEqual(expect.objectContaining({ reason: expect.stringContaining('empty') }));
  });
});