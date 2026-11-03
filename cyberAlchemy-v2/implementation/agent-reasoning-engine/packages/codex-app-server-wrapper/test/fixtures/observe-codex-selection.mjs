// Test-only explicit profile selection. Never launches, activates or promotes.
import {createHash} from 'node:crypto';
import {isAbsolute} from 'node:path';
import {installedSuccessorBinaryExpectation} from '../../src/installed-successor-binding.mjs';

const ALPHA17_PROFILE_SHA256 = '6484e502714ed1eaec7da10b9404b2e1f7124381b47884c737436381a11a3896';
const fail = code => {throw Object.assign(Error(code), {code});};

export function selectObserveCodexFixture(environment = {}) {
  const candidate = environment.ARE_OBSERVE_CODEX_CANDIDATE;
  if (candidate !== undefined && candidate !== 'alpha17') fail('observe.codex-candidate-invalid');
  const successor = candidate === 'alpha17';
  const compact=environment.ARE_OBSERVE_CONTEXT_DELIVERY;
  if(compact!==undefined && (compact!=='compact-ordinary-v1' || !successor))
    fail('observe.context-delivery-selection-invalid');
  const command = environment.ARE_TEST_OWNED_CODEX_BINARY
    ?? (successor ? null : '/mnt/c/Users/vlad_/.codex/bin/wsl/a9192f889b509711/codex');
  if (successor && (typeof command !== 'string' || !isAbsolute(command)
    || command.length > 4096 || /[\0\r\n]/u.test(command))) fail('observe.successor-explicit-binary-required');
  return Object.freeze({candidate: successor ? 'alpha17' : 'historical-alpha2', command,
    profile_ref: successor ? 'profiles/repository-codex-0162-alpha17.candidate.json'
      : 'profiles/repository-codex-0162.candidate.json',
    expected_version: successor ? installedSuccessorBinaryExpectation.version : 'codex-cli 0.162.0-alpha.2',
    profile_sha256: successor ? ALPHA17_PROFILE_SHA256 : null,
    lossless_context: successor, compact_ordinary_context:compact==='compact-ordinary-v1', authority_effect: 'none'});
}

export function deriveObserveFixtureProfile(selection, sourceBytes) {
  if (!selection || !['historical-alpha2', 'alpha17'].includes(selection.candidate))
    fail('observe.codex-candidate-invalid');
  if (selection.profile_sha256 !== null && createHash('sha256').update(sourceBytes).digest('hex') !== selection.profile_sha256)
    fail('observe.source-profile-digest-mismatch');
  const source = JSON.parse(sourceBytes);
  if (source.protocol_binding?.observed_codex_version !== selection.expected_version
    || source.semantic_evaluation?.enabled !== false || source.evolution_signals?.enabled !== false
    || source.context_projection?.max_inline_bytes !== 32768) fail('observe.source-profile-invalid');
  const profile = {...source, evolution_signals: {...source.evolution_signals, enabled: true},
    ...(selection.lossless_context ? {context_projection: {...source.context_projection, lossless_delivery_projection: true}} : {})};
  return {source, profile};
}

// Open Questions: native acceptance/current artifacts and operational authority
// remain with the finishing DAG; this selector changes none of their defaults.
