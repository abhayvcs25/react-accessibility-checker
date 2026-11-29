import { describe, expect, it } from 'vitest';
import { buildProjectIndex } from '../../src/services/reactProjectIndex.js';

const makeFile = (path: string, content: string) => ({ relativePath: path, content: Buffer.from(content, 'utf8') });

describe('reactProjectIndex', () => {
  const snapshotId = 'a'.repeat(64);

  it('resolves relative import ./Button to src/Button.tsx', async () => {
    const files = [
      makeFile('src/App.tsx', "import { Button } from './Button';\nexport const App = () => <Button />;"),
      makeFile('src/Button.tsx', "export const Button = () => <button>Click</button>;"),
    ];
    const index = await buildProjectIndex(files, snapshotId);

    const edge = index.imports.find(e => e.from === 'src/App.tsx' && e.specifier === './Button');
    expect(edge).toBeDefined();
    expect(edge!.status).toBe('resolved');
    expect(edge!.resolvedPath).toBe('src/Button.tsx');
  });

  it('resolves export { Button as SaveButton } from "./Button"', async () => {
    const files = [
      makeFile('src/App.tsx', "import { SaveButton } from './Button';\nexport const App = () => <SaveButton />;"),
      makeFile('src/Button.tsx', "export const Button = () => <button>Click</button>;\nexport { Button as SaveButton };"),
    ];
    const index = await buildProjectIndex(files, snapshotId);

    const edge = index.imports.find(e => e.from === 'src/App.tsx' && e.specifier === './Button');
    expect(edge!.status).toBe('resolved');
    const ref = index.componentReferences.find(r => r.file === 'src/App.tsx' && r.tag === 'SaveButton');
    expect(ref!.status).toBe('resolved');
    expect(ref!.targetExport).toBe('SaveButton');
  });

  it('flags cycle between A.tsx and B.tsx', async () => {
    const files = [
      makeFile('src/A.tsx', "import { B } from './B';\nexport const A = () => <B />;"),
      makeFile('src/B.tsx', "import { A } from './A';\nexport const B = () => <A />;"),
    ];
    const index = await buildProjectIndex(files, snapshotId);

    const edgeAB = index.imports.find(e => e.from === 'src/A.tsx' && e.specifier === './B');
    const edgeBA = index.imports.find(e => e.from === 'src/B.tsx' && e.specifier === './A');
    expect(edgeAB!.status).toBe('resolved');
    expect(edgeBA!.status).toBe('resolved');
    expect(edgeAB!.cycle).toBe(true);
    expect(edgeBA!.cycle).toBe(true);
  });

  it('marks dynamic imports', async () => {
    const files = [
      makeFile('src/App.tsx', "const mod = import('whatever');\nconst Mod = import(`./${name}`);"),
    ];
    const index = await buildProjectIndex(files, snapshotId);

    const dynEdges = index.imports.filter(e => e.isDynamic);
    expect(dynEdges.length).toBeGreaterThanOrEqual(2);
    for (const e of dynEdges) {
      expect(e.status).toBe('dynamic');
    }
  });

  it('marks bare specifiers as external', async () => {
    const files = [
      makeFile('src/App.tsx', "import Button from 'react-bootstrap';\nexport const App = () => <Button />;"),
    ];
    const index = await buildProjectIndex(files, snapshotId);

    const edge = index.imports.find(e => e.from === 'src/App.tsx' && e.specifier === 'react-bootstrap');
    expect(edge!.status).toBe('external');
    expect(index.externalImportCount).toBe(1);
    expect(index.completeness).toBe('complete');
  });

  it('marks missing import as unresolved and completeness partial', async () => {
    const files = [
      makeFile('src/App.tsx', "import { Missing } from './Missing';\nexport const App = () => <Missing />;"),
    ];
    const index = await buildProjectIndex(files, snapshotId);

    const edge = index.imports.find(e => e.from === 'src/App.tsx' && e.specifier === './Missing');
    expect(edge!.status).toBe('unresolved');
    expect(index.completeness).toBe('partial');
  });

  it('marks ambiguous when two files match', async () => {
    const files = [
      makeFile('src/App.tsx', "import { X } from './UI';\nexport const App = () => <X />;"),
      makeFile('src/UI.tsx', "export const X = () => <div>A</div>;"),
      makeFile('src/UI/index.tsx', "export const X = () => <div>B</div>;"),
    ];
    const index = await buildProjectIndex(files, snapshotId);

    const edge = index.imports.find(e => e.from === 'src/App.tsx' && e.specifier === './UI');
    expect(edge!.status).toBe('ambiguous');
  });

  it('resolves alias @ui/* -> src/ui/* from tsconfig.json', async () => {
    const files = [
      makeFile('tsconfig.json', JSON.stringify({ compilerOptions: { baseUrl: '.', paths: { '@ui/*': ['src/ui/*'] } } })),
      makeFile('src/App.tsx', "import { Button } from '@ui/Button';\nexport const App = () => <Button />;"),
      makeFile('src/ui/Button.tsx', "export const Button = () => <button>Click</button>;"),
    ];
    const index = await buildProjectIndex(files, snapshotId);

    expect(index.aliasConfig).toBe('available');
    const edge = index.imports.find(e => e.from === 'src/App.tsx' && e.specifier === '@ui/Button');
    expect(edge!.status).toBe('resolved');
    expect(edge!.resolvedPath).toBe('src/ui/Button.tsx');
  });

  it('alias that escapes root does not resolve', async () => {
    const files = [
      makeFile('tsconfig.json', JSON.stringify({ compilerOptions: { baseUrl: '.', paths: { '@ui/*': ['../outside/*'] } } })),
      makeFile('src/App.tsx', "import { X } from '@ui/X';"),
    ];
    const index = await buildProjectIndex(files, snapshotId);

    const edge = index.imports.find(e => e.from === 'src/App.tsx' && e.specifier === '@ui/X');
    expect(edge!.status).not.toBe('resolved');
  });

  it('invalid tsconfig.json yields aliasConfig unavailable', async () => {
    const files = [
      makeFile('tsconfig.json', '{ invalid json }'),
      makeFile('src/App.tsx', "import { X } from '@ui/X';"),
    ];
    const index = await buildProjectIndex(files, snapshotId);

    expect(index.aliasConfig).toBe('unavailable');
  });

  it('resolves component reference <Button /> to import', async () => {
    const files = [
      makeFile('src/App.tsx', "import { Button } from './Button';\nexport const App = () => <Button />;"),
      makeFile('src/Button.tsx', "export const Button = () => <button>Click</button>;"),
    ];
    const index = await buildProjectIndex(files, snapshotId);

    const ref = index.componentReferences.find(r => r.file === 'src/App.tsx' && r.tag === 'Button');
    expect(ref!.status).toBe('resolved');
    expect(ref!.targetFile).toBe('src/Button.tsx');
    expect(ref!.targetExport).toBe('Button');
  });

  it('native <button> in component stays a button target with stable project id', async () => {
    const files = [
      makeFile('src/Button.tsx', "export const Button = () => <button>Save</button>;"),
    ];
    const index = await buildProjectIndex(files, snapshotId);

    const target = index.targets.find(t => t.tagName === 'button' && t.loc.file === 'src/Button.tsx');
    expect(target).toBeDefined();
    expect(target!.projectId).toMatch(/^proj:[a-f0-9]{64}:src\/Button\.tsx:\d+:\d+:button$/);
  });

  it('stable project ids across two runs on same bytes', async () => {
    const files = [
      makeFile('src/Button.tsx', "export const Button = () => <button>Save</button>;"),
    ];
    const index1 = await buildProjectIndex(files, snapshotId);
    const index2 = await buildProjectIndex(files, snapshotId);

    expect(index1.targets.map(t => t.projectId).sort()).toEqual(index2.targets.map(t => t.projectId).sort());
  });

  it('file over element cap is partial', async () => {
    const huge = 'export const App = () => (<>' + '<div>x</div>'.repeat(600) + '</>);';
    const files = [makeFile('src/Huge.tsx', huge)];
    const index = await buildProjectIndex(files, snapshotId);

    const status = index.files.find(f => f.relativePath === 'src/Huge.tsx')!.status;
    expect(status).toBe('parsed');
    expect(index.completeness).toBe('partial');
    expect(index.limitsHit).toContain('element-limit-reached');
  });
});