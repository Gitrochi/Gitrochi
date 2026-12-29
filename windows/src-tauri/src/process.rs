//! 외부 프로그램(git, gh, claude) 실행

use serde::Serialize;
use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, OnceLock};
use std::time::{Duration, Instant};
use tokio::sync::{OwnedSemaphorePermit, Semaphore};

/// 여러 탭의 새로 고침이 겹쳐도 OS 프로세스·파이프를 한꺼번에 수십 개씩 만들지 않는다.
async fn process_permit() -> Result<OwnedSemaphorePermit, String> {
    static LIMIT: OnceLock<Arc<Semaphore>> = OnceLock::new();
    LIMIT
        .get_or_init(|| Arc::new(Semaphore::new(16)))
        .clone()
        .acquire_owned()
        .await
        .map_err(|e| e.to_string())
}
use wait_timeout::ChildExt;

/// Processes started for one purpose, such as one read of a repository, so that they can be stopped together.
struct Group {
    name: String,
    stopped: Arc<AtomicBool>,
}

fn groups() -> MutexGuard<'static, HashMap<String, Arc<AtomicBool>>> {
    static GROUPS: OnceLock<Mutex<HashMap<String, Arc<AtomicBool>>>> = OnceLock::new();
    GROUPS
        .get_or_init(Default::default)
        .lock()
        .unwrap_or_else(|e| e.into_inner())
}

impl Group {
    fn join(name: String) -> Self {
        let stopped = groups().entry(name.clone()).or_default().clone();
        Group { name, stopped }
    }

    fn stopped(&self) -> bool {
        self.stopped.load(Ordering::Relaxed)
    }
}

impl Drop for Group {
    fn drop(&mut self) {
        let mut groups = groups();
        // the map and this member: nobody else is in it. A stopped one stays, see stop_group
        if !self.stopped() && Arc::strong_count(&self.stopped) == 2 {
            groups.remove(&self.name);
        }
    }
}

fn stop_group(name: String) {
    let mut groups = groups();
    // A process of a stopped group may still be on its way here, so the last ones are remembered for a while
    if groups.len() > 64 {
        groups.retain(|_, stopped| Arc::strong_count(stopped) > 1);
    }
    groups
        .entry(name)
        .or_default()
        .store(true, Ordering::Relaxed);
}

/// Stops the processes started with this group, also those still waiting for their turn.
#[tauri::command]
pub async fn stop_processes(group: String) {
    stop_group(group);
}

/// Ends a process with the ones it started: Git for Windows runs the real git as a child of git.exe.
fn end(child: &mut std::process::Child) {
    #[cfg(windows)]
    {
        let mut kill = Command::new("taskkill");
        kill.args(["/PID", &child.id().to_string(), "/T", "/F"])
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        hide_window(&mut kill);
        let _ = kill.status();
    }
    let _ = child.kill();
    let _ = child.wait();
}

#[derive(Serialize)]
pub struct ProcOutput {
    status: i32,
    stdout: String,
    stderr: String,
}

/// PATH 에서 프로그램을 찾는다(Windows 는 PATHEXT 의 .exe/.cmd 등도 붙여 본다)
pub fn find_program(program: &str) -> Option<PathBuf> {
    if program.contains('/') || program.contains('\\') {
        let p = PathBuf::from(program);
        return p.is_file().then_some(p);
    }
    let exts: Vec<String> = if cfg!(windows) {
        let pathext = std::env::var("PATHEXT").unwrap_or_else(|_| ".COM;.EXE;.BAT;.CMD".into());
        let mut v = vec![String::new()];
        v.extend(
            pathext
                .split(';')
                .filter(|e| !e.is_empty())
                .map(|e| e.to_lowercase()),
        );
        v
    } else {
        vec![String::new()]
    };
    let path = std::env::var_os("PATH")?;
    for dir in std::env::split_paths(&path) {
        for ext in &exts {
            let candidate = dir.join(format!("{program}{ext}"));
            if candidate.is_file() && (cfg!(windows) && !ext.is_empty() || !cfg!(windows)) {
                return Some(candidate);
            }
        }
    }
    None
}

/// 운영체제 기본 경로 형식으로(Windows 는 / 를 \ 로). git 은 C:/a/b 로 주지만 일부 Windows API 는 \ 만 받는다.
pub fn native(p: &str) -> String {
    if cfg!(windows) {
        p.replace('/', "\\")
    } else {
        p.to_string()
    }
}

// 명령들은 async 로 둔다: Tauri 는 async 가 아닌 명령을 화면(메인) 스레드에서 돌려, 오래 걸리면 창이 '응답 없음'이 된다
#[tauri::command]
pub async fn which(program: String) -> Option<String> {
    tauri::async_runtime::spawn_blocking(move || {
        find_program(&program).map(|p| p.to_string_lossy().into_owned())
    })
    .await
    .ok()
    .flatten()
}

pub fn hide_window(cmd: &mut Command) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    #[cfg(not(windows))]
    let _ = cmd;
}

const STOPPED: &str = "Stopped";

#[allow(clippy::too_many_arguments)]
fn run_blocking(
    program: String,
    args: Vec<String>,
    cwd: Option<String>,
    env: HashMap<String, String>,
    stdin: Option<String>,
    timeout: Duration,
    binary: bool,
    group: Option<&Group>,
) -> Result<ProcOutput, String> {
    if group.is_some_and(Group::stopped) {
        return Err(STOPPED.into());
    }
    let exe = find_program(&program).unwrap_or_else(|| PathBuf::from(&program));
    let mut cmd = Command::new(&exe);
    cmd.args(&args)
        .envs(&env)
        .stdin(if stdin.is_some() {
            Stdio::piped()
        } else {
            Stdio::null()
        })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    if let Some(dir) = cwd.as_deref().filter(|d| !d.is_empty()) {
        let dir = native(dir);
        if !Path::new(&dir).is_dir() {
            return Err(format!("Folder not found: {dir}"));
        }
        cmd.current_dir(dir);
    }
    hide_window(&mut cmd);
    let name = Path::new(&program)
        .file_name()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or(program.clone());
    let mut child = cmd
        .spawn()
        .map_err(|e| format!("Couldn't run {name}: {e}"))?;

    if let (Some(input), Some(mut pipe)) = (stdin, child.stdin.take()) {
        std::thread::spawn(move || {
            let _ = pipe.write_all(input.as_bytes());
        });
    }
    // 출력이 많을 때 파이프가 가득 차 멈추지 않도록 stdout·stderr 를 따로 비운다
    let mut out = child.stdout.take().ok_or("stdout")?;
    let mut err = child.stderr.take().ok_or("stderr")?;
    let out_thread = std::thread::spawn(move || {
        let mut buf = Vec::new();
        let _ = out.read_to_end(&mut buf);
        buf
    });
    let err_thread = std::thread::spawn(move || {
        let mut buf = Vec::new();
        let _ = err.read_to_end(&mut buf);
        buf
    });

    let started = Instant::now();
    let status = loop {
        let left = timeout.saturating_sub(started.elapsed());
        // a process in a group looks now and then whether it is still wanted
        let wait = group.map_or(left, |_| left.min(Duration::from_millis(50)));
        if let Some(s) = child.wait_timeout(wait).map_err(|e| e.to_string())? {
            break s.code().unwrap_or(-1);
        }
        if group.is_some_and(Group::stopped) {
            end(&mut child);
            return Err(STOPPED.into());
        }
        if started.elapsed() >= timeout {
            let _ = child.kill();
            let _ = child.wait();
            break -2;
        }
    };
    let stdout = out_thread.join().unwrap_or_default();
    let stderr = err_thread.join().unwrap_or_default();
    let mut stderr = String::from_utf8_lossy(&stderr).into_owned();
    if status == -2 {
        stderr.push_str(&format!(
            "\n{name} didn't finish within {}s and was stopped.",
            timeout.as_secs()
        ));
    }
    // binary: 이미지처럼 글이 아닌 출력은 그대로(base64) 넘긴다
    let stdout = if binary {
        crate::net::base64(&stdout)
    } else {
        String::from_utf8_lossy(&stdout).into_owned()
    };
    Ok(ProcOutput {
        status,
        stdout,
        stderr,
    })
}

/// 프로그램을 실행하고 끝날 때까지 기다린다. 종료 코드와 출력을 그대로 돌려준다.
/// group: `stop_processes` ends it early.
#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn run_process(
    program: String,
    args: Vec<String>,
    cwd: Option<String>,
    env: Option<HashMap<String, String>>,
    stdin: Option<String>,
    timeout_ms: Option<u64>,
    group: Option<String>,
) -> Result<ProcOutput, String> {
    let timeout = Duration::from_millis(timeout_ms.unwrap_or(120_000));
    let group = group.map(Group::join);
    let permit = process_permit().await?;
    tauri::async_runtime::spawn_blocking(move || {
        let _permit = permit;
        run_blocking(
            program,
            args,
            cwd,
            env.unwrap_or_default(),
            stdin,
            timeout,
            false,
            group.as_ref(),
        )
    })
    .await
    .map_err(|e| e.to_string())?
}

/// run_process 와 같되 stdout 을 바이트 그대로 base64 로(git show 로 이미지 읽기 등)
#[tauri::command]
pub async fn run_process_bytes(
    program: String,
    args: Vec<String>,
    cwd: Option<String>,
    env: Option<HashMap<String, String>>,
) -> Result<ProcOutput, String> {
    let permit = process_permit().await?;
    tauri::async_runtime::spawn_blocking(move || {
        let _permit = permit;
        run_blocking(
            program,
            args,
            cwd,
            env.unwrap_or_default(),
            None,
            Duration::from_secs(60),
            true,
            None,
        )
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::{groups, process_permit, run_blocking, stop_group, Group};
    use std::collections::HashMap;
    use std::future::Future;
    use std::task::{Context, Poll, Waker};
    use std::time::{Duration, Instant};

    fn wait_seconds(seconds: u32, group: Option<&Group>) -> Result<i32, String> {
        let (program, args) = if cfg!(windows) {
            (
                "ping",
                vec!["-n".into(), (seconds + 1).to_string(), "127.0.0.1".into()],
            )
        } else {
            ("sleep", vec![seconds.to_string()])
        };
        run_blocking(
            program.into(),
            args,
            None,
            HashMap::new(),
            None,
            Duration::from_secs(60),
            false,
            group,
        )
        .map(|out| out.status)
    }

    #[test]
    fn stopping_a_group_ends_its_processes_and_no_others() {
        let started = Instant::now();
        let read = std::thread::spawn(|| wait_seconds(30, Some(&Group::join("read-1".into()))));
        let other = std::thread::spawn(|| wait_seconds(1, Some(&Group::join("read-2".into()))));
        std::thread::sleep(Duration::from_millis(300));
        stop_group("read-1".into());
        assert!(read.join().unwrap().is_err());
        assert_eq!(other.join().unwrap(), Ok(0));
        assert!(started.elapsed() < Duration::from_secs(20));
        // one that arrives after its group was stopped doesn't start
        assert!(wait_seconds(30, Some(&Group::join("read-1".into()))).is_err());
        assert!(started.elapsed() < Duration::from_secs(20));
        assert!(!groups().contains_key("read-2"));
    }

    #[test]
    fn queued_processes_wait_without_starting_blocking_threads() {
        tauri::async_runtime::block_on(async {
            let mut held = Vec::new();
            for _ in 0..16 {
                held.push(process_permit().await.unwrap());
            }
            let mut waiting = Box::pin(process_permit());
            let mut cx = Context::from_waker(Waker::noop());
            assert!(matches!(waiting.as_mut().poll(&mut cx), Poll::Pending));
            held.pop();
            assert!(waiting.await.is_ok());
        });
    }
}
