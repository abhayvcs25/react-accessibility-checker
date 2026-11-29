import { parse } from '@babel/parser';
import type {
  ArrowFunctionExpression,
  BlockStatement,
  Expression,
  File,
  FunctionDeclaration,
  FunctionExpression,
  JSXAttribute,
  JSXElement,
  JSXExpressionContainer,
  JSXFragment,
  JSXIdentifier,
  JSXOpeningElement,
  JSXSpreadAttribute,
  JSXText,
  Node,
  ObjectPattern,
  ReturnStatement,
  Statement,
} from '@babel/types';
import type { ProjectIndex, ReactSourceLocation } from '../types/reactProject.js';

// Note: analyzeHtml in checker.ts remains the single-document entry.

export interface ProjectionOmission {
  reason: string;
  file: string;
  line?: number;
  column?: number;
  detail?: string;
}

export interface SourceMappingEntry {
  generatedPath: string;
  sourceFile: string;
  startLine: number;
  startColumn: number;
  endLine: number;
  endColumn: number;
}

export interface ProjectionArtifact {
  id: string;
  file: string;
  inputKind: 'native-html' | 'static-projection';
  shell: 'user-html' | 'generated';
  rootKind: 'native-html' | 'route-candidate' | 'unreferenced-module';
  routePath?: string;
  html: string;
  ibmStatus: 'scanned' | 'not_scanned' | 'error';
  omissions: ProjectionOmission[];
  sourceMapping: SourceMappingEntry[] | 'unavailable';
}

export interface StaticProjectionResult {
  artifacts: ProjectionArtifact[];
  skippedRoots: ProjectionOmission[];
  pageRoots: 'resolved' | 'none' | 'ambiguous';
}

const MAX_PROJECTIONS = 20;
const MAX_INLINE_DEPTH = 3;

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeAttr(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const INTRINSIC_ELEMENTS = new Set([
  'a', 'abbr', 'address', 'area', 'article', 'aside', 'audio',
  'b', 'base', 'bdi', 'bdo', 'blockquote', 'body', 'br', 'button',
  'canvas', 'caption', 'cite', 'code', 'col', 'colgroup', 'data',
  'datalist', 'dd', 'del', 'details', 'dfn', 'dialog', 'div', 'dl', 'dt',
  'em', 'embed', 'fieldset', 'figcaption', 'figure', 'footer', 'form',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'head', 'header', 'hgroup', 'hr', 'html',
  'i', 'iframe', 'img', 'input', 'ins', 'kbd', 'label', 'legend', 'li',
  'link', 'main', 'map', 'mark', 'menu', 'meta', 'meter', 'nav', 'noscript',
  'object', 'ol', 'optgroup', 'option', 'output', 'p', 'param', 'picture',
  'pre', 'progress', 'q', 'rp', 'rt', 'ruby', 's', 'samp', 'script',
  'section', 'select', 'slot', 'small', 'source', 'span', 'strong', 'style',
  'sub', 'summary', 'sup', 'table', 'tbody', 'td', 'template', 'textarea',
  'tfoot', 'th', 'thead', 'time', 'title', 'tr', 'track', 'u', 'ul',
  'var', 'video', 'wbr',
]);

const VOID_ELEMENTS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input',
  'link', 'meta', 'param', 'source', 'track', 'wbr',
]);

const REACT_ATTR_MAP: Record<string, string> = {
  className: 'class',
  htmlFor: 'for',
  tabIndex: 'tabindex',
};

const ALLOWED_ATTRS = new Set([
  'alt', 'href', 'src', 'type', 'placeholder', 'id', 'role', 'title',
  'tabindex', 'class', 'for', 'name', 'value', 'disabled', 'required',
  'readonly', 'checked', 'selected', 'multiple', 'autocomplete',
  'autofocus', 'form', 'action', 'method', 'enctype', 'target',
  'rel', 'download', 'width', 'height', 'loading', 'decoding',
  'lang', 'dir', 'hidden', 'draggable', 'spellcheck',
  'translate', 'contenteditable', 'accesskey',
]);

function isAllowedAttribute(htmlName: string): boolean {
  const lower = htmlName.toLowerCase();
  if (lower.startsWith('aria-')) return true;
  if (lower.startsWith('data-')) return true;
  return ALLOWED_ATTRS.has(lower);
}

function convertReactAttr(name: string): string {
  if (REACT_ATTR_MAP[name]) return REACT_ATTR_MAP[name];
  return name.toLowerCase();
}

function makeLoc(node: Node, file: string): ReactSourceLocation | undefined {
  if (!node.loc) return undefined;
  return {
    file,
    startLine: node.loc.start.line,
    startColumn: node.loc.start.column,
    endLine: node.loc.end.line,
    endColumn: node.loc.end.column,
    startOffset: node.start ?? 0,
    endOffset: node.end ?? 0,
  };
}

function parseFileAst(source: string): File | null {
  try {
    return parse(source, {
      sourceType: 'module',
      plugins: ['jsx', 'typescript'],
      errorRecovery: true,
    });
  } catch {
    return null;
  }
}

interface ParsedComponentDef {
  params: Array<Node>;
  jsx: JSXElement | JSXFragment | null;
  isDynamicBody: boolean;
}

function hasHookCall(node: Node): boolean {
  let found = false;
  function walk(n: unknown): void {
    if (found || !n || typeof n !== 'object') return;
    if (Array.isArray(n)) {
      for (const item of n) walk(item);
      return;
    }
    const obj = n as Record<string, unknown>;
    if (obj.type === 'CallExpression') {
      const callee = obj.callee as Record<string, unknown> | undefined;
      if (callee?.type === 'Identifier' && typeof callee.name === 'string' && /^use[A-Z0-9]/.test(callee.name)) {
        found = true;
        return;
      }
    }
    for (const key of Object.keys(obj)) {
      if (key === 'loc' || key === 'start' || key === 'end') continue;
      walk(obj[key]);
    }
  }
  walk(node);
  return found;
}

function countReturns(block: BlockStatement): { count: number; singleReturn: ReturnStatement | null } {
  let count = 0;
  let singleReturn: ReturnStatement | null = null;
  function walk(stmt: Statement): void {
    if (stmt.type === 'ReturnStatement') {
      count++;
      singleReturn = stmt;
      return;
    }
    if (stmt.type === 'BlockStatement') {
      for (const s of stmt.body) walk(s);
    } else if (stmt.type === 'IfStatement') {
      walk(stmt.consequent);
      if (stmt.alternate) walk(stmt.alternate);
    }
  }
  for (const stmt of block.body) {
    walk(stmt);
  }
  return { count, singleReturn };
}

function unwrapJsx(expr: Expression | null | undefined): JSXElement | JSXFragment | null {
  if (!expr) return null;
  if (expr.type === 'JSXElement' || expr.type === 'JSXFragment') return expr;
  if (expr.type === 'ParenthesizedExpression') return unwrapJsx(expr.expression);
  return null;
}

function extractComponentFromFunction(
  fn: FunctionDeclaration | FunctionExpression | ArrowFunctionExpression,
): ParsedComponentDef {
  if (hasHookCall(fn)) {
    return { params: fn.params, jsx: null, isDynamicBody: true };
  }
  if (fn.body.type === 'BlockStatement') {
    const { count, singleReturn } = countReturns(fn.body);
    if (count !== 1 || !singleReturn) {
      return { params: fn.params, jsx: null, isDynamicBody: true };
    }
    const jsx = unwrapJsx(singleReturn.argument);
    if (!jsx) {
      return { params: fn.params, jsx: null, isDynamicBody: true };
    }
    return { params: fn.params, jsx, isDynamicBody: false };
  }
  const jsx = unwrapJsx(fn.body);
  return { params: fn.params, jsx, isDynamicBody: jsx === null };
}

function findExportedComponent(ast: File, exportName: string): ParsedComponentDef | null {
  for (const stmt of ast.program.body) {
    if (exportName === 'default' && stmt.type === 'ExportDefaultDeclaration') {
      const decl = stmt.declaration;
      if (decl.type === 'FunctionDeclaration' || decl.type === 'ArrowFunctionExpression' || decl.type === 'FunctionExpression') {
        return extractComponentFromFunction(decl);
      }
      if (decl.type === 'Identifier') {
        return findLocalComponent(ast, decl.name);
      }
    }
    if (stmt.type === 'ExportNamedDeclaration') {
      if (stmt.declaration?.type === 'FunctionDeclaration' && stmt.declaration.id?.name === exportName) {
        return extractComponentFromFunction(stmt.declaration);
      }
      if (stmt.declaration?.type === 'VariableDeclaration') {
        for (const d of stmt.declaration.declarations) {
          if (d.id.type === 'Identifier' && d.id.name === exportName && d.init) {
            if (d.init.type === 'ArrowFunctionExpression' || d.init.type === 'FunctionExpression') {
              return extractComponentFromFunction(d.init);
            }
          }
        }
      }
    }
  }
  return findLocalComponent(ast, exportName);
}

function findLocalComponent(ast: File, name: string): ParsedComponentDef | null {
  for (const stmt of ast.program.body) {
    if (stmt.type === 'FunctionDeclaration' && stmt.id?.name === name) {
      return extractComponentFromFunction(stmt);
    }
    if (stmt.type === 'VariableDeclaration') {
      for (const d of stmt.declarations) {
        if (d.id.type === 'Identifier' && d.id.name === name && d.init) {
          if (d.init.type === 'ArrowFunctionExpression' || d.init.type === 'FunctionExpression') {
            return extractComponentFromFunction(d.init);
          }
        }
      }
    }
  }
  return null;
}

function findFirstRootJsx(ast: File): JSXElement | JSXFragment | null {
  // Prefer default export, then first named export component, then first JSX in file
  for (const stmt of ast.program.body) {
    if (stmt.type === 'ExportDefaultDeclaration') {
      const comp = findExportedComponent(ast, 'default');
      if (comp?.jsx) return comp.jsx;
    }
  }
  for (const stmt of ast.program.body) {
    if (stmt.type === 'ExportNamedDeclaration') {
      if (stmt.declaration?.type === 'FunctionDeclaration') {
        const comp = extractComponentFromFunction(stmt.declaration);
        if (comp.jsx) return comp.jsx;
      }
      if (stmt.declaration?.type === 'VariableDeclaration') {
        for (const d of stmt.declaration.declarations) {
          if (d.init && (d.init.type === 'ArrowFunctionExpression' || d.init.type === 'FunctionExpression')) {
            const comp = extractComponentFromFunction(d.init);
            if (comp.jsx) return comp.jsx;
          }
        }
      }
    }
  }
  let found: JSXElement | JSXFragment | null = null;
  function walk(node: unknown): void {
    if (found || !node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const item of node) walk(item);
      return;
    }
    const n = node as Record<string, unknown>;
    if (n.type === 'JSXElement' || n.type === 'JSXFragment') {
      found = node as JSXElement | JSXFragment;
      return;
    }
    for (const key of Object.keys(n)) {
      if (key === 'loc' || key === 'start' || key === 'end') continue;
      walk(n[key]);
    }
  }
  walk(ast.program);
  return found;
}

function hasDynamicTopLevelJsxBody(ast: File): boolean {
  let hasAnyJsx = false;
  let hasDynamic = false;
  function walk(node: unknown): void {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const item of node) walk(item);
      return;
    }
    const n = node as Record<string, unknown>;
    if (n.type === 'JSXElement' || n.type === 'JSXFragment') {
      hasAnyJsx = true;
    }
    if (n.type === 'JSXExpressionContainer') {
      hasDynamic = true;
    }
    for (const key of Object.keys(n)) {
      if (key === 'loc' || key === 'start' || key === 'end') continue;
      walk(n[key]);
    }
  }
  walk(ast.program);
  return !hasAnyJsx && hasDynamic;
}

interface PropSubstitutionResult {
  ok: boolean;
  props: Map<string, string>;
  propsObjName: string | null;
}

function buildPropSubstitution(
  params: Node[],
  callSiteAttrs: Array<JSXAttribute | JSXSpreadAttribute>,
): PropSubstitutionResult {
  if (params.length === 0) {
    return { ok: true, props: new Map(), propsObjName: null };
  }
  if (params.length > 1) {
    return { ok: false, props: new Map(), propsObjName: null };
  }

  const callProps = new Map<string, string>();
  for (const attr of callSiteAttrs) {
    if (attr.type === 'JSXSpreadAttribute') {
      return { ok: false, props: new Map(), propsObjName: null };
    }
    if (attr.name.type === 'JSXIdentifier') {
      if (attr.value?.type === 'StringLiteral') {
        callProps.set(attr.name.name, attr.value.value);
      } else if (attr.value?.type === 'JSXExpressionContainer' && attr.value.expression.type === 'StringLiteral') {
        callProps.set(attr.name.name, attr.value.expression.value);
      }
    }
  }

  const param = params[0];
  if (param.type === 'Identifier') {
    return { ok: true, props: callProps, propsObjName: param.name };
  }
  if (param.type === 'ObjectPattern') {
    const destructured = new Map<string, string>();
    for (const prop of (param as ObjectPattern).properties) {
      if (prop.type === 'RestElement') {
        return { ok: false, props: new Map(), propsObjName: null };
      }
      if (prop.type === 'ObjectProperty' && prop.key.type === 'Identifier') {
        const keyName = prop.key.name;
        const localName = prop.value.type === 'Identifier' ? prop.value.name : null;
        if (!localName) {
          return { ok: false, props: new Map(), propsObjName: null };
        }
        const val = callProps.get(keyName);
        if (val !== undefined) {
          destructured.set(localName, val);
        }
      }
    }
    return { ok: true, props: destructured, propsObjName: null };
  }

  return { ok: false, props: new Map(), propsObjName: null };
}

function resolveLiteralAttr(
  attr: JSXAttribute,
  props: Map<string, string>,
  propsObjName: string | null,
): { kind: 'literal'; value: string } | { kind: 'ignored' } | { kind: 'dynamic' } {
  if (!attr.value) {
    return { kind: 'literal', value: '' };
  }
  if (attr.value.type === 'StringLiteral') {
    return { kind: 'literal', value: attr.value.value };
  }
  if (attr.value.type === 'JSXExpressionContainer') {
    const expr = attr.value.expression;
    if (expr.type === 'StringLiteral') {
      return { kind: 'literal', value: expr.value };
    }
    if (expr.type === 'NumericLiteral') {
      return { kind: 'literal', value: String(expr.value) };
    }
    if (expr.type === 'BooleanLiteral') {
      return { kind: 'literal', value: String(expr.value) };
    }
    if (expr.type === 'Identifier' && !propsObjName && props.has(expr.name)) {
      return { kind: 'literal', value: props.get(expr.name)! };
    }
    if (
      expr.type === 'MemberExpression' &&
      propsObjName &&
      expr.object.type === 'Identifier' &&
      expr.object.name === propsObjName &&
      expr.property.type === 'Identifier' &&
      props.has(expr.property.name)
    ) {
      return { kind: 'literal', value: props.get(expr.property.name)! };
    }
    return { kind: 'dynamic' };
  }
  return { kind: 'dynamic' };
}

interface ProjectionContext {
  index: ProjectIndex;
  acceptedFiles: Map<string, string>;
  astCache: Map<string, File | null>;
  omissions: ProjectionOmission[];
  sourceMappings: SourceMappingEntry[];
}

function getCachedAst(ctx: ProjectionContext, file: string): File | null {
  if (!ctx.astCache.has(file)) {
    const source = ctx.acceptedFiles.get(file);
    ctx.astCache.set(file, source ? parseFileAst(source) : null);
  }
  return ctx.astCache.get(file) ?? null;
}

function getTagName(opening: JSXOpeningElement): string | null {
  if (opening.name.type === 'JSXIdentifier') return opening.name.name;
  if (opening.name.type === 'JSXMemberExpression') {
    const obj = opening.name.object.type === 'JSXIdentifier' ? opening.name.object.name : 'Member';
    return `${obj}.${opening.name.property.name}`;
  }
  return null;
}

function serializeJsxNode(
  node: JSXElement | JSXFragment | JSXText | JSXExpressionContainer,
  currentFile: string,
  domPrefix: string,
  siblingCounts: Map<string, number>,
  props: Map<string, string>,
  propsObjName: string | null,
  depth: number,
  visiting: Set<string>,
  ctx: ProjectionContext,
): string {
  if (node.type === 'JSXText') {
    const normalized = node.value.replace(/\s+/g, ' ').trim();
    return normalized ? escapeHtml(normalized) : '';
  }

  if (node.type === 'JSXExpressionContainer') {
    const expr = node.expression;
    const loc = makeLoc(node, currentFile);
    if (expr.type === 'StringLiteral') {
      return escapeHtml(expr.value);
    }
    if (expr.type === 'NumericLiteral') {
      return String(expr.value);
    }
    if (expr.type === 'Identifier' && !propsObjName && props.has(expr.name)) {
      return escapeHtml(props.get(expr.name)!);
    }
    if (
      expr.type === 'MemberExpression' &&
      propsObjName &&
      expr.object.type === 'Identifier' &&
      expr.object.name === propsObjName &&
      expr.property.type === 'Identifier' &&
      props.has(expr.property.name)
    ) {
      return escapeHtml(props.get(expr.property.name)!);
    }
    if (expr.type === 'LogicalExpression' || expr.type === 'ConditionalExpression') {
      ctx.omissions.push({
        reason: 'dynamic-branch',
        file: currentFile,
        line: loc?.startLine,
        column: loc?.startColumn,
      });
      return '';
    }
    ctx.omissions.push({
      reason: 'dynamic-expression',
      file: currentFile,
      line: loc?.startLine,
      column: loc?.startColumn,
    });
    return '';
  }

  if (node.type === 'JSXFragment') {
    let html = '';
    for (const child of node.children) {
      if (child.type === 'JSXElement' || child.type === 'JSXFragment' || child.type === 'JSXText' || child.type === 'JSXExpressionContainer') {
        html += serializeJsxNode(child, currentFile, domPrefix, siblingCounts, props, propsObjName, depth, visiting, ctx);
      }
    }
    return html;
  }

  // JSXElement
  const opening = node.openingElement;
  const tagName = getTagName(opening);
  const loc = makeLoc(opening, currentFile);
  if (!tagName) return '';

  // Check spread attributes
  const hasSpread = opening.attributes.some((a) => a.type === 'JSXSpreadAttribute');
  if (hasSpread) {
    ctx.omissions.push({
      reason: 'spread-attributes',
      file: currentFile,
      line: loc?.startLine,
      column: loc?.startColumn,
    });
    return '';
  }

  // Non-intrinsic (component tag)
  if (!/^[a-z][a-z0-9-]*$/.test(tagName) || !INTRINSIC_ELEMENTS.has(tagName)) {
    const ref =
      ctx.index.componentReferences.find(
        (r) =>
          r.file === currentFile &&
          r.tag === tagName &&
          (!loc || (r.loc.startLine === loc.startLine && r.loc.startColumn === loc.startColumn)),
      ) ??
      ctx.index.componentReferences.find((r) => r.file === currentFile && r.tag === tagName);

    if (!ref || (ref.status !== 'resolved' && ref.status !== 'local') || !ref.targetFile || !ref.targetExport) {
      ctx.omissions.push({
        reason: 'unexpanded-component',
        file: currentFile,
        line: loc?.startLine,
        column: loc?.startColumn,
        detail: tagName,
      });
      return '';
    }

    const compKey = `${ref.targetFile}#${ref.targetExport}`;
    if (visiting.has(compKey)) {
      ctx.omissions.push({
        reason: 'cycle',
        file: currentFile,
        line: loc?.startLine,
        column: loc?.startColumn,
        detail: tagName,
      });
      return '';
    }

    if (depth >= MAX_INLINE_DEPTH) {
      ctx.omissions.push({
        reason: 'unexpanded-component',
        file: currentFile,
        line: loc?.startLine,
        column: loc?.startColumn,
        detail: `${tagName} (inline-depth-limit)`,
      });
      return '';
    }

    const targetAst = getCachedAst(ctx, ref.targetFile);
    const compDef = targetAst ? findExportedComponent(targetAst, ref.targetExport) : null;
    if (!compDef || compDef.isDynamicBody || !compDef.jsx) {
      ctx.omissions.push({
        reason: compDef?.isDynamicBody ? 'dynamic-body' : 'unexpanded-component',
        file: currentFile,
        line: loc?.startLine,
        column: loc?.startColumn,
        detail: tagName,
      });
      return '';
    }

    const sub = buildPropSubstitution(compDef.params, opening.attributes);
    if (!sub.ok) {
      ctx.omissions.push({
        reason: 'unexpanded-component',
        file: currentFile,
        line: loc?.startLine,
        column: loc?.startColumn,
        detail: tagName,
      });
      return '';
    }

    const nextVisiting = new Set(visiting);
    nextVisiting.add(compKey);
    const omissionsBefore = ctx.omissions.length;
    const inlinedHtml = serializeJsxNode(
      compDef.jsx,
      ref.targetFile,
      domPrefix,
      siblingCounts,
      sub.props,
      sub.propsObjName,
      depth + 1,
      nextVisiting,
      ctx,
    );
    if (!inlinedHtml.trim() && ctx.omissions.length > omissionsBefore) {
      ctx.omissions.push({
        reason: 'dynamic-body',
        file: currentFile,
        line: loc?.startLine,
        column: loc?.startColumn,
        detail: tagName,
      });
    }
    return inlinedHtml;
  }

  // Intrinsic HTML element
  const lowerTag = tagName.toLowerCase();
  const nextIndex = (siblingCounts.get(lowerTag) ?? 0) + 1;
  siblingCounts.set(lowerTag, nextIndex);
  const currentDomPath = `${domPrefix}/${lowerTag}[${nextIndex}]`;

  const attrs: string[] = [];
  for (const attr of opening.attributes) {
    if (attr.type !== 'JSXAttribute' || attr.name.type !== 'JSXIdentifier') continue;
    const rawName = attr.name.name;
    if (rawName.startsWith('on') || rawName === 'style') {
      continue;
    }
    const htmlName = convertReactAttr(rawName);
    if (!isAllowedAttribute(htmlName)) continue;
    const resolved = resolveLiteralAttr(attr, props, propsObjName);
    if (resolved.kind === 'literal') {
      attrs.push(`${htmlName}="${escapeAttr(resolved.value)}"`);
    } else if (resolved.kind === 'dynamic') {
      ctx.omissions.push({
        reason: 'dynamic-attribute',
        file: currentFile,
        line: loc?.startLine,
        column: loc?.startColumn,
        detail: rawName,
      });
    }
  }

  if (loc) {
    ctx.sourceMappings.push({
      generatedPath: currentDomPath,
      sourceFile: currentFile,
      startLine: loc.startLine,
      startColumn: loc.startColumn,
      endLine: loc.endLine,
      endColumn: loc.endColumn,
    });
  }

  const attrsStr = attrs.length > 0 ? ` ${attrs.join(' ')}` : '';
  if (VOID_ELEMENTS.has(lowerTag)) {
    return `<${lowerTag}${attrsStr}>`;
  }

  const childCounts = new Map<string, number>();
  const omissionsBeforeChildren = ctx.omissions.length;
  let childrenHtml = '';
  let hadChildren = false;
  for (const child of node.children) {
    if (child.type === 'JSXElement' || child.type === 'JSXFragment' || child.type === 'JSXText' || child.type === 'JSXExpressionContainer') {
      if (child.type !== 'JSXText' || child.value.trim() !== '') {
        hadChildren = true;
      }
      childrenHtml += serializeJsxNode(
        child,
        currentFile,
        currentDomPath,
        childCounts,
        props,
        propsObjName,
        depth,
        visiting,
        ctx,
      );
    }
  }

  // If an element had children that were all omitted as dynamic and has no static attributes,
  // omit the empty wrapper so we don't scan a hollow shell.
  if (hadChildren && !childrenHtml.trim() && attrs.length === 0 && ctx.omissions.length > omissionsBeforeChildren) {
    return '';
  }

  return `<${lowerTag}${attrsStr}>${childrenHtml}</${lowerTag}>`;
}

function wrapInGeneratedShell(bodyHtml: string): string {
  return `<!DOCTYPE html>
<html lang="und">
  <head><meta charset="utf-8"><title>Static projection</title></head>
  <body>
    ${bodyHtml}
  </body>
</html>`;
}

/**
 * Checks if a user HTML file contains a single empty mount node with a literal id
 * (e.g. `<div id="root"></div>`). Returns the matched tag+id or null.
 */
function findSingleEmptyMountId(html: string): string | null {
  const matches = [...html.matchAll(/<([a-z][a-z0-9-]*)\b[^>]*\bid=(["'])([^"']+)\2[^>]*>\s*<\/\1>/gi)];
  if (matches.length !== 1) return null;
  return matches[0][3] ?? null;
}

function injectIntoMount(html: string, mountId: string, bodyHtml: string): string {
  const escapedId = mountId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const regex = new RegExp(`(<([a-z][a-z0-9-]*)\\b[^>]*\\bid=(["'])${escapedId}\\3[^>]*>)\\s*(<\\/\\2>)`, 'i');
  return html.replace(regex, `$1${bodyHtml}$4`);
}

interface JsxRootCandidate {
  file: string;
  rootKind: 'route-candidate' | 'unreferenced-module';
  routePath?: string;
}

export function buildStaticProjectionResult(
  index: ProjectIndex,
  acceptedFiles: Map<string, string>,
): StaticProjectionResult {
  const artifacts: ProjectionArtifact[] = [];
  const skippedRoots: ProjectionOmission[] = [];
  const astCache = new Map<string, File | null>();

  const htmlFiles = index.files.filter((f) => f.status === 'ignored-non-script' && f.reason === 'html-file');

  // Determine JSX page roots
  const staticRoutes = index.routeCandidates.filter((r) => r.element !== 'dynamic');
  const jsxRoots: JsxRootCandidate[] = [];
  let pageRoots: 'resolved' | 'none' | 'ambiguous' = 'none';

  if (staticRoutes.length > 0) {
    pageRoots = 'resolved';
    const seen = new Set<string>();
    for (const r of staticRoutes) {
      const key = `${r.file}@@${r.path}`;
      if (!seen.has(key)) {
        seen.add(key);
        jsxRoots.push({ file: r.file, rootKind: 'route-candidate', routePath: r.path });
      }
    }
  } else {
    const importedFiles = new Set(
      index.imports
        .filter((e) => e.status === 'resolved' && e.resolvedPath)
        .map((e) => e.resolvedPath!),
    );
    const parsedScripts = index.files.filter((f) => f.status === 'parsed' && f.reason !== 'partial');
    const unreferenced = parsedScripts.filter((f) => !importedFiles.has(f.relativePath));

    if (unreferenced.length === 1) {
      pageRoots = 'resolved';
      jsxRoots.push({ file: unreferenced[0].relativePath, rootKind: 'unreferenced-module' });
    } else if (unreferenced.length > 1) {
      pageRoots = 'ambiguous';
      skippedRoots.push({
        reason: 'ambiguous-page-roots',
        file: unreferenced.map((u) => u.relativePath).join(', '),
      });
    }
  }

  // Project JSX roots (capped at MAX_PROJECTIONS)
  let projectionCount = 0;
  const projectedJsx: Array<{
    root: JsxRootCandidate;
    bodyHtml: string;
    omissions: ProjectionOmission[];
    sourceMapping: SourceMappingEntry[];
  }> = [];

  for (const root of jsxRoots) {
    if (projectionCount >= MAX_PROJECTIONS) {
      skippedRoots.push({ reason: 'projection-cap', file: root.file });
      artifacts.push({
        id: root.routePath ? `projection:${root.file}@${root.routePath}` : `projection:${root.file}`,
        file: root.file,
        inputKind: 'static-projection',
        shell: 'generated',
        rootKind: root.rootKind,
        ...(root.routePath ? { routePath: root.routePath } : {}),
        html: '',
        ibmStatus: 'not_scanned',
        omissions: [{ reason: 'projection-cap', file: root.file }],
        sourceMapping: 'unavailable',
      });
      continue;
    }

    const source = acceptedFiles.get(root.file);
    if (!source) continue;

    const ast = parseFileAst(source);
    astCache.set(root.file, ast);
    const rootJsx = ast ? findFirstRootJsx(ast) : null;
    if (!ast || !rootJsx) {
      const reason = ast && hasDynamicTopLevelJsxBody(ast) ? 'empty-projection' : 'parse-failed';
      artifacts.push({
        id: root.routePath ? `projection:${root.file}@${root.routePath}` : `projection:${root.file}`,
        file: root.file,
        inputKind: 'static-projection',
        shell: 'generated',
        rootKind: root.rootKind,
        ...(root.routePath ? { routePath: root.routePath } : {}),
        html: '',
        ibmStatus: 'not_scanned',
        omissions: [{ reason, file: root.file }],
        sourceMapping: 'unavailable',
      });
      continue;
    }

    const omissions: ProjectionOmission[] = [];
    const sourceMappings: SourceMappingEntry[] = [];
    const ctx: ProjectionContext = {
      index,
      acceptedFiles,
      astCache,
      omissions,
      sourceMappings,
    };

    const bodyHtml = serializeJsxNode(
      rootJsx,
      root.file,
      '/html[1]/body[1]',
      new Map(),
      new Map(),
      null,
      0,
      new Set([root.file]),
      ctx,
    );

    if (!bodyHtml.trim()) {
      artifacts.push({
        id: root.routePath ? `projection:${root.file}@${root.routePath}` : `projection:${root.file}`,
        file: root.file,
        inputKind: 'static-projection',
        shell: 'generated',
        rootKind: root.rootKind,
        ...(root.routePath ? { routePath: root.routePath } : {}),
        html: '',
        ibmStatus: 'not_scanned',
        omissions: [...omissions, { reason: 'empty-projection', file: root.file }],
        sourceMapping: 'unavailable',
      });
      continue;
    }

    projectedJsx.push({ root, bodyHtml, omissions, sourceMapping: sourceMappings });
    projectionCount++;
  }

  // Check if a single native HTML mount shell pairs with a single unambiguous non-empty JSX root
  let pairedHtmlFile: string | null = null;
  if (htmlFiles.length === 1 && projectedJsx.length === 1 && pageRoots === 'resolved') {
    const hf = htmlFiles[0];
    const htmlSource = acceptedFiles.get(hf.relativePath);
    const mountId = htmlSource ? findSingleEmptyMountId(htmlSource) : null;
    if (htmlSource && mountId) {
      pairedHtmlFile = hf.relativePath;
      const pj = projectedJsx[0];
      artifacts.push({
        id: pj.root.routePath ? `projection:${pj.root.file}@${pj.root.routePath}` : `projection:${pj.root.file}`,
        file: pj.root.file,
        inputKind: 'static-projection',
        shell: 'user-html',
        rootKind: pj.root.rootKind,
        ...(pj.root.routePath ? { routePath: pj.root.routePath } : {}),
        html: injectIntoMount(htmlSource, mountId, pj.bodyHtml),
        ibmStatus: 'scanned',
        omissions: pj.omissions,
        sourceMapping: 'unavailable',
      });
    }
  }

  // Native HTML artifacts (any not paired as mount shell)
  for (const hf of htmlFiles) {
    if (hf.relativePath === pairedHtmlFile) continue;
    const source = acceptedFiles.get(hf.relativePath);
    if (!source) continue;
    artifacts.push({
      id: hf.relativePath,
      file: hf.relativePath,
      inputKind: 'native-html',
      shell: 'user-html',
      rootKind: 'native-html',
      html: source,
      ibmStatus: 'scanned',
      omissions: [],
      sourceMapping: 'unavailable',
    });
  }

  // Remaining JSX projections in generated shell
  if (!pairedHtmlFile) {
    for (const pj of projectedJsx) {
      artifacts.push({
        id: pj.root.routePath ? `projection:${pj.root.file}@${pj.root.routePath}` : `projection:${pj.root.file}`,
        file: pj.root.file,
        inputKind: 'static-projection',
        shell: 'generated',
        rootKind: pj.root.rootKind,
        ...(pj.root.routePath ? { routePath: pj.root.routePath } : {}),
        html: wrapInGeneratedShell(pj.bodyHtml),
        ibmStatus: 'scanned',
        omissions: pj.omissions,
        sourceMapping: pj.sourceMapping.length > 0 ? pj.sourceMapping : 'unavailable',
      });
    }
  }

  return { artifacts, skippedRoots, pageRoots };
}

export function buildStaticProjection(
  index: ProjectIndex,
  acceptedFiles: Map<string, string>,
): ProjectionArtifact[] {
  return buildStaticProjectionResult(index, acceptedFiles).artifacts;
}
