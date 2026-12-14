// Which of the 12 reasons to refuse does this code really have? Read from the parsed code, never from the file's id.
// This only has to be right for our own golden files. It keeps each refusal honest: it has its own reason and no other.
import ts from 'typescript';

const CODE = /\.(js|jsx|mjs|cjs|ts|tsx)$/;
const SETTINGS = /\.(yml|yaml|json|md)$/;
const LESS_DATA = /^(transitions|operations|editmeta|versionedRepresentations|changelog)$/;

/** A sorted list of refusal ids. */
export function propertiesOf(files) {
  const found = new Set();
  for (const file of files) {
    if (/(^|\/)manifest\.ya?ml$/.test(file.path) && /^(connectModules:| {2}connect:)/m.test(file.text)) found.add('X11');
    if (SETTINGS.test(file.path)) continue;
    const source = CODE.test(file.path) && ts.createSourceFile(file.path, file.text, ts.ScriptTarget.ES2023, true);
    if (!source || source.parseDiagnostics.length > 0) found.add('X12');
    else for (const id of readCode(source)) found.add(id);
  }
  return [...found].sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)));
}

function readCode(source) {
  const found = new Set();
  const calls = jiraCalls(source);
  for (const call of calls) {
    const search = /\/rest\/api\/[23]\/search(\/jql)?(\?|$)/.test(call.address ?? '');
    if (call.address === null) found.add('X4');
    else if (search && calls.some((other) => other.writes && other.in === call.in && other.node.pos < call.node.pos)) found.add('X9');
    for (const id of askedFor(call, search)) found.add(id);
  }
  if (bodyLeaves(source)) found.add('X5');
  if (calls.length > 0 && asksWhichJira(source)) found.add('X10');
  return found;
}

function askedFor({ address, body, node }, search) {
  const found = [];
  const sent = (name) => body.get(name) ?? new RegExp(`[?&]${name}=([^&]*)`).exec(address ?? '')?.[1];
  const startAt = sent('startAt');
  if (/^[1-9]\d*$/.test(startAt ?? '')) found.push('X2');
  const name = /^\$\{(\w+)\}$/.exec(startAt ?? '')?.[1];
  if (name && insidePromiseAll(node)) found.push('X3');
  else if (name && isInputOfWholeFile(node, name)) found.push('X1');
  if (search) {
    const jql = fixedText(node, sent('jql'));
    if (jql !== null && /^\s*(order\s+by\b.*)?$/i.test(jql)) found.push('X6');
    if (['none', 'warn', 'false'].includes(sent('validateQuery'))) found.push('X7');
  }
  if ((sent('expand') ?? '').split(',').some((part) => LESS_DATA.test(part))) found.push('X8');
  return found;
}

/** Every call to Jira, with its address. Values put in at run time stay as `${name}`. Null when there is no address to read. */
function jiraCalls(source) {
  const calls = [];
  walk(source, (node) => {
    if (!ts.isCallExpression(node)) return;
    const called = ts.isPropertyAccessExpression(node.expression) ? node.expression.name.text : node.expression.getText();
    if (called !== 'requestJira' && called !== 'fetch') return;
    const address = addressOf(node.arguments[0]);
    const init = node.arguments[1];
    const method = init && named(init, 'method')?.text;
    const readable = address !== null && /^(https:\/\/[\w.]+)?\/rest\//.test(address);
    const writes = ['POST', 'PUT', 'DELETE'].includes(method) && !/\/search(\/jql)?$/.test(address ?? '');
    calls.push({ node, address: readable ? address : null, writes, body: bodyOf(init), in: around(node, isFunction) });
  });
  return calls;
}

function addressOf(node) {
  if (ts.isStringLiteralLike(node)) return node.text;
  if (ts.isTaggedTemplateExpression(node)) return addressOf(node.template);
  if (ts.isCallExpression(node)) return addressOf(node.arguments[0]);
  if (ts.isTemplateExpression(node)) return node.head.text + node.templateSpans.map((span) => `\${${span.expression.getText()}}${span.literal.text}`).join('');
  return null;
}

/** The fixed parts of `body: JSON.stringify({ ... })`. */
function bodyOf(init) {
  const call = init && named(init, 'body');
  const sent = call && ts.isCallExpression(call) ? call.arguments[0] : undefined;
  const out = new Map();
  if (!sent || !ts.isObjectLiteralExpression(sent)) return out;
  for (const property of sent.properties) {
    if (!ts.isPropertyAssignment(property)) continue;
    const value = property.initializer;
    out.set(property.name.getText(), ts.isArrayLiteralExpression(value) ? value.elements.map((item) => item.text).join(',') : (value.text ?? value.getText()));
  }
  return out;
}

const named = (node, name) =>
  ts.isObjectLiteralExpression(node) ? node.properties.find((property) => ts.isPropertyAssignment(property) && property.name.getText() === name)?.initializer : undefined;

const insidePromiseAll = (node) => around(node, (up) => ts.isCallExpression(up) && up.expression.getText() === 'Promise.all') !== undefined;

/** True when `name` is an input of a function at the top of the file, so other code chooses it. */
function isInputOfWholeFile(node, name) {
  const owner = around(node, (up) => isFunction(up) && up.parameters.some((input) => input.name.getText() === name));
  return owner !== undefined && around(owner, isFunction) === undefined;
}

/** The text of a query that is fixed in the code, or null. */
function fixedText(node, sent) {
  const name = /^\$\{(\w+)\}$/.exec(sent ?? '')?.[1];
  if (sent !== undefined && !name) return decodeURIComponent(sent);
  let text = null;
  walk(node.getSourceFile(), (other) => {
    if (ts.isVariableDeclaration(other) && other.name.getText() === name && other.initializer && ts.isStringLiteralLike(other.initializer)) text = other.initializer.text;
  });
  return text;
}

/** True when a whole answer goes into a function from a package, where we cannot follow it. */
function bodyLeaves(source) {
  const outside = new Set();
  const bodies = new Set();
  let leaves = false;
  walk(source, (node) => {
    if (ts.isImportDeclaration(node) && !/^(\.|@forge\/)/.test(node.moduleSpecifier.text)) {
      walk(node, (inner) => ts.isIdentifier(inner) && outside.add(inner.text));
    }
    if (ts.isVariableDeclaration(node) && /^await \w+\.json\(\)$/.test(node.initializer?.getText() ?? '')) bodies.add(node.name.getText());
    if (ts.isCallExpression(node) && outside.has(node.expression.getText()) && node.arguments.some((input) => bodies.has(input.getText()))) leaves = true;
  });
  return leaves;
}

function asksWhichJira(source) {
  let asks = false;
  walk(source, (node) => {
    if (ts.isBinaryExpression(node) && /deploymentType/.test(node.left.getText()) && /^(Server|Data Center)$/.test(node.right.text ?? '')) asks = true;
  });
  return asks;
}

const isFunction = (node) => ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node) || ts.isArrowFunction(node);

function around(node, test) {
  for (let up = node.parent; up; up = up.parent) if (test(up)) return up;
  return undefined;
}

function walk(node, visit) {
  visit(node);
  ts.forEachChild(node, (child) => walk(child, visit));
}
