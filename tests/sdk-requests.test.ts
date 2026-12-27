/**
 * The hand-kept SDK's request types hold the fields the server takes (R876.5).
 *
 * Nothing else CI runs reads `packages/sdk` against the server. generated.ts
 * is written from the server's structs; it does not hold the two sign-in
 * requests, so those are held to the app's own types, which the app sends.
 */
import { describe, it, expect } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';

const SDK = path.resolve(__dirname, '../packages/sdk/src/types.ts');
const GENERATED = path.resolve(__dirname, '../src/types/generated.ts');
const APP = path.resolve(__dirname, '../src/types/api.ts');

/** Fields the server fills in when they are absent, which generated.ts does
 *  not mark. It writes a field that may be absent as one that may be null. */
const FILLED_IN: Record<string, string[]> = {
  InfluenceRequest: ['influence_type'],
  SearchQuery: ['limit'],
};

/**
 * Each field of a type that is written one field to a line, and whether a
 * request may leave it out. Throws on a missing type and on any line that is
 * neither a field nor a comment, so a partial read cannot pass.
 */
function fields(file: string, name: string, filledIn: string[] = []): Record<string, boolean> {
  const source = fs.readFileSync(file, 'utf-8');
  const head = new RegExp(`^export (?:interface ${name}|type ${name} =) \\{\\n`, 'm').exec(source);
  if (!head) throw new Error(`no ${name} in ${file}`);
  const start = head.index + head[0].length;
  const end = source.indexOf('\n}', start);
  const lines = source
    .slice(start, end)
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith('//'));
  const found: Record<string, boolean> = {};
  for (const line of lines) {
    const field = /^(\w+)(\??): (.+)[,;]$/.exec(line);
    if (!field) throw new Error(`${name} in ${file} has a line that is no field: ${line}`);
    const [, key, optional, type] = field;
    // The SDK's caller leaves a field out only where the type says `?`.
    found[key] =
      optional === '?' || (file !== SDK && (type.endsWith('| null') || filledIn.includes(key)));
  }
  if (lines.length === 0) throw new Error(`${name} in ${file} has no field`);
  return found;
}

describe('SDK request types', () => {
  it.each([
    ['CreateEchoRequest', GENERATED, 'CreateEchoRequest'],
    ['UseInfluenceRequest', GENERATED, 'InfluenceRequest'],
    ['SearchParams', GENERATED, 'SearchQuery'],
    ['OracleAskRequest', GENERATED, 'OracleAskRequest'],
    ['OracleContext', GENERATED, 'OracleContextPayload'],
    ['OracleHistoryMessage', GENERATED, 'OracleHistoryMessage'],
    ['WaitlistSignupRequest', GENERATED, 'WaitlistSignupRequest'],
    ['RegisterRequest', APP, 'RegisterRequest'],
    ['LoginRequest', APP, 'LoginRequest'],
  ])('%s has the fields of the request the server reads', (sdk, file, server) => {
    expect(fields(SDK, sdk)).toEqual(fields(file, server, FILLED_IN[server]));
  });

  it('lets a caller name the Shard an Echo begins in', () => {
    expect(fields(SDK, 'CreateEchoRequest').shard_id).toBe(true);
  });
});
