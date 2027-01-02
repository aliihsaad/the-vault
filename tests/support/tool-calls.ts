// ============================================================================
// Vault — Test Support
// Reads the tool calls written in a guide and checks them against the tools a
// server really has. A call is written as vault_x({ field: "value" }), and
// "<something>" stands for a value the agent fills in.
// ============================================================================

import { runInNewContext } from 'node:vm';

export interface Tool {
  name: string;
  inputSchema: Schema;
}

export interface ToolCall {
  tool: string;
  args: Record<string, unknown>;
}

interface Schema {
  type?: string;
  description?: string;
  enum?: unknown[];
  anyOf?: Schema[];
  items?: Schema;
  properties?: Record<string, Schema>;
  required?: string[];
}

export function findToolCalls(text: string): ToolCall[] {
  return [...text.matchAll(/\b(vault_\w+)\(/g)].map((match) => {
    const start = match.index + match[0].length - 1;
    const source = text.slice(start, endOfCall(text, start));
    try {
      // Runs only text from this repository, to read it the way an agent would.
      return { tool: match[1]!, args: source === '()' ? {} : runInNewContext(source) as Record<string, unknown> };
    } catch (error) {
      throw new Error(`Write this call with real or "<placeholder>" values: ${match[1]}${source}\n${String(error)}`);
    }
  });
}

/** Every tool a text names, also outside calls. Not a group like `vault_collab_*`, nor a field like `vault_memory_uid:`. */
export function findToolNames(text: string): string[] {
  return [...new Set(text.match(/\bvault_[a-z_]+\b(?![*:])/g) ?? [])].filter((name) => !name.endsWith('_'));
}

/** What is wrong with a call, or nothing. */
export function checkToolCall({ tool, args }: ToolCall, tools: Tool[]): string[] {
  const found = tools.find(({ name }) => name === tool);
  return found ? checkValue(args, found.inputSchema, tool) : [`${tool} does not exist`];
}

/** The text under a heading, up to the next heading of the same level. */
export function sectionOf(text: string, heading: string): string {
  const [, body] = text.split(`\n## ${heading}\n`);
  if (body === undefined) throw new Error(`There is no "## ${heading}" section`);
  return body.split('\n## ')[0]!;
}

/** The call an agent would make, with every placeholder replaced. */
export function fillIn(call: ToolCall, values: Record<string, unknown>): ToolCall {
  const fill = (value: unknown): unknown => {
    if (isPlaceholder(value)) {
      if (!(value in values)) throw new Error(`${call.tool}: no value for ${value}`);
      return values[value];
    }
    if (Array.isArray(value)) return value.map(fill);
    if (typeof value === 'object' && value !== null) {
      return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, fill(inner)]));
    }
    return value;
  };
  return { tool: call.tool, args: fill(call.args) as Record<string, unknown> };
}

function checkValue(value: unknown, schema: Schema, path: string): string[] {
  if (isPlaceholder(value)) return [];

  if (schema.anyOf) {
    const attempts = schema.anyOf.map((option) => checkValue(value, option, path));
    return attempts.some((problems) => problems.length === 0) ? [] : attempts[0]!;
  }
  if (schema.enum) {
    return schema.enum.includes(value) ? [] : [`${path}: ${JSON.stringify(value)} is not one of ${schema.enum.join(', ')}`];
  }
  if (schema.type === 'array') {
    return Array.isArray(value)
      ? value.flatMap((item, index) => checkValue(item, schema.items ?? {}, `${path}[${index}]`))
      : [`${path} must be a list`];
  }
  if (schema.type === 'object') {
    return typeof value === 'object' && value !== null
      ? checkFields(value as Record<string, unknown>, schema, path)
      : [`${path} must be an object`];
  }
  const expected = schema.type === 'integer' ? 'number' : schema.type;
  return expected === undefined || (value === null ? 'null' : typeof value) === expected
    ? []
    : [`${path} must be a ${expected}`];
}

function checkFields(value: Record<string, unknown>, schema: Schema, path: string): string[] {
  const { properties } = schema;
  if (!properties) return [];

  return [
    ...requiredFields(schema)
      .filter((names) => !names.some((name) => name in value))
      .map((names) => `${path} needs ${names.join(' or ')}`),
    ...Object.entries(value).flatMap(([name, inner]) => (properties[name]
      ? checkValue(inner, properties[name], `${path}.${name}`)
      : [`${path} has no field "${name}"`])),
  ];
}

/** Each entry is one required field, with its other spelling when it has two. Vault Collab says so only in words. */
function requiredFields({ required = [], properties = {} }: Schema): string[][] {
  const eitherSpelling = Object.entries(properties).flatMap(([name, { description }]) => {
    const other = /^Required if (\w+) is omitted/.exec(description ?? '')?.[1];
    return other ? [[name, other]] : [];
  });
  return [...required.map((name) => [name]), ...eitherSpelling];
}

function isPlaceholder(value: unknown): value is string {
  return typeof value === 'string' && /^<[^<>]+>$/.test(value);
}

function endOfCall(text: string, start: number): number {
  let depth = 0;
  let quote: string | null = null;

  for (let index = start; index < text.length; index += 1) {
    const char = text[index]!;
    if (quote) {
      if (char === '\\') index += 1;
      else if (char === quote) quote = null;
    } else if (char === '"' || char === "'") {
      quote = char;
    } else if (char === '(') {
      depth += 1;
    } else if (char === ')') {
      depth -= 1;
      if (depth === 0) return index + 1;
    }
  }
  throw new Error(`This call never ends: ${text.slice(start, start + 80)}`);
}
