import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import ts from 'typescript';

const input = 'packages/contracts/src/index.ts';
const output = 'crates/bib-core/src/types.rs';
const source = ts.createSourceFile(input, readFileSync(input, 'utf8'), ts.ScriptTarget.Latest, true);
if (source.parseDiagnostics.length) throw Error(source.parseDiagnostics[0].messageText);

const declarations = new Map(source.statements
  .filter(node => ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node))
  .map(node => [node.name.text, node]));
const strict = new Set(['Pins', 'RunRecord', 'Walk', 'Receipt']);
const definitions = new Map();
const derive = '#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]';
const copy = '#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]';

function pascal(value) {
  const name = value.split(/[^a-zA-Z0-9]+/).map(word => {
    if (/^[A-Z]+$/.test(word)) word = word.toLowerCase();
    return word.charAt(0).toUpperCase() + word.slice(1);
  }).join('');
  return /^\d/.test(name) ? 'V' + name : name;
}

function field(key) {
  if (['as', 'fn', 'ref', 'loop'].includes(key)) return 'r#' + key;
  return key.replace(/[A-Z]/g, c => '_' + c.toLowerCase());
}

function define(name, definition) {
  if (definitions.has(name) && definitions.get(name) !== definition) throw Error('Conflicting type ' + name);
  definitions.set(name, definition);
  return name;
}

function literals(name, values) {
  const variants = values.map(value => `#[serde(rename = ${JSON.stringify(value)})] ${pascal(value)},`);
  return define(name, `${copy} pub enum ${name} { ${variants.join('\n')} }`);
}

function structure(name, members, closed = strict.has(name), owner = name) {
  const fields = members.map(member => {
    if (!ts.isPropertySignature(member)) throw Error(member.getText());
    const key = member.name.text;
    const inner = key === 'scope' ? 'Scope' : owner + pascal(key);
    let ty = rustType(inner, member.type);
    const attrs = [];
    if (field(key) !== key) attrs.push(`rename = "${key}"`);
    if (member.questionToken) {
      ty = 'Option<' + ty + '>';
      attrs.push('skip_serializing_if = "Option::is_none"');
    } else if (ty.startsWith('Option<')) {
      // A required nullable property must still be present.
      attrs.push('deserialize_with = "Deserialize::deserialize"');
    }
    const attr = attrs.length ? `#[serde(${attrs.join(', ')})]` : '';
    return `${attr} pub ${field(key)}: ${ty},`;
  });
  const attr = closed ? '#[serde(deny_unknown_fields)]' : '';
  return define(name, `${derive} ${attr} pub struct ${name} { ${fields.join('\n')} }`);
}

function union(name, nodes) {
  const variants = nodes.map(node => {
    if (ts.isTypeReferenceNode(node)) {
      const type = rustType(name, node);
      return `${type}(${type}),`;
    }
    if (!ts.isTypeLiteralNode(node)) throw Error(node.getText());
    const first = node.members[0];
    const tag = first.name.text === 'kind' ? first.type.literal.text : first.name.text;
    const variant = pascal(tag);
    const type = structure(name + variant, node.members, true);
    return `${variant}(${type}),`;
  });
  return define(name, `${derive} #[serde(untagged)] pub enum ${name} { ${variants.join('\n')} }`);
}

function rustType(name, node) {
  switch (node.kind) {
    case ts.SyntaxKind.StringKeyword: return 'String';
    case ts.SyntaxKind.BooleanKeyword: return 'bool';
    case ts.SyntaxKind.UnknownKeyword: return 'serde_json::Value';
    case ts.SyntaxKind.NumberKeyword:
      // Counts are integers. Durations and values returned by a caller may be fractional.
      if (/(Ms|Shown|ShownOld|ShownNew|ShownCounted|Value|PointsEstimate)$/.test(name)) return 'serde_json::Number';
      if (name.endsWith('Status')) return 'i64';
      return 'u64';
  }
  if (ts.isParenthesizedTypeNode(node)) return rustType(name, node.type);
  if (ts.isArrayTypeNode(node)) return `Vec<${rustType(name, node.elementType)}>`;
  if (ts.isTypeLiteralNode(node)) return structure(name, node.members);
  if (ts.isTypeReferenceNode(node)) {
    const type = node.typeName.getText();
    const args = node.typeArguments;
    if (type === 'Record' && args[0].kind === ts.SyntaxKind.StringKeyword) {
      return `std::collections::BTreeMap<String, ${rustType(name, args[1])}>`;
    }
    if (type === 'Omit') {
      const base = declarations.get(args[0].getText());
      const members = base.members.filter(m => m.name.text !== args[1].literal.text);
      if (members.length !== base.members.length - 1) throw Error(node.getText());
      return structure(name, members, true, base.name.text);
    }
    if (!args && declarations.has(type)) return type;
  }
  if (ts.isTypeOperatorNode(node) && node.operator === ts.SyntaxKind.KeyOfKeyword) {
    return literals(name, declarations.get(node.type.getText()).members.map(m => m.name.text));
  }
  if (ts.isIndexedAccessTypeNode(node)) {
    const parent = node.objectType.getText();
    const key = node.indexType.literal.text;
    const member = declarations.get(parent).members.find(m => m.name.text === key);
    return rustType(parent + pascal(key), member.type);
  }
  const nodes = ts.isUnionTypeNode(node) ? node.types : [node];
  if (nodes.every(n => ts.isLiteralTypeNode(n) && ts.isStringLiteral(n.literal))) {
    return literals(name, nodes.map(n => n.literal.text));
  }
  if (ts.isLiteralTypeNode(node) && ts.isNumericLiteral(node.literal)) {
    const value = node.literal.text;
    return define(name, `${copy} #[serde(try_from = "u8", into = "u8")]
      pub enum ${name} { V${value} }
      impl TryFrom<u8> for ${name} {
        type Error = &'static str;
        fn try_from(value: u8) -> std::result::Result<Self, Self::Error> {
          match value { ${value} => Ok(Self::V${value}), _ => Err("Unknown version") }
        }
      }
      impl From<${name}> for u8 { fn from(_: ${name}) -> Self { ${value} } }`);
  }
  if (ts.isUnionTypeNode(node)) {
    const values = nodes.filter(n => !ts.isLiteralTypeNode(n) || n.literal.kind !== ts.SyntaxKind.NullKeyword);
    if (values.length === 1) return `Option<${rustType(name, values[0])}>`;
    return union(name, nodes);
  }
  throw Error('Unsupported contract type ' + node.getText());
}

for (const [name, node] of declarations) {
  if (name === 'PageCalls' || name === 'Tagged') continue;
  if (ts.isInterfaceDeclaration(node)) structure(name, node.members);
  else {
    const type = rustType(name, node.type);
    if (name !== type) define(name, `pub type ${name} = ${type};`);
  }
}

if (!definitions.size) throw Error('The contract has no data types.');
const rust = [
  '// Run node scripts/make-rust-types.mjs after changing packages/contracts/src/index.ts.',
  'use serde::{Deserialize, Serialize};',
  ...definitions.values(),
].join('\n\n');
const formatted = execFileSync('rustfmt', ['--edition', '2024', '--emit', 'stdout'], {
  input: rust, encoding: 'utf8',
}).replaceAll('\r\n', '\n');
if (process.argv.includes('--check')) {
  if (!existsSync(output) || readFileSync(output, 'utf8') !== formatted) {
    console.error('Run node scripts/make-rust-types.mjs to update ' + output);
    process.exitCode = 1;
  }
} else {
  writeFileSync(output, formatted);
}
