#!/usr/bin/env node
import {spawnSync} from "node:child_process";
import {cpSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, statSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {basename, dirname, join, resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {materializeStandaloneDistribution} from "../../../src/distribution.mjs";
import {COMPANION_RUNTIME_SOURCE_OPTIONS, materializeProductClosure} from "../../../src/product.mjs";
import {prepareProviderHistoryReaderPackage, providerHistoryReaderBuildExpectation} from './package-provider-history-reader.mjs';
import {dshDependencySelection, inspectDshRuntimeSource, materializeDshRuntimeDependencies} from './package-dsh-runtime.mjs';
import {inspectFinishingEvidence, materializeFinishingEvidence} from './package-finishing-evidence.mjs';
import {inspectLinuxRuntimeRequirements, assertLinuxRuntimeHost} from './linux-runtime-requirements.mjs';
import {publishInstaller} from './publish-installer.mjs';
import {codexRuntimeSelection, inspectCodexRuntimeSource, materializeCodexRuntime} from './package-codex-runtime.mjs';

const appRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const repositoryRoot = resolve(appRoot, "../../../..");
const manifest = join(appRoot, "src-tauri/Cargo.toml");
const binary = join(appRoot, "src-tauri/target/release/are-companion");
const orbManifest = join(appRoot, "experiments/native-orb/Cargo.toml");
const orbBinary = join(appRoot, "experiments/native-orb/target/release/are-native-orb-spike");
const defaultOutput = join(appRoot, "dist/are-companion_0.1.0_amd64.deb");
const toolchain = join(repositoryRoot, "tools/toolchain/run");

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {encoding: "utf8", stdio: "inherit", ...options});
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${basename(command)} exited ${result.status ?? "without a status"}`);
}

function preflight() {
  if (process.platform !== "linux" || process.arch !== "x64") throw new Error("This first installer targets Linux x86-64 only.");
  if (process.versions.node !== "26.8.1") throw new Error(`ARE requires Node 26.8.1; found ${process.versions.node}.`);
  // The pinned Tauri features do not enable tray-icon. The floating native
  // orb needs no AppIndicator installation; Cargo checks its actual libraries.
  const pkgConfig = spawnSync("pkg-config", ["--exists", "webkit2gtk-4.1", "gtk+-3.0", "dbus-1"], {encoding: "utf8"});
  if (pkgConfig.error || pkgConfig.status !== 0) {
    throw new Error("Linux Tauri build dependencies are missing: pkg-config, WebKitGTK 4.1, GTK 3 or D-Bus development headers. See README.md; the existing tools/toolchain/run-desktop overlay may supply them; no system packages were changed.");
  }
  if (!existsSync(toolchain)) throw new Error("Repository Rust toolchain launcher is unavailable.");
}

function writePackageFiles(packageRoot, requirements) {
  const controlDir = join(packageRoot, "DEBIAN");
  mkdirSync(controlDir, {recursive: true});
  writeFileSync(join(controlDir, "control"), [
    "Package: are-companion",
    "Version: 0.1.0",
    "Section: utils",
    "Priority: optional",
    "Architecture: amd64",
    "Maintainer: CyberAlchemy private prototype",
    `Depends: ${requirements.debian_dependencies.join(', ')}`,
    "Description: ARE floating desktop companion prototype",
    " A local diagnostic-only dashboard with bundled ARE and Node runtime.",
    "",
  ].join("\n"));
  const applications = join(packageRoot, "usr/share/applications");
  mkdirSync(applications, {recursive: true});
  writeFileSync(join(applications, "are-companion.desktop"), [
    "[Desktop Entry]",
    "Type=Application",
    "Name=ARE Companion",
    "Comment=Local Agent Reasoning Engine observatory",
    "Exec=/opt/are-companion/bin/are-companion",
    "Icon=are-companion",
    "Terminal=false",
    "Categories=Development;Utility;",
    "",
  ].join("\n"));
  const icons = join(packageRoot, "usr/share/icons/hicolor/scalable/apps");
  mkdirSync(icons, {recursive: true});
  cpSync(join(appRoot, "ui/are-companion.svg"), join(icons, "are-companion.svg"));
}

async function main() {
  const outputArgument = process.argv[2];
  if (process.argv.length > 3 || (outputArgument && !resolve(outputArgument).endsWith(".deb"))) {
    throw new Error("Usage: node scripts/build-linux.mjs [absolute-or-relative-output.deb]");
  }
  const output = resolve(outputArgument ?? defaultOutput);
  if (existsSync(output)) throw new Error(`Refusing to overwrite existing installer: ${output}`);
  preflight();
  const historyExpectation = providerHistoryReaderBuildExpectation();
  inspectFinishingEvidence();
  const codexCandidate = inspectCodexRuntimeSource(codexRuntimeSelection());
  const dependencySelection = dshDependencySelection();
  await inspectDshRuntimeSource(dependencySelection);
  run(toolchain, ["cargo", "build", "--locked", "--offline", "--release", "--manifest-path", orbManifest]);
  if (!existsSync(orbBinary) || !statSync(orbBinary).isFile()) throw new Error("Native orb build completed without its executable.");
  run(toolchain, ["cargo", "build", "--locked", "--offline", "--release", "--manifest-path", manifest]);
  if (!existsSync(binary) || !statSync(binary).isFile()) throw new Error("Tauri build completed without the companion executable.");
  const staging = mkdtempSync(join(tmpdir(), "are-companion-deb-"));
  let built = false;
  try {
    const packageRoot = join(staging, "package");
    const installRoot = join(packageRoot, "opt/are-companion");
    mkdirSync(join(installRoot, "bin"), {recursive: true});
    cpSync(binary, join(installRoot, "bin/are-companion"));
    mkdirSync(join(installRoot, "bin/native-orb"), {recursive: true});
    cpSync(orbBinary, join(installRoot, "bin/native-orb/are-native-orb"));
    mkdirSync(join(installRoot, "node/bin"), {recursive: true});
    cpSync(realpathSync(process.execPath), join(installRoot, "node/bin/node"));
    const closure = materializeStandaloneDistribution(join(installRoot, "are"),
      COMPANION_RUNTIME_SOURCE_OPTIONS);
    let historyReaderPackage = null;
    if (historyExpectation) {
      const history = prepareProviderHistoryReaderPackage({
        root: join(installRoot, 'are/cyberAlchemy-v2/implementation/agent-reasoning-engine'),
        closure: materializeProductClosure(COMPANION_RUNTIME_SOURCE_OPTIONS),
        node_path: join(installRoot, 'node/bin/node'), ...historyExpectation});
      if (history.source_closure_digest !== closure.closure_digest) throw Error('history.package-unverified');
      // Public package evidence, not the separately selected private runtime file.
      writeFileSync(join(installRoot, 'provider-history-reader-package.json'), JSON.stringify(history) + '\n', {flag: 'wx', mode: 0o644});
      historyReaderPackage = {artifact: 'provider-history-reader-package.json', package_digest: history.package_digest,
        selection_digest: history.selection_digest, source_closure_digest: history.source_closure_digest,
        node_sha256: history.node_sha256, qualification: 'unqualified', authority_effect: 'none'};
    }
    const finishingEvidence = materializeFinishingEvidence(join(installRoot, 'are'));
    const codexRuntime = materializeCodexRuntime(join(installRoot, 'are'), codexCandidate);
    const dshDependencies = await materializeDshRuntimeDependencies(join(installRoot,
      'are/cyberAlchemy-v2/implementation/agent-reasoning-engine/packages/dsh-gateway-backend-adapter'), dependencySelection);
    const linuxRequirements = await inspectLinuxRuntimeRequirements(installRoot);
    assertLinuxRuntimeHost(linuxRequirements);
    writeFileSync(join(installRoot, 'runtime-bundle.json'), JSON.stringify({
      schema_version: 'are.companion-runtime-bundle/v1', source_closure_digest: closure.closure_digest,
      source_selection: closure.selection, dsh_dependencies: dshDependencies, finishing_evidence: finishingEvidence,
      codex_runtime_candidate: codexRuntime,
      linux_runtime_requirements: linuxRequirements,
      qualification: 'unqualified', authority_effect: 'none',
    }, null, 2) + '\n');
    writePackageFiles(packageRoot, linuxRequirements);
    mkdirSync(dirname(output), {recursive: true});
    // Compression may be interrupted. Keep incomplete archives inside this
    // build's staging tree, never at the caller's advertised output path.
    const stagedArchive = join(staging, 'completed.deb');
    run("dpkg-deb", ["--build", "--root-owner-group", packageRoot, stagedArchive]);
    run("dpkg-deb", ["--info", stagedArchive]);
    const installerPublication = publishInstaller(stagedArchive, output);
    built = true;
    process.stdout.write(`${JSON.stringify({schema_version: "are.companion-installer/v1", output, installer_publication: installerPublication, closure_digest: closure.closure_digest, file_count: closure.file_count, bundle_mode: "supplied-evidence-source-and-unregistered-hook-relay", source_mode: closure.mode, source_selection: closure.selection, install_contracts: closure.install_contracts, dsh_dependencies: dshDependencies, finishing_evidence: finishingEvidence, provider_history_reader_package: historyReaderPackage, qualification: "unqualified", native_orb: "bundled-candidate", node_version: process.versions.node, installed_runtime: "bundled-ARE-and-Node", linux_runtime_requirements: linuxRequirements, system_dependencies: linuxRequirements.debian_dependencies, authority_effect: "none"}, null, 2)}\n`);
  } finally {
    if (built) rmSync(staging, {recursive: true, force: true});
    else process.stderr.write(`Installer staging retained for diagnosis: ${staging}\n`);
  }
}

try { await main(); } catch (error) { process.stderr.write(`${error.message}\n`); process.exitCode = 2; }
