import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { errorHandler } from '../../src/middleware/errorHandler.js';
import projectIndexRouter from '../../src/routes/projectIndex.js';
import * as checkerService from '../../src/services/checker.js';
import * as schedulerService from '../../src/services/contextualAssessmentScheduler.js';

describe('POST /api/project-index', () => {
  let server: Server;
  let baseUrl: string;

  beforeAll(async () => {
    const app = express();
    app.use(projectIndexRouter);
    app.use(errorHandler);

    server = createServer(app);
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  it('returns manifest and cross-file index without invoking IBM or model scheduler or dumping file text', async () => {
    const analyzeHtmlSpy = vi.spyOn(checkerService, 'analyzeHtml');
    const schedulerSpy = vi.spyOn(schedulerService, 'runContextualAssessmentJobs');

    const form = new FormData();
    const appSource = `import SaveButton from '@ui/SaveButton';\nexport function App() { return <main><SaveButton /></main>; }`;
    const buttonSource = `export default function SaveButton() { return <button type="button">Save</button>; }`;
    const htmlSource = `<!DOCTYPE html><html><body><img src="/a.png"></body></html>`;
    const tsconfigSource = JSON.stringify({
      compilerOptions: {
        baseUrl: '.',
        paths: { '@ui/*': ['src/ui/*'] },
      },
    });

    form.append('projectLabel', 'mini-app');
    form.append('files', new Blob([tsconfigSource]), 'tsconfig.json');
    form.append('files', new Blob([appSource]), 'src/App.tsx');
    form.append('files', new Blob([buttonSource]), 'src/ui/SaveButton.tsx');
    form.append('files', new Blob([htmlSource]), 'public/index.html');
    form.append('files', new Blob(['dummy']), '.env');
    form.append('files', new Blob(['export const dep = 1;']), 'node_modules/pkg/index.js');

    const res = await fetch(`${baseUrl}/api/project-index`, {
      method: 'POST',
      body: form,
    });

    expect(res.status).toBe(200);
    const body = await res.json();
    const rawJson = JSON.stringify(body);

    expect(body.manifest).toBeDefined();
    expect(body.manifest.counts.accepted).toBe(4);
    expect(body.manifest.counts.ignored).toBe(2);

    expect(body.index).toBeDefined();
    expect(body.index.snapshotId).toBe(body.manifest.snapshotId);
    expect(body.index.completeness).toBe('complete');
    expect(body.index.aliasConfig).toBe('available');

    // .env and node_modules must never appear in index.files
    const indexedPaths = body.index.files.map((f: { relativePath: string }) => f.relativePath);
    expect(indexedPaths).not.toContain('.env');
    expect(indexedPaths).not.toContain('node_modules/pkg/index.js');
    expect(rawJson).not.toContain('dummy');

    // public/index.html is ignored-non-script for Babel
    const htmlEntry = body.index.files.find((f: { relativePath: string }) => f.relativePath === 'public/index.html');
    expect(htmlEntry?.status).toBe('ignored-non-script');

    // @ui/SaveButton resolved and component reference recorded
    expect(body.index.imports.some((e: { specifier: string; status: string; resolvedPath: string | null }) =>
      e.specifier === '@ui/SaveButton' && e.status === 'resolved' && e.resolvedPath === 'src/ui/SaveButton.tsx'
    )).toBe(true);
    expect(body.index.componentReferences.some((r: { tag: string; status: string; targetFile: string | null }) =>
      r.tag === 'SaveButton' && r.status === 'resolved' && r.targetFile === 'src/ui/SaveButton.tsx'
    )).toBe(true);

    // Must not dump full file contents
    expect(rawJson).not.toContain(appSource);
    expect(rawJson).not.toContain(htmlSource);

    // Must not invoke IBM or model scheduler
    expect(analyzeHtmlSpy).not.toHaveBeenCalled();
    expect(schedulerSpy).not.toHaveBeenCalled();

    analyzeHtmlSpy.mockRestore();
    schedulerSpy.mockRestore();
  });

  it('rejects hostile traversal paths with 400 invalid-path', async () => {
    const form = new FormData();
    form.append('files', new Blob(['dummy']), '../secret.txt');

    const res = await fetch(`${baseUrl}/api/project-index`, {
      method: 'POST',
      body: form,
    });

    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.details?.code).toBe('invalid-path');
    expect(JSON.stringify(body)).not.toContain('dummy');
  });
});
