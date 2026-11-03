import {createHash} from 'node:crypto';
import {createOwnedDshNativeLifecycle} from './native-owned-lifecycle.mjs';

export const DSH_OWNED_PROFILE_BASE_SHA256 = 'c08849032d75fcf233b1d1c50878e6924af8cde9032d33b8062b2ee94d6271c9';
export const DSH_OWNED_PROFILE_SHA256 = '0342cd10edf135813684b757f92087674e589ba2c9cd82022d147c3e4f6d829e';
export const DSH_OWNED_PROFILE_BYTE_COUNT = 22296;
export const DSH_OWNED_PROFILE_SELECTOR = 'dsh:lib/profile-boot-Dk-7KqJc.js';
const sha = value => createHash('sha256').update(value).digest('hex');
// Exact transforms over the existing six-edit projection, never arbitrary text.
export const DSH_OWNED_PROFILE_EDITS = Object.freeze([
  ['async function runProfile(options) {\n\tconst disposeProxy = await',
    `${createOwnedDshNativeLifecycle.toString()}\nasync function runProfile(options) {\n\tconst app = {};\n\tlet disposeProxy;\n\tconst ownedLifecycle = options.areOwnerLifecycle === void 0 ? null : createOwnedDshNativeLifecycle(options.areOwnerLifecycle, async () => {\n\t\tlet failure, failed = false;\n\t\tconst recordFailure = error => { if (!failed) { failed = true; failure = error; } };\n\t\ttry { options.graphControl?.beginStop(); } catch (error) { recordFailure(error); }\n\t\ttry { await app.current?.fiber.dispose(); } catch (error) { recordFailure(error); }\n\t\ttry { await disposeProxy?.(); } catch (error) { recordFailure(error); }\n\t\tif (!failed && options.graphControl?.state === "stopping") options.graphControl.finishStop();\n\t\tif (failed) throw failure;\n\t});\n\ttry {\n\townedLifecycle?.publish();\n\townedLifecycle?.assertRunning();\n\tif (ownedLifecycle) ownedLifecycle.installFatal(process, installFailLoud, NAME);\n\tdisposeProxy = await`],
  ['\tconst composed = await composeProfile(options.profile, options.patchFiles, options.fromDefaultProfile);\n\tconst app = {};',
    '\townedLifecycle?.assertRunning();\n\tconst composed = await composeProfile(options.profile, options.patchFiles, options.fromDefaultProfile);\n\townedLifecycle?.assertRunning();'],
  ['\tconst shutdown = createProcessShutdown(async () => {\n\t\ttry { await disposeControlled(); } finally { await disposeProxy(); }\n\t});\n\tconst signalShutdown = new AbortController();',
    '\tconst shutdown = ownedLifecycle?.shutdown ?? createProcessShutdown(async () => {\n\t\ttry { await disposeControlled(); } finally { await disposeProxy(); }\n\t});\n\tconst signalShutdown = ownedLifecycle?.signalController ?? new AbortController();'],
  ['\tprocess.on("SIGTERM", () => {\n\t\tinterrupt(0);\n\t});\n\tprocess.on("SIGINT", () => {\n\t\tinterrupt(130);\n\t});\n\tinstallFailLoud(NAME, process, disposeControlled);',
    '\tif (!ownedLifecycle) {\n\t\tprocess.on("SIGTERM", () => {\n\t\t\tinterrupt(0);\n\t\t});\n\t\tprocess.on("SIGINT", () => {\n\t\t\tinterrupt(130);\n\t\t});\n\t\tinstallFailLoud(NAME, process, disposeControlled);\n\t}'],
  ['\t\tapp.current = hostCtx;\n\t\thostCtx.provide',
    '\t\tapp.current = hostCtx;\n\t\townedLifecycle?.assertRunning();\n\t\thostCtx.provide'],
  ['\tapp.current = ctx;\n\tif (composed.profile.patchReload',
    '\tapp.current = ctx;\n\townedLifecycle?.assertRunning();\n\tif (composed.profile.patchReload'],
  ['\tif (!signalShutdown.signal.aborted && ctx.fiber.state === 2 && ctx.get("loader") !== void 0) appReady.commit();\n\treturn {\n\t\tctx,\n\t\tshutdown\n\t};\n}',
    '\townedLifecycle?.assertRunning();\n\tif (!signalShutdown.signal.aborted && ctx.fiber.state === 2 && ctx.get("loader") !== void 0) appReady.commit();\n\treturn {\n\t\tctx,\n\t\tshutdown\n\t};\n\t} finally { ownedLifecycle?.finishConstruction(); }\n}\nrunProfile.areOwnerLifecycleSchema = "are.dsh-native-owner-lifecycle/v1";'],
].map(pair => Object.freeze(pair)));

export function renderOwnedDshProfileBoot(source) {
  if (typeof source !== 'string' || sha(source) !== DSH_OWNED_PROFILE_BASE_SHA256)
    throw Error('dsh-native-owner.source-unverified');
  let result = source;
  for (const [before, after] of DSH_OWNED_PROFILE_EDITS) {
    const offset = result.indexOf(before);
    if (offset < 0 || result.indexOf(before, offset + before.length) !== -1)
      throw Error('dsh-native-owner.patch-anchor-invalid');
    result = result.slice(0, offset) + after + result.slice(offset + before.length);
  }
  if (sha(result) !== DSH_OWNED_PROFILE_SHA256 || Buffer.byteLength(result) !== DSH_OWNED_PROFILE_BYTE_COUNT)
    throw Error('dsh-native-owner.output-unverified');
  return Object.freeze({selector: DSH_OWNED_PROFILE_SELECTOR, before_sha256: sha(source),
    after_sha256: sha(result), byte_count: Buffer.byteLength(result), source: result,
    qualification: 'unqualified', authority_effect: 'none'});
}

// Open Questions: explicit reviewed native installation/host adoption are not
// performed by this pure renderer; historical/native defaults remain distinct.
