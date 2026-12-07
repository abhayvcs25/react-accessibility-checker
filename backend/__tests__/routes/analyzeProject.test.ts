import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { errorHandler } from '../../src/middleware/errorHandler.js';
import { createAnalyzeProjectRouter } from '../../src/routes/analyzeProject.js';
import { analyzeProject } from '../../src/services/projectAnalyzer.js';
import type { BareIbmScanner } from '../../src/services/projectAnalyzer.js';
import * as schedulerService from '../../src/services/contextualAssessmentScheduler.js';

describe('POST /api/analyze-project (Prompt 03)', () => {
  let server: Server;
  let baseUrl: string;
  const scannedHtml: string[] = [];
  const scanner: BareIbmScanner = async (html) => {
    scannedHtml.push(html);
    return {
      summary: {
        total: 0,
        violations: 0,
        potentialViolations: 0,
        recommendations: 0,
        potentialRecommendations: 0,
        manual: 0,
      },
      issues: [],
    };
  };

  beforeAll(async () => {
    const app = express();
    app.use(createAnalyzeProjectRouter({ scanner }));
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

  it('sends native HTML and static JSX projection through the scanner boundary without passing raw JSX', async () => {
    scannedHtml.length = 0;
    const schedulerSpy = vi.spyOn(schedulerService, 'runContextualAssessmentJobs');

    const form = new FormData();
    const appSource = `import React from 'react';
export function App() {
  return (
    <main className="app">
      <img src="/a.png" />
    </main>
  );
}`;
    const htmlSource = `<!DOCTYPE html><html lang="en"><head><title>Native</title></head><body><main><img src="/b.png"></main></body></html>`;

    form.append('files', new Blob([appSource]), 'src/App.tsx');
    form.append('files', new Blob([htmlSource]), 'public/index.html');

    const res = await fetch(`${baseUrl}/api/analyze-project`, {
      method: 'POST',
      body: form,
    });

    expect(res.status).toBe(200);
    const body = await res.json();

    expect(body.advisoryReport).toBeDefined();
    expect(body.ruleCoverage).toHaveLength(20);
    expect(body.budget).toBeDefined();
    expect(schedulerSpy).toHaveBeenCalledTimes(1);
    expect(schedulerSpy.mock.calls[0]?.[3]).toEqual(
      expect.objectContaining({ sourceKind: 'react-project' }),
    );

    expect(body.ibm.scanCount).toBe(2);
    expect(body.ibm.artifacts).toHaveLength(2);

    const nativeArtifact = body.ibm.artifacts.find((a: { inputKind: string }) => a.inputKind === 'native-html');
    const projArtifact = body.ibm.artifacts.find((a: { inputKind: string }) => a.inputKind === 'static-projection');

    expect(nativeArtifact).toBeDefined();
    expect(nativeArtifact.id).toBe('public/index.html');
    expect(nativeArtifact.ibmStatus).toBe('scanned');

    expect(projArtifact).toBeDefined();
    expect(projArtifact.file).toBe('src/App.tsx');
    expect(projArtifact.shell).toBe('generated');
    expect(projArtifact.ibmStatus).toBe('scanned');

    // If IBM reported an img alt issue on the projection, verify sourceMapping points to src/App.tsx
    const mappedIssue = projArtifact.issues.find(
      (i: { sourceMapping: string }) => i.sourceMapping === 'available',
    );
    if (mappedIssue) {
      expect(mappedIssue.sourceLocation.file).toBe('src/App.tsx');
      expect(typeof mappedIssue.sourceLocation.startLine).toBe('number');
    }

    expect(scannedHtml).toHaveLength(2);
    expect(scannedHtml.some((html) => html.includes('/a.png'))).toBe(true);
    expect(scannedHtml.some((html) => html.includes('/b.png'))).toBe(true);
    for (const html of scannedHtml) {
      expect(html).not.toContain('className=');
      expect(html).not.toContain('import ');
    }

    schedulerSpy.mockRestore();
  });

  it('marks throwing artifact as ibmStatus error while returning remaining scanned artifacts', async () => {
    let callNum = 0;
    const fakeScanner = async (_html: string) => {
      callNum++;
      if (callNum === 1) {
        throw new Error('Checker crash');
      }
      return {
        summary: {
          total: 0,
          violations: 0,
          potentialViolations: 0,
          recommendations: 0,
          potentialRecommendations: 0,
          manual: 0,
        },
        issues: [],
      };
    };

    const parts = [
      {
        relativePath: 'public/index.html',
        content: Buffer.from('<!DOCTYPE html><html><body><h1>Hi</h1></body></html>'),
        byteLength: 52,
      },
      {
        relativePath: 'src/App.tsx',
        content: Buffer.from('export const App = () => <main><button>Go</button></main>;'),
        byteLength: 58,
      },
    ];

    const result = await analyzeProject(parts, 'err-test', fakeScanner, async () => ({ outcomes: [] }));
    expect(result.ibm.scanCount).toBe(1);
    expect(result.ibm.status).toBe('partial');
    expect(result.ibm.artifacts.some((a) => a.ibmStatus === 'error' && a.error === 'Checker crash')).toBe(true);
    expect(result.ibm.artifacts.some((a) => a.ibmStatus === 'scanned')).toBe(true);
  });
});
