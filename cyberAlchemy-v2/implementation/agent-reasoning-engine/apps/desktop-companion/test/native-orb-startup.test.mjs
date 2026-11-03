import assert from 'node:assert/strict';
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import test from 'node:test';

// Compile the owning production sections, not a JavaScript reimplementation.
// Only disposable Rust test children run: no Slint/Tauri entry or GUI is linked.
const dashboard = readFileSync(new URL('../src-tauri/src/main.rs', import.meta.url), 'utf8');
const orb = readFileSync(new URL('../experiments/native-orb/src/main.rs', import.meta.url), 'utf8');
function section(source, name) {
  const start = `// BEGIN ${name}`, end = `// END ${name}`;
  assert.equal(source.split(start).length, 2);
  assert.equal(source.split(end).length, 2);
  return source.slice(source.indexOf(start) + start.length, source.indexOf(end));
}

test('production startup acknowledgment handles process readiness, forwarding and bounded refusal without GUI', {
  skip: process.platform !== 'linux' ? 'Run with the repository Linux toolchain; Windows native qualification remains separate' : false,
  timeout: 60_000,
}, () => {
  const root = mkdtempSync(join(tmpdir(), 'are-orb-startup-test-'));
  try {
    const fixture = join(root, 'startup.rs'), binary = join(root, 'startup-test');
    writeFileSync(fixture, section(dashboard, 'NATIVE ORB STARTUP OWNER')
      + section(orb, 'NATIVE ORB STARTUP PRODUCER') + String.raw`
#[cfg(test)]
mod tests {
    use super::{native_orb_startup::{self, Failure, Outcome}, native_startup_notify};
    use std::io::Write;
    use std::process::{Child, Command, Stdio};
    use std::time::{Duration, Instant};

    fn command(mode: &str) -> Command {
        let mut command = Command::new(std::env::current_exe().unwrap());
        command.args(["--ignored", "--exact", "tests::startup_child_probe", "--nocapture", "--test-threads=1"])
            .env("ARE_ORB_STARTUP_TEST_MODE", mode);
        command
    }
    fn send(frame: &str) {
        let address = std::env::var("ARE_NATIVE_STARTUP_ADDRESS").unwrap();
        let mut stream = std::net::TcpStream::connect(address).unwrap();
        stream.write_all(frame.as_bytes()).unwrap();
        stream.shutdown(std::net::Shutdown::Write).unwrap();
    }
    fn stop(mut child: Child) {
        if child.try_wait().unwrap().is_none() { child.kill().unwrap(); }
        child.wait().unwrap();
    }
    fn refused(mode: &str, budget: Duration, reason: &str) -> Failure {
        let error = native_orb_startup::launch(command(mode), budget).unwrap_err();
        assert_eq!(error.reason, reason);
        assert!(error.child_id.is_some());
        assert!(error.cleanup_confirmed, "{}", error);
        error
    }

    #[test]
    #[ignore = "Private disposable child invoked only by these owning tests"]
    fn startup_child_probe() {
        let mode = std::env::var("ARE_ORB_STARTUP_TEST_MODE").unwrap();
        match mode.as_str() {
            "initialized" => native_startup_notify("initialized").unwrap(),
            "forwarded" => { native_startup_notify("forwarded").unwrap(); return; },
            "exit" => std::process::exit(17),
            "silent" => {},
            "wrong-then-valid" => {
                send("ARE_NATIVE_STARTUP/v1 wrong initialized\n");
                native_startup_notify("forwarded").unwrap();
                return;
            },
            "invalid" | "oversize" => {
                let token = std::env::var("ARE_NATIVE_STARTUP_TOKEN").unwrap();
                let tail = if mode == "oversize" { "x".repeat(200) } else { "unknown".into() };
                send(&format!("ARE_NATIVE_STARTUP/v1 {token} {tail}\n"));
            },
            "flood" => { for _ in 0..32 { send("unrelated\n"); } },
            "partial" => {
                let mut stream = std::net::TcpStream::connect(std::env::var("ARE_NATIVE_STARTUP_ADDRESS").unwrap()).unwrap();
                stream.write_all(b"partial").unwrap();
                std::thread::sleep(Duration::from_secs(5));
                return;
            },
            "producer-direct" => { assert_eq!(native_startup_notify("initialized"), Ok(())); return; },
            "producer-address" => { assert_eq!(native_startup_notify("initialized"), Err("native-startup.address-invalid")); return; },
            "producer-token" => { assert_eq!(native_startup_notify("initialized"), Err("native-startup.token-invalid")); return; },
            "producer-status" => { assert_eq!(native_startup_notify("invalid"), Err("native-startup.status-invalid")); return; },
            _ => panic!("Unexpected test mode"),
        }
        std::thread::sleep(Duration::from_secs(5));
    }
    #[test]
    fn initialization_is_acknowledged_and_owned_child_is_reaped_by_test() {
        let (child, outcome) = native_orb_startup::launch(command("initialized"), Duration::from_secs(2)).unwrap();
        assert_eq!(outcome, Outcome::Initialized); stop(child);
    }
    #[test]
    fn forwarding_receipt_survives_immediate_process_exit() {
        for _ in 0..20 {
            let (child, outcome) = native_orb_startup::launch(command("forwarded"), Duration::from_secs(2)).unwrap();
            assert_eq!(outcome, Outcome::Forwarded); stop(child);
        }
    }
    #[test]
    fn unrelated_nonce_is_not_readiness_and_queued_valid_forwarding_is_accepted() {
        for _ in 0..20 {
            let (child, outcome) = native_orb_startup::launch(command("wrong-then-valid"), Duration::from_secs(2)).unwrap();
            assert_eq!(outcome, Outcome::Forwarded); stop(child);
        }
    }
    #[test]
    fn early_exit_is_not_readiness() {
        assert_eq!(refused("exit", Duration::from_secs(2), "native-startup.exited-before-receipt").exit_code, Some(17));
    }
    #[test]
    fn silent_child_times_out_and_owned_process_termination_is_confirmed() {
        let start = Instant::now();
        refused("silent", Duration::from_millis(150), "native-startup.timed-out");
        assert!(start.elapsed() < Duration::from_secs(2));
    }
    #[test]
    fn partial_connection_cannot_hold_the_startup_deadline() {
        let start = Instant::now();
        refused("partial", Duration::from_millis(150), "native-startup.timed-out");
        assert!(start.elapsed() < Duration::from_secs(2));
    }
    #[test]
    fn correlated_invalid_and_oversize_frames_refuse_and_reap() {
        for mode in ["invalid", "oversize"] {
            refused(mode, Duration::from_secs(2), "native-startup.receipt-invalid");
        }
    }
    #[test]
    fn unrelated_connection_flood_is_bounded() {
        refused("flood", Duration::from_secs(2), "native-startup.receipt-limit");
    }
    #[test]
    fn budget_and_spawn_errors_have_no_child_to_clean() {
        for budget in [Duration::ZERO, Duration::from_secs(16)] {
            let error = native_orb_startup::launch(command("initialized"), budget).unwrap_err();
            assert_eq!(error.reason, "native-startup.budget-invalid");
            assert_eq!(error.child_id, None); assert!(error.cleanup_confirmed);
        }
        let error = native_orb_startup::launch(Command::new("/ARE-deliberately-absent-startup-child"), Duration::from_secs(1)).unwrap_err();
        assert_eq!(error.reason, "native-startup.spawn-failed");
        assert_eq!(error.child_id, None); assert!(error.cleanup_confirmed);
    }
    #[test]
    fn producer_preserves_direct_launch_and_rejects_invalid_or_nonlocal_configuration() {
        let cases = [
            ("producer-direct", None, None),
            ("producer-address", Some("192.0.2.1:12345"), Some("a".repeat(32))),
            ("producer-address", Some("127.0.0.1:0"), Some("a".repeat(32))),
            ("producer-address", Some("[::1]:12345"), Some("a".repeat(32))),
            ("producer-address", None, Some("a".repeat(32))),
            ("producer-token", Some("127.0.0.1:12345"), None),
            ("producer-token", Some("127.0.0.1:12345"), Some("INVALID".into())),
            ("producer-status", Some("127.0.0.1:12345"), Some("a".repeat(32))),
        ];
        for (mode, address, token) in cases {
            let mut child = command(mode);
            child.env_remove("ARE_NATIVE_STARTUP_ADDRESS").env_remove("ARE_NATIVE_STARTUP_TOKEN");
            if let Some(address) = address { child.env("ARE_NATIVE_STARTUP_ADDRESS", address); }
            if let Some(token) = token { child.env("ARE_NATIVE_STARTUP_TOKEN", token); }
            assert!(child.stdout(Stdio::null()).stderr(Stdio::inherit()).status().unwrap().success());
        }
    }
}
`);
    const toolchain = fileURLToPath(new URL('../../../../../tools/toolchain/run', import.meta.url));
    const compiled = spawnSync(toolchain, ['rustc', '--test', '--edition=2021', fixture, '-o', binary],
      {encoding: 'utf8', timeout: 30_000, maxBuffer: 1024 * 1024});
    assert.equal(compiled.status, 0, compiled.stderr);
    const ran = spawnSync(binary, ['--test-threads=1'], {encoding: 'utf8', timeout: 20_000, maxBuffer: 1024 * 1024});
    assert.equal(ran.status, 0, `${ran.stdout}\n${ran.stderr}`);
    assert.match(ran.stdout, /10 passed; 0 failed; 1 ignored/u);
    console.log(ran.stdout.trim());
  } finally { rmSync(root, {recursive: true, force: true}); }
});

test('real launcher and orb bind acknowledgments to window initialization or existing-instance forwarding', () => {
  assert.match(dashboard, /native_orb_startup::launch\(command, Duration::from_secs\(10\)\)/u);
  const start = dashboard.indexOf('Bundled native orb startup failed:');
  assert.ok(start > 0);
  assert.match(dashboard.slice(start, start + 140), /std::process::exit\(2\)/u);
  assert.match(section(dashboard, 'NATIVE ORB STARTUP OWNER'), /stderr\(Stdio::inherit\(\)\)/u);
  assert.match(orb, /orb\.show\(\)\?;\s*if let Err\(error\) = native_startup_notify\("initialized"\)/u);
  assert.equal(orb.match(/native_startup_notify\("forwarded"\)/gu)?.length, 2);
  assert.match(orb, /command\.env_remove\("ARE_NATIVE_STARTUP_ADDRESS"\)\s*\.env_remove\("ARE_NATIVE_STARTUP_TOKEN"\)/u);
});
