use crate::login::project_password;
use serde_json::{json, Value};
use sqlx::{
    postgres::{PgConnectOptions, PgConnection, PgSslMode},
    Connection, Executor, Row,
};
use std::{os::windows::process::CommandExt, path::PathBuf, time::Duration};
use tokio::{process::Command, time::timeout};
use zeroize::Zeroizing;

const SNAPSHOT: &str = include_str!("../../codes/snapshot.sql");
const HIDDEN: u32 = 0x08000000;
type Answer = Result<Value, &'static str>;

async fn connect() -> Result<PgConnection, &'static str> {
    let password = Zeroizing::new(project_password().map_err(|_| "local_login")?.into_bytes());
    let opts = PgConnectOptions::new_without_pgpass()
        .host("127.0.0.1")
        .port(5433)
        .username("codex_local")
        .database("codex_analytics")
        .ssl_mode(PgSslMode::Disable)
        .application_name("codex-usage-dashboard")
        .password(std::str::from_utf8(&password).map_err(|_| "local_login")?);
    timeout(Duration::from_secs(5), PgConnection::connect_with(&opts))
        .await
        .map_err(|_| "db_timeout")?
        .map_err(|_| "db_offline")
}

fn local() -> Result<PathBuf, &'static str> {
    let home = PathBuf::from(std::env::var_os("LOCALAPPDATA").ok_or("manager_config")?);
    if !home.is_absolute() {
        return Err("manager_config");
    }
    Ok(home)
}

async fn control(action: &str) -> Answer {
    if !matches!(action, "status" | "pause" | "resume") {
        return Err("invalid_request");
    }
    let home = local()?;
    let config = home.join("CodexUsageGuard/guard-config.json");
    let mut command = Command::new(home.join("CodexUsageBin/codex-guard.exe"));
    command.as_std_mut().creation_flags(HIDDEN);
    let result = timeout(
        Duration::from_secs(6),
        command.arg(action).arg(&config).kill_on_drop(true).output(),
    )
    .await
    .map_err(|_| "manager_timeout")?
    .map_err(|_| "manager_missing")?;
    if !result.status.success() {
        return Err("manager_failed");
    }
    let data: Value = serde_json::from_slice(&result.stdout).map_err(|_| "manager_output")?;
    let mut filtered = json!({});
    if action == "status" {
        if let Some(
            state @ ("confirmed" | "waiting" | "desktop_closed" | "unlinked" | "unconfirmed"),
        ) = data["trace_activity"].as_str()
        {
            filtered["trace_activity"] = json!(state);
            if matches!(state, "confirmed" | "unconfirmed") {
                if let Some(ms) = data["trace_observed_at_ms"]
                    .as_u64()
                    .filter(|n| *n > 0 && *n < 8_640_000_000_000_000)
                {
                    filtered["trace_observed_at_ms"] = json!(ms);
                }
            }
        }
    }
    for k in [
        "observed_at_ms",
        "last_success_ms",
        "normal_waits",
        "delayed_waits",
        "unacknowledged",
        "missing_files",
        "paused",
        "running",
        "new_trace_gate",
    ] {
        if let Some(x) = data.get(k) {
            if x.is_boolean()
                || x.is_number()
                || (k == "new_trace_gate"
                    && matches!(
                        x.as_str(),
                        Some(
                            "guard_blocked"
                                | "manual_stop"
                                | "not_configured"
                                | "requires_launch_checks"
                        )
                    ))
            {
                filtered[k] = x.clone();
            }
        }
    }
    if action != "status" {
        if filtered["paused"] != json!(action == "pause") {
            return Err("control_not_confirmed");
        }
        return Ok(filtered);
    }
    if let Ok(bytes) = std::fs::read(config) {
        if let Ok(c) =
            serde_json::from_slice::<Value>(bytes.strip_prefix(&[239, 187, 191]).unwrap_or(&bytes))
        {
            if let Some(gb) = c["warning_gb"].as_u64() {
                filtered["warning"] = json!(gb.saturating_mul(1_000_000_000));
            }
            let roots: Vec<_> = ["state", "traces", "db_volume"]
                .iter()
                .filter_map(|k| c[*k].as_str())
                .collect();
            if let Some(root) = roots.first().and_then(|p| p.get(..3)) {
                if roots.len() == 3
                    && root.ends_with(":\\")
                    && roots.iter().all(|s| s.starts_with(root))
                {
                    if let Some((total, free)) = space(root) {
                        filtered["capacity"] = json!(total);
                        filtered["free"] = json!(free);
                    }
                }
            }
        }
    }
    Ok(filtered)
}
fn space(root: &str) -> Option<(u64, u64)> {
    #[link(name = "kernel32")]
    extern "system" {
        fn GetDiskFreeSpaceExW(
            root: *const u16,
            avail: *mut u64,
            total: *mut u64,
            free: *mut u64,
        ) -> i32;
    }
    let path: Vec<_> = root.encode_utf16().chain([0]).collect();
    let (mut avail, mut total) = (0, 0);
    // A nul-terminated local drive root and two live u64 output buffers.
    let ok =
        unsafe { GetDiskFreeSpaceExW(path.as_ptr(), &mut avail, &mut total, std::ptr::null_mut()) };
    (ok != 0).then_some((total, avail))
}

fn cores() -> i32 {
    std::thread::available_parallelism()
        .map(|n| n.get() as i32)
        .unwrap_or(1)
}

async fn refresh() -> Result<(), sqlx::Error> {
    // A dedicated connection drops the advisory lock even when a statement fails.
    let mut c = connect().await.map_err(|_| sqlx::Error::PoolTimedOut)?;
    c.execute(
        "SET lock_timeout='8s';SET statement_timeout='45s';SELECT pg_advisory_lock(19031,8186)",
    )
    .await?;
    let mut tx = c.begin().await?;
    sqlx::query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ")
        .execute(&mut *tx)
        .await?;
    sqlx::query("SELECT mart_control.refresh_v1('dashboard',$1)")
        .bind(cores())
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    c.close().await
}

async fn read(live: bool) -> Answer {
    let mut c = connect().await?;
    let partial;
    let sql = if live {
        let a = SNAPSHOT
            .find("SELECT json_build_array('mart_time'")
            .ok_or("schema")?;
        let b = SNAPSHOT.find("WITH entries AS").ok_or("schema")?;
        let e = SNAPSHOT
            .find("SELECT json_build_array('quality'")
            .ok_or("schema")?;
        partial = format!("{}{}COMMIT;", &SNAPSHOT[..a], &SNAPSHOT[b..e]);
        &partial
    } else {
        SNAPSHOT
    };
    let rows = c.fetch_all(sql).await.map_err(|_| "db_query")?;
    let mut out = json!({"incident":[],"source":[],"cores":cores()});
    if !live {
        for k in [
            "volume",
            "run",
            "quality",
            "resource",
            "daily_resource",
            "daily_storage",
        ] {
            out[k] = json!([]);
        }
    }
    for r in rows {
        let v: Value = r.try_get(0).map_err(|_| "db_value")?;
        let a = v.as_array().ok_or("db_row")?;
        let key = a.first().and_then(Value::as_str).ok_or("db_label")?;
        match key {
            "clock" => out["now"] = a[1].clone(),
            "mart_time" => out["martTime"] = a[1].clone(),
            "volume" | "run" | "resource" | "daily_resource" | "daily_storage" | "incident"
            | "source" | "quality" => {
                out[key]
                    .as_array_mut()
                    .ok_or("db_contract")?
                    .push(Value::Array(a[1..].to_vec()));
            }
            _ => return Err("db_contract"),
        }
    }
    Ok(out)
}

pub async fn request(action: &str) -> Answer {
    if action == "pause" || action == "resume" {
        return control(action).await;
    }
    if !matches!(action, "snapshot" | "refresh" | "status") {
        return Err("invalid_request");
    }
    let stale = action == "refresh" && refresh().await.is_err();
    let (db, mgr) = tokio::join!(read(action == "status"), control("status"));
    let mut data = match db {
        Ok(v) => v,
        Err(code) => json!({"error":code}),
    };
    data["manager"] = mgr.unwrap_or_else(|e| json!({"error":e}));
    if action != "status" {
        data["stale"] = json!(stale);
    }
    Ok(data)
}
