import {createHash} from 'node:crypto';
import {sha256HexText as portableSha256HexText} from './canonical-json.mjs';

const isWellFormed = String.prototype.isWellFormed;
// Explicit Node-only utility, never imported by the portable package entrypoint.
// Preserve the portable lone-surrogate byte convention as well as normal UTF8.
export function nativeSha256HexText(value) {
  if (typeof value !== 'string' || !isWellFormed.call(value)) return portableSha256HexText(value);
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

// Open Questions: native/load qualification belongs to the finishing DAG;
// byte parity does not grant permission to skip validation or source checks.
