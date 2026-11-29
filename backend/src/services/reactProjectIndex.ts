import { parse } from '@babel/parser';
import type { File, Node, ImportDeclaration, ExportNamedDeclaration, ExportDefaultDeclaration, ExportAllDeclaration, CallExpression, Identifier, StringLiteral, JSXElement, JSXOpeningElement, JSXIdentifier, JSXMemberExpression, JSXNamespacedName, JSXAttribute } from '@babel/types';
import { extractReactSourceTargets } from './reactSourceExtractor.js';
import type { ReactSourceLocation, ReactTarget } from '../types/reactSource.js';
import type { ProjectIndex, ProjectIndexFileStatus, ProjectIndexParseError, ImportEdge, ExportRecord, ComponentReference, RouteCandidate, ProjectIndexTarget } from '../types/reactProject.js';
import { PROJECT_INTAKE_LIMITS } from './projectIntakeLimits.js';

const EXTENSIONS = ['.tsx', '.ts', '.jsx', '.js'] as const;
const INDEX_SUFFIXES = ['/index.tsx', '/index.ts', '/index.jsx', '/index.js'] as const;

function makeProjectId(snapshotId: string | null, target: ReactTarget, relativePath: string): string {
  const { startLine, startColumn } = target.loc;
  const kind = target.kind;
  return `proj:${snapshotId ?? 'none'}:${relativePath}:${startLine}:${startColumn}:${kind}`;
}

function resolveFile(baseDir: string, specifier: string, acceptedFiles: Set<string>): string | null {
  const attempts: string[] = [];
  if (specifier.endsWith('.tsx') || specifier.endsWith('.ts') || specifier.endsWith('.jsx') || specifier.endsWith('.js')) {
    attempts.push(specifier);
  } else {
    for (const ext of EXTENSIONS) {
      attempts.push(specifier + ext);
    }
    for (const idx of INDEX_SUFFIXES) {
      attempts.push(specifier + idx);
    }
  }
  const matches: string[] = [];
  for (const attempt of attempts) {
    const full = baseDir ? `${baseDir}/${attempt}` : attempt;
    const normalized = full.replace(/\/+/g, '/').replace(/\/\.\//g, '/');
    if (acceptedFiles.has(normalized)) matches.push(normalized);
  }
  if (matches.length === 1) return matches[0];
  if (matches.length > 1) return 'ambiguous';
  return null;
}

function parseAliasConfig(configContent: string): { baseUrl?: string; paths?: Record<string, string[]> } | null {
  try {
    const json = JSON.parse(configContent);
    return {
      baseUrl: json.compilerOptions?.baseUrl,
      paths: json.compilerOptions?.paths,
    };
  } catch {
    return null;
  }
}

function resolveAlias(specifier: string, aliasConfig: { baseUrl?: string; paths?: Record<string, string[]> }, acceptedFiles: Set<string>): string | null {
  if (!aliasConfig.paths) return null;
  const baseUrl = aliasConfig.baseUrl ? aliasConfig.baseUrl.replace(/^\/+/, '').replace(/\/+$/, '') : '';
  const normalizedBaseUrl = baseUrl === '.' ? '' : baseUrl;
  for (const [pattern, targets] of Object.entries(aliasConfig.paths)) {
    if (!pattern.includes('*')) continue;
    const prefix = pattern.slice(0, pattern.indexOf('*'));
    if (!specifier.startsWith(prefix)) continue;
    const rest = specifier.slice(prefix.length);
    for (const targetPattern of targets) {
      if (!targetPattern.includes('*')) continue;
      const targetPrefix = targetPattern.slice(0, targetPattern.indexOf('*'));
      const candidate = targetPrefix + rest;
      const full = normalizedBaseUrl ? `${normalizedBaseUrl}/${candidate}` : candidate;
      const resolved = resolveFile('', full, acceptedFiles);
      if (resolved) return resolved;
    }
  }
  return null;
}

function isExternalSpecifier(specifier: string): boolean {
  if (specifier.startsWith('.')) return false;
  if (specifier.startsWith('/')) return true;
  if (/^[a-z]+:/.test(specifier)) return true;
  return true;
}

function getExportNames(node: ExportNamedDeclaration): Array<{ local: string; exported: string }> {
  if (node.specifiers && node.specifiers.length > 0) {
    return node.specifiers.map((s) => {
      if (s.type === 'ExportSpecifier') {
        const exported = s.exported.type === 'Identifier' ? s.exported.name : s.exported.value;
        const local = s.local.type === 'Identifier' ? s.local.name : s.local.value;
        return {
          local,
          exported,
        };
      }
      const exported = s.exported.type === 'Identifier' ? s.exported.name : s.exported.value;
      return { local: exported, exported };
    });
  }
  if (node.declaration) {
    if (node.declaration.type === 'VariableDeclaration') {
      return node.declaration.declarations.map((d) => ({
        local: d.id.type === 'Identifier' ? d.id.name : '',
        exported: d.id.type === 'Identifier' ? d.id.name : '',
      }));
    }
    if (node.declaration.type === 'FunctionDeclaration' && node.declaration.id?.name) {
      return [{ local: node.declaration.id.name, exported: node.declaration.id.name }];
    }
    if (node.declaration.type === 'ClassDeclaration' && node.declaration.id?.name) {
      return [{ local: node.declaration.id.name, exported: node.declaration.id.name }];
    }
  }
  return [];
}

function getDefaultExportName(node: ExportDefaultDeclaration): string | null {
  if (node.declaration.type === 'Identifier') return node.declaration.name;
  if (node.declaration.type === 'FunctionDeclaration' && node.declaration.id?.name) return node.declaration.id.name;
  if (node.declaration.type === 'ClassDeclaration' && node.declaration.id?.name) return node.declaration.id.name;
  return 'default';
}

function getJsxName(name: JSXIdentifier | JSXMemberExpression | JSXNamespacedName): string {
  if (name.type === 'JSXIdentifier') return name.name;
  if (name.type === 'JSXMemberExpression') {
    return `${getJsxName(name.object)}.${name.property.name}`;
  }
  return `${name.namespace.name}:${name.name.name}`;
}

function getComponentTagName(opening: JSXOpeningElement): string {
  return getJsxName(opening.name);
}

function isNativeElement(tagName: string): boolean {
  return /^[a-z][a-z0-9-]*$/.test(tagName);
}

function getJsxLoc(opening: JSXOpeningElement, filename: string): ReactSourceLocation {
  const loc = opening.loc!;
  return {
    file: filename,
    startLine: loc.start.line,
    startColumn: loc.start.column,
    endLine: loc.end.line,
    endColumn: loc.end.column,
    startOffset: opening.start ?? 0,
    endOffset: opening.end ?? 0,
  };
}

interface FileAnalysis {
  source: string;
  relativePath: string;
  dir: string;
  localImports: Map<string, { specifier: string; imported: string; typeOnly: boolean; dynamic: boolean }>;
  fileImports: ImportEdge[];
  fileExports: ExportRecord[];
  fileComponentRefs: ComponentReference[];
}

export async function buildProjectIndex(
  acceptedFiles: Array<{ relativePath: string; content: Buffer }>,
  snapshotId: string | null,
): Promise<ProjectIndex> {
  const acceptedSet = new Set(acceptedFiles.map(f => f.relativePath));
  const scriptFiles = acceptedFiles.filter(f => /\.(jsx|tsx|js|ts)$/i.test(f.relativePath));
  const htmlFiles = acceptedFiles.filter(f => /\.(html|htm)$/i.test(f.relativePath));
  const configFiles = acceptedFiles.filter(f => f.relativePath === 'tsconfig.json' || f.relativePath === 'jsconfig.json');

  const fileStatuses: ProjectIndexFileStatus[] = [];
  const parseErrors: ProjectIndexParseError[] = [];
  const imports: ImportEdge[] = [];
  const exports: ExportRecord[] = [];
  const componentRefs: ComponentReference[] = [];
  const routeCandidates: RouteCandidate[] = [];
  const allTargets: ProjectIndexTarget[] = [];
  const limitsHit: string[] = [];

  let aliasConfig: { baseUrl?: string; paths?: Record<string, string[]> } | null = null;
  for (const cf of configFiles) {
    const text = cf.content.toString('utf8');
    aliasConfig = parseAliasConfig(text);
    if (!aliasConfig) {
      fileStatuses.push({ relativePath: cf.relativePath, status: 'ignored-non-script', reason: 'config-unavailable', byteLength: cf.content.length });
    } else {
      fileStatuses.push({ relativePath: cf.relativePath, status: 'ignored-non-script', reason: 'config-metadata', byteLength: cf.content.length });
    }
  }
  if (!aliasConfig && configFiles.length > 0) {
    limitsHit.push('aliasConfig:unavailable');
  }

  for (const hf of htmlFiles) {
    fileStatuses.push({ relativePath: hf.relativePath, status: 'ignored-non-script', reason: 'html-file', byteLength: hf.content.length });
  }

  const analyses = new Map<string, FileAnalysis>();

  for (const sf of scriptFiles) {
    const source = sf.content.toString('utf8');
    const extraction = extractReactSourceTargets(source, sf.relativePath);

    if (extraction.status === 'error') {
      fileStatuses.push({ relativePath: sf.relativePath, status: 'parse-error', reason: extraction.code, byteLength: sf.content.length });
      parseErrors.push({ file: sf.relativePath, message: extraction.message });
      continue;
    }

    if (extraction.snapshot.completeness.status === 'partial') {
      fileStatuses.push({ relativePath: sf.relativePath, status: 'parsed', reason: 'partial', byteLength: sf.content.length });
      for (const r of extraction.snapshot.completeness.reasons) {
        if (!limitsHit.includes(r)) limitsHit.push(r);
      }
    } else {
      fileStatuses.push({ relativePath: sf.relativePath, status: 'parsed', reason: null, byteLength: sf.content.length });
    }

    for (const t of extraction.snapshot.targets) {
      allTargets.push({ ...t, projectId: makeProjectId(snapshotId, t, sf.relativePath) });
    }

    let ast: File;
    try {
      ast = parse(source, {
        sourceType: 'module',
        allowImportExportEverywhere: true,
        allowReturnOutsideFunction: true,
        plugins: ['jsx', 'typescript'],
        strictMode: false,
        errorRecovery: true,
      });
    } catch (e) {
      parseErrors.push({ file: sf.relativePath, message: e instanceof Error ? e.message : String(e) });
      continue;
    }

    const dir = sf.relativePath.includes('/') ? sf.relativePath.slice(0, sf.relativePath.lastIndexOf('/')) : '';
    const localImports = new Map<string, { specifier: string; imported: string; typeOnly: boolean; dynamic: boolean }>();
    const fileImports: ImportEdge[] = [];
    const fileExports: ExportRecord[] = [];
    const fileComponentRefs: ComponentReference[] = [];

    function walk(node: Node) {
      if (!node || typeof node !== 'object') return;
      if (Array.isArray(node)) {
        for (const n of node) walk(n);
        return;
      }
      if (node.type === 'ImportDeclaration') {
        const spec = node.source.value;
        const isTypeOnly = node.importKind === 'type';
        for (const specNode of node.specifiers) {
          const local = specNode.local.name;
          const imported = specNode.type === 'ImportSpecifier'
            ? (specNode.imported.type === 'Identifier' ? specNode.imported.name : specNode.imported.value)
            : (specNode.type === 'ImportDefaultSpecifier' ? 'default' : '*');
          localImports.set(local, { specifier: spec, imported, typeOnly: isTypeOnly, dynamic: false });
        }
        const edge: ImportEdge = { from: sf.relativePath, specifier: spec, resolvedPath: null, status: 'unresolved', cycle: false, isDynamic: false, typeOnly: isTypeOnly };
        imports.push(edge);
        fileImports.push(edge);
      } else if (node.type === 'ExportNamedDeclaration' && node.source) {
        const spec = node.source.value;
        for (const e of getExportNames(node)) {
          const exp: ExportRecord = { file: sf.relativePath, name: e.exported, localName: e.local, kind: 'named', targetModule: spec };
          exports.push(exp);
          fileExports.push(exp);
        }
      } else if (node.type === 'ExportAllDeclaration') {
        const exp: ExportRecord = { file: sf.relativePath, name: '*', localName: null, kind: 'star', targetModule: node.source.value };
        exports.push(exp);
        fileExports.push(exp);
      } else if (node.type === 'ExportDefaultDeclaration') {
        const name = getDefaultExportName(node);
        const exp: ExportRecord = { file: sf.relativePath, name: 'default', localName: name, kind: 'default' };
        exports.push(exp);
        fileExports.push(exp);
      } else if (node.type === 'ExportNamedDeclaration' && !node.source) {
        for (const e of getExportNames(node)) {
          const exp: ExportRecord = { file: sf.relativePath, name: e.exported, localName: e.local, kind: 'named' };
          exports.push(exp);
          fileExports.push(exp);
        }
      } else if (node.type === 'CallExpression') {
        const callee = node.callee;
        if ((callee.type === 'Import' || callee.type === 'ImportExpression') || (callee.type === 'Identifier' && callee.name === 'import')) {
          const arg = node.arguments[0];
          let spec: string | null = null;
          if (arg?.type === 'StringLiteral') {
            spec = arg.value;
          } else if (arg?.type === 'TemplateLiteral') {
            spec = 'dynamic-template';
          } else {
            spec = 'dynamic';
          }
          const edge: ImportEdge = { from: sf.relativePath, specifier: spec, resolvedPath: null, status: 'dynamic', cycle: false, isDynamic: true };
          if (spec && spec !== 'dynamic' && spec !== 'dynamic-template') {
            const resolved = resolveFile(dir, spec, acceptedSet);
            if (resolved) edge.resolvedPath = resolved;
          }
          imports.push(edge);
          fileImports.push(edge);
        } else if (callee.type === 'Identifier' && callee.name === 'require') {
          const arg = node.arguments[0];
          if (arg?.type === 'StringLiteral') {
            const spec = arg.value;
            const edge: ImportEdge = { from: sf.relativePath, specifier: spec, resolvedPath: null, status: 'dynamic', cycle: false, isDynamic: true };
            const resolved = resolveFile(dir, spec, acceptedSet);
            if (resolved) edge.resolvedPath = resolved;
            imports.push(edge);
            fileImports.push(edge);
          }
        }
      } else if (node.type === 'ImportExpression') {
        const arg = node.source;
        let spec: string | null = null;
        if (arg?.type === 'StringLiteral') {
          spec = arg.value;
        } else if (arg?.type === 'TemplateLiteral') {
          spec = 'dynamic-template';
        } else {
          spec = 'dynamic';
        }
        const edge: ImportEdge = { from: sf.relativePath, specifier: spec, resolvedPath: null, status: 'dynamic', cycle: false, isDynamic: true };
        if (spec && spec !== 'dynamic' && spec !== 'dynamic-template') {
          const resolved = resolveFile(dir, spec, acceptedSet);
          if (resolved) edge.resolvedPath = resolved;
        }
        imports.push(edge);
        fileImports.push(edge);
      } else if (node.type === 'JSXElement') {
        const tag = getComponentTagName(node.openingElement);
        if (tag && !isNativeElement(tag)) {
          const loc = getJsxLoc(node.openingElement, sf.relativePath);
          const ref: ComponentReference = { file: sf.relativePath, tag, status: 'unresolved', targetFile: null, targetExport: null, loc };
          componentRefs.push(ref);
          fileComponentRefs.push(ref);
        }
      }
      for (const key of Object.keys(node)) {
        const child = (node as unknown as Record<string, unknown>)[key];
        if (child && typeof child === 'object') walk(child as Node);
      }
    }
    walk(ast.program);

    analyses.set(sf.relativePath, {
      source,
      relativePath: sf.relativePath,
      dir,
      localImports,
      fileImports,
      fileExports,
      fileComponentRefs,
    });
  }

  for (const edge of imports) {
    if (edge.isDynamic) {
      if (!edge.resolvedPath && !['dynamic', 'dynamic-template'].includes(edge.specifier)) {
        if (aliasConfig) {
          const resolved = resolveAlias(edge.specifier, aliasConfig, acceptedSet);
          if (resolved === 'ambiguous') {
            edge.status = 'ambiguous';
          } else if (resolved) {
            edge.resolvedPath = resolved;
          }
        }
      }
      continue;
    }
    const fromFile = analyses.get(edge.from);
    const dir = fromFile?.dir ?? '';
    let resolved = resolveFile(dir, edge.specifier, acceptedSet);
    if (resolved === 'ambiguous') {
      edge.status = 'ambiguous';
    } else if (!resolved && aliasConfig) {
      resolved = resolveAlias(edge.specifier, aliasConfig, acceptedSet);
      if (resolved === 'ambiguous') {
        edge.status = 'ambiguous';
      }
    }
    if (resolved && resolved !== 'ambiguous') {
      edge.resolvedPath = resolved;
      edge.status = 'resolved';
    } else if (isExternalSpecifier(edge.specifier)) {
      edge.status = 'external';
    } else if (edge.status !== 'ambiguous') {
      edge.status = 'unresolved';
    }
  }

  const importGraph = new Map<string, Set<string>>();
  for (const edge of imports) {
    if (edge.resolvedPath) {
      const set = importGraph.get(edge.from) ?? new Set();
      set.add(edge.resolvedPath);
      importGraph.set(edge.from, set);
    }
  }
  function hasCycle(from: string, to: string, visited = new Set<string>()): boolean {
    if (from === to) return true;
    if (visited.has(from)) return false;
    visited.add(from);
    const deps = importGraph.get(from);
    if (!deps) return false;
    for (const dep of deps) {
      if (hasCycle(dep, to, visited)) return true;
    }
    return false;
  }
  for (const edge of imports) {
    if (edge.resolvedPath && hasCycle(edge.resolvedPath, edge.from)) {
      edge.cycle = true;
    }
  }

  const exportsByModule = new Map<string, ExportRecord[]>();
  for (const e of exports) {
    const list = exportsByModule.get(e.file) ?? [];
    list.push(e);
    exportsByModule.set(e.file, list);
  }

  for (const ref of componentRefs) {
    const analysis = analyses.get(ref.file);
    if (!analysis) continue;
    let resolved = false;

    for (const [local, info] of analysis.localImports) {
      if (ref.tag === local || ref.tag.startsWith(local + '.')) {
        const importEdge = analysis.fileImports.find(e => e.specifier === info.specifier && e.resolvedPath);
        if (importEdge?.resolvedPath) {
          const targetExports = exportsByModule.get(importEdge.resolvedPath) ?? [];
          const importedName = info.imported === 'default' ? 'default' : info.imported;
          const matching = targetExports.filter(e => e.name === importedName);
          if (matching.length === 1) {
            ref.status = 'resolved';
            ref.targetFile = importEdge.resolvedPath;
            ref.targetExport = matching[0].name;
            resolved = true;
          } else if (matching.length > 1) {
            ref.status = 'ambiguous';
            resolved = true;
          }
        } else if (importEdge?.status === 'external') {
          ref.status = 'external';
          resolved = true;
        } else if (importEdge?.status === 'dynamic') {
          ref.status = 'dynamic';
          resolved = true;
        }
        if (resolved) break;
      }
      if (!resolved) {
        const localExports = exportsByModule.get(ref.file) ?? [];
        const matching = localExports.filter(e => e.name === ref.tag);
        if (matching.length === 1) {
          ref.status = 'local';
          ref.targetFile = ref.file;
          ref.targetExport = matching[0].name;
        } else if (matching.length > 1) {
          ref.status = 'ambiguous';
        }
      }
    }
  } // close for (const ref of componentRefs)

  // Route discovery
  for (const sf of scriptFiles) {
    const source = sf.content.toString('utf8');
    try {
      const ast = parse(source, { sourceType: 'module', plugins: ['jsx', 'typescript'], errorRecovery: true });
      function scanRoutes(node: Node) {
        if (!node || typeof node !== 'object') return;
        if (Array.isArray(node)) { for (const n of node) scanRoutes(n); return; }
        if (node.type === 'JSXElement' && node.openingElement.name.type === 'JSXIdentifier' && node.openingElement.name.name === 'Route') {
          const pathAttr = node.openingElement.attributes.find(
            (a): a is JSXAttribute => a.type === 'JSXAttribute' && a.name.type === 'JSXIdentifier' && a.name.name === 'path',
          );
          const pathVal = pathAttr && pathAttr.value && pathAttr.value.type === 'StringLiteral' ? pathAttr.value.value : null;
          const elementAttr = node.openingElement.attributes.find(
            (a): a is JSXAttribute => a.type === 'JSXAttribute' && a.name.type === 'JSXIdentifier' && a.name.name === 'element',
          );
          const elemVal = elementAttr ? 'static' : 'dynamic';
          if (pathVal) {
            routeCandidates.push({ path: pathVal, file: sf.relativePath, element: elemVal, loc: getJsxLoc(node.openingElement, sf.relativePath) });
          }
        }
        for (const key of Object.keys(node)) {
          const child = (node as unknown as Record<string, unknown>)[key];
          if (child && typeof child === 'object') scanRoutes(child as Node);
        }
      }
      scanRoutes(ast.program);
    } catch {}
  }

  const externalImportCount = imports.filter(e => e.status === 'external').length;

  const hasInternalIssue = imports.some(e =>
    !e.isDynamic &&
    !isExternalSpecifier(e.specifier) &&
    (e.status === 'unresolved' || e.status === 'ambiguous' || e.status === 'dynamic')
  );

  const hasExtractorPartial = fileStatuses.some(f => f.reason === 'partial');

  const result: ProjectIndex = {
    snapshotId,
    completeness: (parseErrors.length > 0 || hasInternalIssue || hasExtractorPartial) ? 'partial' : 'complete',
    files: fileStatuses,
    parseErrors,
    imports,
    exports,
    componentReferences: componentRefs,
    targets: allTargets,
    limitsHit,
    aliasConfig: aliasConfig ? 'available' : 'unavailable',
    externalImportCount,
    routeCandidates,
  };
  return result;
}