//! In-app update check (v1.1.5, extended with silent/notice push policy).
//!
//! Everything that decides *whether* an update exists is pure and unit-tested:
//! strict SemVer 2.0.0 comparison (with `v` prefix tolerated, pre-release
//! precedence, build metadata ignored, malformed strings rejected), GitHub
//! Release parsing, per-platform asset matching (Windows `.msi` / `.exe`,
//! Android `.apk`) and the publisher-declared push policy marker
//! (`<!-- noteforge:policy=silent|notice -->` in the release body, default notice).
//! Only `fetch_latest_release_json` / `open_external_url` touch the network or
//! the OS: the front-end calls `check_app_update` once in the background after
//! startup (only `notice` releases pop a one-time reminder; failures stay
//! silent) and again from 设置 → 诊断 → 检查更新 manual checks.

use std::cmp::Ordering;
use std::time::Duration;

use serde::Serialize;

use crate::error::{AppError, AppResult};

pub const GITHUB_RELEASES_LATEST_URL: &str =
    "https://api.github.com/repos/whitegivecraig/NoteForge/releases/latest";
pub const GITHUB_RELEASES_LIST_URL: &str =
    "https://api.github.com/repos/whitegivecraig/NoteForge/releases?per_page=30";
pub const GITHUB_RELEASES_PAGE_URL: &str =
    "https://github.com/whitegivecraig/NoteForge/releases";

/// Current platform's app version: Android reads `NOTEFORGE_ANDROID_VERSION`
/// (injected from `src-tauri/tauri.android.conf.json` by `build.rs`), while
/// desktop reads `CARGO_PKG_VERSION`.
pub fn current_app_version() -> &'static str {
    #[cfg(target_os = "android")]
    {
        option_env!("NOTEFORGE_ANDROID_VERSION").unwrap_or(env!("CARGO_PKG_VERSION"))
    }
    #[cfg(not(target_os = "android"))]
    {
        env!("CARGO_PKG_VERSION")
    }
}

/// GitHub rejects requests without a User-Agent with HTTP 403.
fn user_agent() -> String {
    format!("NoteForge/{}", current_app_version())
}
const CONNECT_TIMEOUT: Duration = Duration::from_secs(5);
const REQUEST_TIMEOUT: Duration = Duration::from_secs(10);
const MAX_RELEASE_NOTES_CHARS: usize = 4000;

// ---------------------------------------------------------------------------
// Publisher-declared push policy (same convention as the Starlore repo)
// ---------------------------------------------------------------------------

/// 发布方在 GitHub Release 正文里用 HTML 注释声明这一版的客户端推送策略：
/// - `<!-- noteforge:policy=silent -->`：静默更新，启动时不主动弹窗，只在
///   「设置 → 诊断 → 检查更新」手动检查时可见；
/// - `<!-- noteforge:policy=notice -->`：提醒更新，启动后台检查发现新版本后
///   自动弹出一次提醒（同一版本只弹一次）。
///
/// 正文没有标记、标记值无法识别或注释未闭合时一律按 `Notice` 处理，避免发布方
/// 漏写标记时更新悄悄推不出去（与 Starlore 的 normalizePolicy 保持一致）。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum UpdatePolicy {
    Silent,
    Notice,
}

impl UpdatePolicy {
    pub fn as_str(self) -> &'static str {
        match self {
            UpdatePolicy::Silent => "silent",
            UpdatePolicy::Notice => "notice",
        }
    }
}

const POLICY_MARKER_PREFIX: &str = "noteforge:policy=";

/// 注释内部若是 `noteforge:policy=<value>` 标记，返回 `<value>` 去掉首尾空白后的部分。
fn policy_marker_value(comment_inner: &str) -> Option<&str> {
    let trimmed = comment_inner.trim();
    let prefix = trimmed.as_bytes().get(..POLICY_MARKER_PREFIX.len())?;
    if !prefix.eq_ignore_ascii_case(POLICY_MARKER_PREFIX.as_bytes()) {
        return None;
    }
    Some(trimmed[POLICY_MARKER_PREFIX.len()..].trim())
}

fn next_html_comment<'a>(rest: &'a str) -> Option<(usize, &'a str, &'a str)> {
    let start = rest.find("<!--")?;
    let after_open = &rest[start + 4..];
    let end = after_open.find("-->")?;
    Some((start, &after_open[..end], &after_open[end + 3..]))
}

/// 读取 Release 正文里的策略标记；重复出现时第一处有效标记生效。
pub fn parse_policy_marker(body: &str) -> Option<UpdatePolicy> {
    let mut rest = body;
    while let Some((_, inner, after)) = next_html_comment(rest) {
        if let Some(value) = policy_marker_value(inner) {
            if value.eq_ignore_ascii_case("silent") {
                return Some(UpdatePolicy::Silent);
            }
            if value.eq_ignore_ascii_case("notice") {
                return Some(UpdatePolicy::Notice);
            }
        }
        rest = after;
    }
    None
}

/// 这一版最终生效的推送策略；没有可识别标记时默认 `Notice`。
pub fn release_update_policy(body: &str) -> UpdatePolicy {
    parse_policy_marker(body).unwrap_or(UpdatePolicy::Notice)
}

/// 从展示给用户的更新说明里剔除 `noteforge:policy` 标记注释（其他 HTML 注释原样保留）。
/// 标记独占一行时整行删掉，避免更新说明里留下多余空行；行内标记只删注释本身。
pub fn strip_policy_markers(body: &str) -> String {
    let mut out = String::with_capacity(body.len());
    let mut rest = body;
    while let Some((start, inner, after)) = next_html_comment(rest) {
        if policy_marker_value(inner).is_some() {
            let before = &rest[..start];
            let line_start = before.rfind('\n').map(|idx| idx + 1).unwrap_or(0);
            let only_space_before = before[line_start..].trim().is_empty();
            let after_line_end = after.find('\n').unwrap_or(after.len());
            let only_space_after = after[..after_line_end].trim().is_empty();
            if only_space_before && only_space_after {
                out.push_str(&before[..line_start]);
                rest = if after_line_end < after.len() {
                    &after[after_line_end + 1..]
                } else {
                    ""
                };
            } else {
                out.push_str(before);
                rest = after;
            }
        } else {
            out.push_str(&rest[..start]);
            out.push_str("<!--");
            out.push_str(inner);
            out.push_str("-->");
            rest = after;
        }
    }
    out.push_str(rest);
    out.replace("\r\n", "\n")
        .replace('\r', "\n")
        .trim()
        .to_string()
}

// ---------------------------------------------------------------------------
// Strict SemVer 2.0.0 parsing + ordering
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PreId {
    Numeric(u64),
    Alpha(String),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SemVer {
    pub major: u64,
    pub minor: u64,
    pub patch: u64,
    pub pre: Vec<PreId>,
}

fn parse_core_number(raw: &str) -> Option<u64> {
    if raw.is_empty() || !raw.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    // SemVer 2.0.0: numeric identifiers must not include leading zeroes.
    if raw.len() > 1 && raw.starts_with('0') {
        return None;
    }
    raw.parse::<u64>().ok()
}

fn parse_prerelease(raw: &str) -> Option<Vec<PreId>> {
    if raw.is_empty() {
        return None;
    }
    let mut out = Vec::new();
    for ident in raw.split('.') {
        if ident.is_empty() {
            return None;
        }
        if !ident
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-')
        {
            return None;
        }
        if ident.bytes().all(|b| b.is_ascii_digit()) {
            // Numeric pre-release identifiers also reject leading zeroes.
            if ident.len() > 1 && ident.starts_with('0') {
                return None;
            }
            out.push(PreId::Numeric(ident.parse::<u64>().ok()?));
        } else {
            out.push(PreId::Alpha(ident.to_string()));
        }
    }
    Some(out)
}

fn is_valid_build_metadata(raw: &str) -> bool {
    if raw.is_empty() {
        return false;
    }
    raw.split('.').all(|ident| {
        !ident.is_empty()
            && ident
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-')
    })
}

/// Parses a strict SemVer 2.0.0 string. A single leading `v` / `V` is tolerated
/// (`v1.1.5`), build metadata (`+abc`) is accepted but ignored for ordering.
pub fn parse_version(raw: &str) -> Option<SemVer> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    let trimmed = trimmed
        .strip_prefix('v')
        .or_else(|| trimmed.strip_prefix('V'))
        .unwrap_or(trimmed);
    let (without_build, build) = match trimmed.split_once('+') {
        Some((head, tail)) => (head, Some(tail)),
        None => (trimmed, None),
    };
    if let Some(build) = build {
        if !is_valid_build_metadata(build) || build.contains('+') {
            return None;
        }
    }
    let (core, pre_raw) = match without_build.split_once('-') {
        Some((head, tail)) => (head, Some(tail)),
        None => (without_build, None),
    };
    let mut parts = core.split('.');
    let major = parse_core_number(parts.next()?)?;
    let minor = parse_core_number(parts.next()?)?;
    let patch = parse_core_number(parts.next()?)?;
    if parts.next().is_some() {
        return None;
    }
    let pre = match pre_raw {
        Some(raw_pre) => parse_prerelease(raw_pre)?,
        None => Vec::new(),
    };
    Some(SemVer {
        major,
        minor,
        patch,
        pre,
    })
}

fn compare_prerelease(a: &[PreId], b: &[PreId]) -> Ordering {
    match (a.is_empty(), b.is_empty()) {
        (true, true) => return Ordering::Equal,
        // A pre-release has lower precedence than the normal release.
        (true, false) => return Ordering::Greater,
        (false, true) => return Ordering::Less,
        (false, false) => {}
    }
    for (left, right) in a.iter().zip(b.iter()) {
        let ord = match (left, right) {
            (PreId::Numeric(x), PreId::Numeric(y)) => x.cmp(y),
            // Numeric identifiers always have lower precedence than alphanumeric ones.
            (PreId::Numeric(_), PreId::Alpha(_)) => Ordering::Less,
            (PreId::Alpha(_), PreId::Numeric(_)) => Ordering::Greater,
            (PreId::Alpha(x), PreId::Alpha(y)) => x.as_str().cmp(y.as_str()),
        };
        if ord != Ordering::Equal {
            return ord;
        }
    }
    a.len().cmp(&b.len())
}

pub fn compare_semver(a: &SemVer, b: &SemVer) -> Ordering {
    a.major
        .cmp(&b.major)
        .then_with(|| a.minor.cmp(&b.minor))
        .then_with(|| a.patch.cmp(&b.patch))
        .then_with(|| compare_prerelease(&a.pre, &b.pre))
}

/// Returns `None` when either side is not a valid version string.
pub fn compare_versions(a: &str, b: &str) -> Option<Ordering> {
    let va = parse_version(a)?;
    let vb = parse_version(b)?;
    Some(compare_semver(&va, &vb))
}

/// `true` only when `latest` is strictly newer than `current`.
pub fn is_newer_version(current: &str, latest: &str) -> Option<bool> {
    Some(compare_versions(current, latest)? == Ordering::Less)
}

/// Canonical display form without the `v` prefix or build metadata.
pub fn normalize_version(raw: &str) -> Option<String> {
    let v = parse_version(raw)?;
    let mut out = format!("{}.{}.{}", v.major, v.minor, v.patch);
    if !v.pre.is_empty() {
        out.push('-');
        let ids: Vec<String> = v
            .pre
            .iter()
            .map(|id| match id {
                PreId::Numeric(n) => n.to_string(),
                PreId::Alpha(s) => s.clone(),
            })
            .collect();
        out.push_str(&ids.join("."));
    }
    Some(out)
}

// ---------------------------------------------------------------------------
// GitHub Release parsing + per-platform asset selection
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ReleaseAsset {
    pub name: String,
    pub browser_download_url: String,
    pub size: Option<u64>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GithubRelease {
    pub tag_name: String,
    pub name: String,
    pub body: String,
    pub html_url: String,
    pub published_at: Option<String>,
    pub assets: Vec<ReleaseAsset>,
    pub draft: bool,
    pub prerelease: bool,
}

/// Payload returned to the frontend (`check_app_update`). camelCase JSON.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AppUpdateInfo {
    pub current_version: String,
    pub latest_version: String,
    pub update_available: bool,
    pub release_name: String,
    pub release_notes: String,
    pub release_url: String,
    pub asset_name: Option<String>,
    pub asset_url: Option<String>,
    pub asset_size: Option<u64>,
    pub published_at: Option<String>,
    pub platform: String,
    /// 发布方声明的推送策略：`silent`（静默）或 `notice`（启动提醒一次）。
    pub policy: String,
}

/// Parses a release tag into an optional platform channel and its SemVer.
/// Supported forms:
/// - `android-v1.2.3` / `android-1.2.3` -> `(Some("android"), 1.2.3)`
/// - `win-v1.2.3` / `windows-v1.2.3` / `desktop-v1.2.3` -> `(Some("windows"), 1.2.3)`
/// - `v1.2.3` / `1.2.3` -> `(None, 1.2.3)` (legacy unified release tag)
pub fn parse_platform_tag(raw: &str) -> Option<(Option<&'static str>, SemVer)> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    let lower = trimmed.to_ascii_lowercase();
    for (prefix, platform) in [
        ("android-", "android"),
        ("windows-", "windows"),
        ("win-", "windows"),
        ("desktop-", "windows"),
    ] {
        if lower.starts_with(prefix) {
            let rest = &trimmed[prefix.len()..];
            return parse_version(rest).map(|v| (Some(platform), v));
        }
    }
    parse_version(trimmed).map(|v| (None, v))
}

fn normalize_platform_name(platform: &str) -> &'static str {
    match platform.trim().to_ascii_lowercase().as_str() {
        "windows" | "win" | "win32" | "desktop" => "windows",
        "android" => "android",
        "macos" | "mac" | "darwin" | "osx" => "macos",
        "linux" => "linux",
        "ios" => "ios",
        _ => "",
    }
}

fn parse_github_release_value(value: &serde_json::Value) -> Result<GithubRelease, String> {
    let tag_name = value
        .get("tag_name")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "响应缺少 tag_name".to_string())?
        .to_string();
    let name = value
        .get("name")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string();
    let body = value
        .get("body")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let html_url = value
        .get("html_url")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .unwrap_or_else(|| GITHUB_RELEASES_PAGE_URL.to_string());
    let published_at = value
        .get("published_at")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let draft = value
        .get("draft")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    let prerelease = value
        .get("prerelease")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    let mut assets = Vec::new();
    if let Some(arr) = value.get("assets").and_then(|v| v.as_array()) {
        for item in arr {
            let name = item
                .get("name")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim();
            let url = item
                .get("browser_download_url")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim();
            if name.is_empty() || url.is_empty() {
                continue;
            }
            assets.push(ReleaseAsset {
                name: name.to_string(),
                browser_download_url: url.to_string(),
                size: item.get("size").and_then(|v| v.as_u64()),
            });
        }
    }
    Ok(GithubRelease {
        tag_name,
        name,
        body,
        html_url,
        published_at,
        assets,
        draft,
        prerelease,
    })
}

pub fn parse_github_release(json: &str) -> Result<GithubRelease, String> {
    let value: serde_json::Value =
        serde_json::from_str(json).map_err(|e| format!("响应不是有效 JSON：{e}"))?;
    parse_github_release_value(&value)
}

/// Parses either a GitHub `/releases` JSON array or a single `/releases/latest`
/// JSON object so callers and fixtures work seamlessly across both formats.
pub fn parse_github_releases(json: &str) -> Result<Vec<GithubRelease>, String> {
    let value: serde_json::Value =
        serde_json::from_str(json).map_err(|e| format!("响应不是有效 JSON：{e}"))?;
    if let Some(arr) = value.as_array() {
        let mut out = Vec::new();
        for item in arr {
            if let Ok(release) = parse_github_release_value(item) {
                out.push(release);
            }
        }
        return Ok(out);
    }
    Ok(vec![parse_github_release_value(&value)?])
}

/// Selects the highest stable SemVer release that belongs to `platform`.
/// - Platform-prefixed tags (`android-v*`, `win-v*`, `windows-v*`, `desktop-v*`)
///   only match their own platform.
/// - Legacy unified tags (`v*`) match `platform` when they contain a matching
///   installer asset (or have no assets at all for Windows, preserving
///   compatibility with release-page-only entries).
pub fn select_latest_release_for_platform<'a>(
    releases: &'a [GithubRelease],
    platform: &str,
) -> Option<&'a GithubRelease> {
    let target = normalize_platform_name(platform);
    let mut best: Option<(&'a GithubRelease, SemVer)> = None;

    for release in releases {
        if release.draft || release.prerelease {
            continue;
        }
        let Some((tag_platform, semver)) = parse_platform_tag(&release.tag_name) else {
            continue;
        };
        let matches = match tag_platform {
            Some(explicit) => explicit == target,
            None => {
                if select_asset_for_platform(&release.assets, platform).is_some() {
                    true
                } else {
                    target == "windows" && release.assets.is_empty()
                }
            }
        };
        if !matches {
            continue;
        }
        let is_better = match &best {
            None => true,
            Some((_, current_best)) => compare_semver(&semver, current_best) == Ordering::Greater,
        };
        if is_better {
            best = Some((release, semver));
        }
    }

    best.map(|(release, _)| release)
}

/// Preferred installer extensions per platform, highest priority first.
/// Windows ships both `.msi` (WiX) and `.exe` (NSIS): prefer `.msi`.
pub fn platform_asset_extensions(platform: &str) -> &'static [&'static str] {
    match platform.trim().to_ascii_lowercase().as_str() {
        "windows" | "win" | "win32" => &[".msi", ".exe"],
        "android" => &[".apk"],
        "macos" | "mac" | "darwin" | "osx" => &[".dmg", ".pkg"],
        "linux" => &[".appimage", ".deb", ".rpm"],
        _ => &[],
    }
}

pub fn select_asset_for_platform<'a>(
    assets: &'a [ReleaseAsset],
    platform: &str,
) -> Option<&'a ReleaseAsset> {
    let extensions = platform_asset_extensions(platform);
    for ext in extensions {
        if let Some(asset) = assets.iter().find(|asset| {
            let lower = asset.name.to_ascii_lowercase();
            lower.ends_with(ext) && !asset.browser_download_url.trim().is_empty()
        }) {
            return Some(asset);
        }
    }
    None
}

fn clip_release_notes(body: &str) -> String {
    let normalized = body.replace("\r\n", "\n").replace('\r', "\n");
    let trimmed = normalized.trim();
    if trimmed.chars().count() <= MAX_RELEASE_NOTES_CHARS {
        return trimmed.to_string();
    }
    let clipped: String = trimmed.chars().take(MAX_RELEASE_NOTES_CHARS).collect();
    format!("{}…", clipped.trim_end())
}

fn format_semver(v: &SemVer) -> String {
    let mut out = format!("{}.{}.{}", v.major, v.minor, v.patch);
    if !v.pre.is_empty() {
        out.push('-');
        let ids: Vec<String> = v
            .pre
            .iter()
            .map(|id| match id {
                PreId::Numeric(n) => n.to_string(),
                PreId::Alpha(s) => s.clone(),
            })
            .collect();
        out.push_str(&ids.join("."));
    }
    out
}

pub fn build_update_info(
    release: &GithubRelease,
    current_version: &str,
    platform: &str,
) -> Result<AppUpdateInfo, String> {
    let current = parse_version(current_version)
        .ok_or_else(|| format!("当前版本号无法识别：{current_version}"))?;
    let (_, latest) = parse_platform_tag(&release.tag_name)
        .ok_or_else(|| format!("最新发布版本号无法识别：{}", release.tag_name))?;
    let latest_version = format_semver(&latest);
    let current_normalized = format_semver(&current);
    let update_available = compare_semver(&current, &latest) == Ordering::Less;
    let asset = select_asset_for_platform(&release.assets, platform);
    let release_name = if release.name.trim().is_empty() {
        format!("v{latest_version}")
    } else {
        release.name.trim().to_string()
    };
    let release_url = if release.html_url.trim().is_empty() {
        GITHUB_RELEASES_PAGE_URL.to_string()
    } else {
        release.html_url.trim().to_string()
    };
    let policy = release_update_policy(&release.body);
    let release_notes = clip_release_notes(&strip_policy_markers(&release.body));
    Ok(AppUpdateInfo {
        current_version: current_normalized,
        latest_version,
        update_available,
        release_name,
        release_notes,
        release_url,
        asset_name: asset.map(|a| a.name.clone()),
        asset_url: asset.map(|a| a.browser_download_url.clone()),
        asset_size: asset.and_then(|a| a.size),
        published_at: release.published_at.clone(),
        platform: platform.to_string(),
        policy: policy.as_str().to_string(),
    })
}

// ---------------------------------------------------------------------------
// Network fetch (blocking; called from a Tauri blocking task from the startup
// background check or the manual 「检查更新」 button)
// ---------------------------------------------------------------------------

fn humanize_transport_error(err: &attohttpc::Error) -> String {
    let text = err.to_string().to_lowercase();
    if text.contains("timed out") || text.contains("timeout") {
        "检查更新超时：网络较慢或暂时无法访问 GitHub，请稍后重试".to_string()
    } else if text.contains("dns") || text.contains("resolve") || text.contains("lookup") {
        "检查更新失败：无法解析 GitHub 域名，请检查网络连接".to_string()
    } else if text.contains("certificate") || text.contains("tls") || text.contains("ssl") {
        "检查更新失败：TLS 证书校验失败，请检查系统时间或网络代理".to_string()
    } else {
        "检查更新失败：无法连接 GitHub，请检查网络后重试".to_string()
    }
}

pub fn github_status_message(status: u16) -> String {
    match status {
        403 | 429 => {
            "GitHub 接口访问受限或触发限流，请稍后再试（也可直接打开 GitHub Releases 页面查看）"
                .to_string()
        }
        404 => "GitHub 仓库还没有发布正式版本".to_string(),
        500..=599 => format!("GitHub 服务暂时不可用（HTTP {status}），请稍后重试"),
        _ => format!("检查更新失败：GitHub 返回异常状态（HTTP {status}）"),
    }
}

pub fn fetch_latest_release_json() -> AppResult<String> {
    let mut req = attohttpc::RequestBuilder::try_new(
        attohttpc::Method::GET,
        GITHUB_RELEASES_LIST_URL,
    )
    .map_err(|err| AppError::Validation(humanize_transport_error(&err)))?;
    let ua = user_agent();
    req = req
        .try_header("User-Agent", ua.as_str())
        .and_then(|r| r.try_header("Accept", "application/vnd.github+json"))
        .and_then(|r| r.try_header("X-GitHub-Api-Version", "2022-11-28"))
        .map_err(|_| AppError::Validation("检查更新失败：无法构造请求头".to_string()))?;
    let response = req
        .connect_timeout(CONNECT_TIMEOUT)
        .read_timeout(REQUEST_TIMEOUT)
        .timeout(REQUEST_TIMEOUT)
        .send()
        .map_err(|err| AppError::Validation(humanize_transport_error(&err)))?;
    let status = response.status().as_u16();
    let bytes = response
        .bytes()
        .map_err(|err| AppError::Validation(humanize_transport_error(&err)))?;
    if !(200..300).contains(&status) {
        return Err(AppError::Validation(github_status_message(status)));
    }
    String::from_utf8(bytes)
        .map_err(|_| AppError::Validation("检查更新失败：GitHub 返回内容不是有效文本".to_string()))
}

/// Testable orchestration: `fetch` supplies raw GitHub JSON (either a
/// `/releases` array or a single `/releases/latest` object).
pub fn check_for_update_with_fetcher<F>(
    current_version: &str,
    platform: &str,
    fetch: F,
) -> AppResult<AppUpdateInfo>
where
    F: FnOnce() -> AppResult<String>,
{
    let json = fetch()?;
    let releases = parse_github_releases(&json)
        .map_err(|err| AppError::Validation(format!("检查更新失败：{err}")))?;
    let release = select_latest_release_for_platform(&releases, platform).ok_or_else(|| {
        AppError::Validation("GitHub 仓库还没有发布当前平台的正式版本".to_string())
    })?;
    build_update_info(release, current_version, platform).map_err(AppError::Validation)
}

pub fn check_for_update_blocking(current_version: &str, platform: &str) -> AppResult<AppUpdateInfo> {
    check_for_update_with_fetcher(current_version, platform, fetch_latest_release_json)
}

pub fn current_platform() -> &'static str {
    if cfg!(target_os = "android") {
        "android"
    } else if cfg!(target_os = "ios") {
        "ios"
    } else if cfg!(target_os = "windows") {
        "windows"
    } else if cfg!(target_os = "macos") {
        "macos"
    } else if cfg!(target_os = "linux") {
        "linux"
    } else {
        std::env::consts::OS
    }
}

// ---------------------------------------------------------------------------
// Open download / release page in the system default browser
// ---------------------------------------------------------------------------

pub fn validate_external_url(url: &str) -> AppResult<String> {
    let trimmed = url.trim();
    let lower = trimmed.to_ascii_lowercase();
    if !(lower.starts_with("https://") || lower.starts_with("http://")) {
        return Err(AppError::Validation(
            "仅支持打开 http / https 链接".to_string(),
        ));
    }
    if trimmed.len() > 2048
        || trimmed.chars().any(|c| {
            c.is_control()
                || c.is_whitespace()
                || matches!(c, '"' | '\'' | '`' | '\\' | '<' | '>')
        })
    {
        return Err(AppError::Validation("链接包含不支持的字符".to_string()));
    }
    Ok(trimmed.to_string())
}

#[cfg(not(target_os = "android"))]
pub fn open_external_url(url: &str) -> AppResult<()> {
    use std::process::{Command, Stdio};
    let safe = validate_external_url(url)?;
    #[cfg(target_os = "windows")]
    let mut command = {
        let mut cmd = Command::new("rundll32");
        cmd.args(["url.dll,FileProtocolHandler", &safe]);
        cmd
    };
    #[cfg(target_os = "macos")]
    let mut command = {
        let mut cmd = Command::new("open");
        cmd.arg(&safe);
        cmd
    };
    #[cfg(all(unix, not(target_os = "macos"), not(target_os = "android")))]
    let mut command = {
        let mut cmd = Command::new("xdg-open");
        cmd.arg(&safe);
        cmd
    };
    command
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map(|_| ())
        .map_err(|err| AppError::Validation(format!("无法调用系统浏览器：{err}")))
}

#[cfg(target_os = "android")]
pub fn open_external_url(url: &str) -> AppResult<()> {
    let _ = validate_external_url(url)?;
    // Android goes through the WebView bridge (NoteForgeNative.openExternalUrl);
    // this fallback only fires when the bridge is missing.
    Err(AppError::Validation(
        "当前设备请通过系统浏览器打开该链接".to_string(),
    ))
}

// ---------------------------------------------------------------------------
// Unit tests (offline, pure)
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;

    fn assets() -> Vec<ReleaseAsset> {
        vec![
            ReleaseAsset {
                name: "NoteForge_1.1.5_arm64.apk".into(),
                browser_download_url: "https://github.com/whitegivecraig/NoteForge/releases/download/v1.1.5/NoteForge_1.1.5_arm64.apk".into(),
                size: Some(48_000_000),
            },
            ReleaseAsset {
                name: "NoteForge_1.1.5_x64-setup.exe".into(),
                browser_download_url: "https://github.com/whitegivecraig/NoteForge/releases/download/v1.1.5/NoteForge_1.1.5_x64-setup.exe".into(),
                size: Some(12_000_000),
            },
            ReleaseAsset {
                name: "NoteForge_1.1.5_x64_en-US.msi".into(),
                browser_download_url: "https://github.com/whitegivecraig/NoteForge/releases/download/v1.1.5/NoteForge_1.1.5_x64_en-US.msi".into(),
                size: Some(11_000_000),
            },
            ReleaseAsset {
                name: "NoteForge_1.1.5_x64_en-US.msi.sig".into(),
                browser_download_url: "https://github.com/whitegivecraig/NoteForge/releases/download/v1.1.5/NoteForge_1.1.5_x64_en-US.msi.sig".into(),
                size: Some(512),
            },
            ReleaseAsset {
                name: "source.zip".into(),
                browser_download_url: "https://github.com/whitegivecraig/NoteForge/archive/v1.1.5.zip".into(),
                size: None,
            },
        ]
    }

    #[test]
    fn version_compare_handles_v_prefix_and_ordering() {
        assert_eq!(parse_version("v1.1.5"), parse_version("1.1.5"));
        assert_eq!(parse_version("V2.0.0"), parse_version("2.0.0"));
        assert_eq!(is_newer_version("1.1.4", "v1.1.5"), Some(true));
        assert_eq!(is_newer_version("v1.1.5", "1.1.4"), Some(false));
        assert_eq!(is_newer_version("v1.1.5", "1.1.5"), Some(false));
        assert_eq!(is_newer_version("1.1.5", "v1.1.5"), Some(false));
        assert_eq!(is_newer_version("1.1.5", "1.1.5+build.7"), Some(false));
        assert_eq!(is_newer_version("1.2.0", "1.10.0"), Some(true));
        assert_eq!(is_newer_version("1.10.0", "1.9.9"), Some(false));
        assert_eq!(is_newer_version("2.0.0", "10.0.0"), Some(true));
    }

    #[test]
    fn version_compare_follows_semver_prerelease_precedence() {
        // From semver.org §11 example chain.
        let chain = [
            "1.0.0-alpha",
            "1.0.0-alpha.1",
            "1.0.0-alpha.beta",
            "1.0.0-beta",
            "1.0.0-beta.2",
            "1.0.0-beta.11",
            "1.0.0-rc.1",
            "1.0.0",
        ];
        for pair in chain.windows(2) {
            assert_eq!(
                compare_versions(pair[0], pair[1]),
                Some(Ordering::Less),
                "{} < {}",
                pair[0],
                pair[1]
            );
            assert_eq!(compare_versions(pair[1], pair[0]), Some(Ordering::Greater));
            assert_eq!(is_newer_version(pair[0], pair[1]), Some(true));
        }
        // Pre-release of a newer core is still newer than an older release.
        assert_eq!(is_newer_version("v1.1.5", "1.2.0-rc.1"), Some(true));
        // A release beats its own pre-release.
        assert_eq!(is_newer_version("1.2.0-rc.1", "1.2.0"), Some(true));
        assert_eq!(is_newer_version("1.2.0", "1.2.0-rc.1"), Some(false));
        // Build metadata does not affect precedence.
        assert_eq!(compare_versions("1.2.0+abc", "1.2.0+xyz"), Some(Ordering::Equal));
        assert_eq!(normalize_version("v1.2.0-rc.2+meta"), Some("1.2.0-rc.2".to_string()));
    }

    #[test]
    fn version_parse_rejects_malformed_strings() {
        for bad in [
            "",
            "   ",
            "v",
            "latest",
            "1",
            "1.2",
            "1.2.3.4",
            "v1.2",
            "1.2.x",
            "01.2.3",
            "1.02.3",
            "1.2.3-",
            "1.2.3+",
            "1.2.3-01",
            "1.2.3-+build",
            "1.2.3+a..b",
            "1.2.3+a+b",
            "1.2.3 rc1",
            "-1.2.3",
            "vv1.2.3",
        ] {
            assert_eq!(parse_version(bad), None, "should reject {bad:?}");
            assert_eq!(compare_versions(bad, "1.1.5"), None, "should reject {bad:?}");
            assert_eq!(is_newer_version(bad, "1.1.5"), None, "should reject {bad:?}");
        }
        assert_eq!(normalize_version("not-a-version"), None);
    }

    #[test]
    fn asset_selection_matches_platform_installers() {
        let list = assets();
        // Windows: prefers .msi, ignores .sig and archives.
        let win = select_asset_for_platform(&list, "windows").expect("windows asset");
        assert_eq!(win.name, "NoteForge_1.1.5_x64_en-US.msi");
        // Android: .apk only.
        let android = select_asset_for_platform(&list, "android").expect("android asset");
        assert_eq!(android.name, "NoteForge_1.1.5_arm64.apk");
        assert_eq!(android.size, Some(48_000_000));
        // No .msi available → falls back to .exe.
        let exe_only: Vec<ReleaseAsset> = list
            .iter()
            .filter(|a| !a.name.ends_with(".msi"))
            .cloned()
            .collect();
        let win_exe = select_asset_for_platform(&exe_only, "windows").expect("exe fallback");
        assert_eq!(win_exe.name, "NoteForge_1.1.5_x64-setup.exe");
        // Case-insensitive extension matching.
        let upper = vec![ReleaseAsset {
            name: "NoteForge_1.1.5_ARM64.APK".into(),
            browser_download_url: "https://example.com/a.apk".into(),
            size: None,
        }];
        assert_eq!(
            select_asset_for_platform(&upper, "android").map(|a| a.name.as_str()),
            Some("NoteForge_1.1.5_ARM64.APK")
        );
        // Unknown platform / no matching asset → None.
        assert!(select_asset_for_platform(&list, "android").is_some());
        let no_apk: Vec<ReleaseAsset> =
            list.iter().filter(|a| !a.name.ends_with(".apk")).cloned().collect();
        assert!(select_asset_for_platform(&no_apk, "android").is_none());
        assert!(select_asset_for_platform(&list, "plan9").is_none());
        // Asset with an empty download URL is skipped.
        let broken = vec![
            ReleaseAsset {
                name: "bad.apk".into(),
                browser_download_url: "  ".into(),
                size: None,
            },
            ReleaseAsset {
                name: "good.apk".into(),
                browser_download_url: "https://example.com/good.apk".into(),
                size: Some(1),
            },
        ];
        assert_eq!(
            select_asset_for_platform(&broken, "android").map(|a| a.name.as_str()),
            Some("good.apk")
        );
    }

    #[test]
    fn parse_release_and_build_update_info() {
        let json = r###"{
            "tag_name": "v1.1.5",
            "name": "v1.1.5 — 应用内更新",
            "body": "## 新增\r\n- 检查更新\r\n- 修复若干问题",
            "html_url": "https://github.com/whitegivecraig/NoteForge/releases/tag/v1.1.5",
            "published_at": "2026-12-28T08:00:00Z",
            "draft": false,
            "prerelease": false,
            "assets": [
                {"name": "NoteForge_1.1.5_x64-setup.exe", "browser_download_url": "https://example.com/NoteForge_1.1.5_x64-setup.exe", "size": 12000000},
                {"name": "NoteForge_1.1.5_arm64.apk", "browser_download_url": "https://example.com/NoteForge_1.1.5_arm64.apk", "size": 48000000}
            ]
        }"###;
        let release = parse_github_release(json).expect("parse release");
        assert_eq!(release.tag_name, "v1.1.5");
        assert_eq!(release.name, "v1.1.5 — 应用内更新");
        assert!(release.body.contains("检查更新"));
        assert_eq!(release.assets.len(), 2);

        let win = build_update_info(&release, "1.1.4", "windows").expect("windows info");
        assert!(win.update_available);
        assert_eq!(win.current_version, "1.1.4");
        assert_eq!(win.latest_version, "1.1.5");
        assert_eq!(win.asset_name.as_deref(), Some("NoteForge_1.1.5_x64-setup.exe"));
        assert_eq!(
            win.asset_url.as_deref(),
            Some("https://example.com/NoteForge_1.1.5_x64-setup.exe")
        );
        assert_eq!(win.asset_size, Some(12_000_000));
        assert!(win.release_notes.contains("\n"), "CRLF normalised to LF");
        assert!(!win.release_notes.contains('\r'));
        assert_eq!(win.release_url, release.html_url);
        assert_eq!(win.platform, "windows");

        let android = build_update_info(&release, "1.1.5", "android").expect("android info");
        assert!(!android.update_available, "same version is not an update");
        assert_eq!(android.asset_name.as_deref(), Some("NoteForge_1.1.5_arm64.apk"));
        assert_eq!(android.latest_version, "1.1.5");

        // Installed version newer than latest release (local dev build) → no update.
        let newer_current = build_update_info(&release, "1.2.0", "windows").expect("newer info");
        assert!(!newer_current.update_available);

        // Missing platform asset still returns release page link.
        let linux = build_update_info(&release, "1.1.3", "linux").expect("linux info");
        assert!(linux.update_available);
        assert_eq!(linux.asset_name, None);
        assert_eq!(linux.asset_url, None);
        assert!(linux.release_url.ends_with("/v1.1.5"));

        // Malformed inputs are errors, never panics.
        assert!(parse_github_release("not json").is_err());
        assert!(parse_github_release("{}").is_err());
        assert!(build_update_info(&release, "bogus", "windows").is_err());
        let bad_tag = GithubRelease {
            tag_name: "nightly".into(),
            ..release.clone()
        };
        assert!(build_update_info(&bad_tag, "1.1.4", "windows").is_err());
    }

    #[test]
    fn release_name_and_notes_have_fallbacks_and_caps() {
        let mut release = GithubRelease {
            tag_name: "v2.0.0".into(),
            name: "".into(),
            body: "x".repeat(MAX_RELEASE_NOTES_CHARS + 50),
            html_url: "".into(),
            published_at: None,
            assets: vec![],
            draft: false,
            prerelease: false,
        };
        let info = build_update_info(&release, "1.1.5", "windows").unwrap();
        assert_eq!(info.release_name, "v2.0.0");
        assert_eq!(info.release_url, GITHUB_RELEASES_PAGE_URL);
        assert_eq!(info.release_notes.chars().count(), MAX_RELEASE_NOTES_CHARS + 1);
        assert!(info.release_notes.ends_with('…'));
        release.body = "  ".into();
        let info = build_update_info(&release, "1.1.5", "windows").unwrap();
        assert_eq!(info.release_notes, "");
    }

    #[test]
    fn policy_marker_parsing_defaults_and_precedence() {
        assert_eq!(
            parse_policy_marker("<!-- noteforge:policy=silent -->"),
            Some(UpdatePolicy::Silent)
        );
        assert_eq!(
            parse_policy_marker("说明\n<!--noteforge:policy=notice-->"),
            Some(UpdatePolicy::Notice)
        );
        assert_eq!(
            parse_policy_marker("<!--  NOTEFORGE:POLICY=Silent  -->"),
            Some(UpdatePolicy::Silent)
        );
        assert_eq!(
            parse_policy_marker("<!--\n  noteforge:policy=notice\n-->"),
            Some(UpdatePolicy::Notice)
        );
        // 重复标记时第一处有效标记生效。
        assert_eq!(
            parse_policy_marker(
                "<!-- noteforge:policy=silent -->\n正文\n<!-- noteforge:policy=notice -->"
            ),
            Some(UpdatePolicy::Silent)
        );
        assert_eq!(
            parse_policy_marker(
                "<!-- noteforge:policy=notice -->\n正文\n<!-- noteforge:policy=silent -->"
            ),
            Some(UpdatePolicy::Notice)
        );
        // 无法识别 / 格式不合法 / 没有标记 → None，最终按 notice 兜底。
        for none in [
            "",
            "## 更新说明\n- 普通正文",
            "<!-- noteforge:policy=urgent -->",
            "<!-- noteforge:policy= -->",
            "<!-- noteforge:policy = force -->",
            "<!-- noteforge:policy=force", // 注释未闭合
            "noteforge:policy=force",
            "<!-- other:policy=silent -->",
        ] {
            assert_eq!(parse_policy_marker(none), None, "should ignore {none:?}");
            assert_eq!(release_update_policy(none), UpdatePolicy::Notice);
        }
        assert_eq!(release_update_policy("<!-- noteforge:policy=silent -->"), UpdatePolicy::Silent);
    }

    #[test]
    fn strip_policy_markers_keeps_notes_and_other_comments() {
        assert_eq!(
            strip_policy_markers("<!-- noteforge:policy=notice -->\n## 新增\n- 提醒"),
            "## 新增\n- 提醒"
        );
        assert_eq!(
            strip_policy_markers("## 说明\r\n<!--noteforge:policy=silent-->\r\n- 第一条"),
            "## 说明\n- 第一条"
        );
        assert_eq!(
            strip_policy_markers("<!-- 其他注释 -->\n正文\n<!-- noteforge:policy=ghost -->"),
            "<!-- 其他注释 -->\n正文"
        );
        assert_eq!(strip_policy_markers("纯正文"), "纯正文");
        assert_eq!(
            strip_policy_markers("末尾没有闭合 <!-- noteforge:policy=notice"),
            "末尾没有闭合 <!-- noteforge:policy=notice"
        );
    }

    #[test]
    fn build_update_info_applies_policy_and_hides_marker_in_notes() {
        let release = GithubRelease {
            tag_name: "v2.4.0".into(),
            name: "v2.4.0".into(),
            body: "<!-- noteforge:policy=silent -->\n## 新增\n- 启动静默检查".into(),
            html_url: "https://github.com/whitegivecraig/NoteForge/releases/tag/v2.4.0".into(),
            published_at: None,
            assets: vec![],
            draft: false,
            prerelease: false,
        };
        let silent = build_update_info(&release, "2.3.5", "windows").unwrap();
        assert_eq!(silent.policy, "silent");
        assert_eq!(silent.release_notes, "## 新增\n- 启动静默检查");
        assert!(!silent.release_notes.contains("noteforge:policy"));
        assert!(silent.update_available);

        let mut notice_release = release.clone();
        notice_release.body = "<!-- noteforge:policy=notice -->\n## 修复\n- 修复问题".into();
        let notice = build_update_info(&notice_release, "2.3.5", "windows").unwrap();
        assert_eq!(notice.policy, "notice");
        assert_eq!(notice.release_notes, "## 修复\n- 修复问题");

        // 没有标记的旧发布页按 notice 处理，正文保持原样。
        let mut legacy = release.clone();
        legacy.body = "## 旧版说明".into();
        let fallback = build_update_info(&legacy, "2.3.5", "windows").unwrap();
        assert_eq!(fallback.policy, "notice");
        assert_eq!(fallback.release_notes, "## 旧版说明");
    }

    #[test]
    fn check_with_fetcher_propagates_errors_and_parses_ok() {
        let ok_json = r#"{"tag_name":"v1.1.5","name":"","body":"notes","html_url":"https://github.com/whitegivecraig/NoteForge/releases/tag/v1.1.5","assets":[]}"#;
        let info = check_for_update_with_fetcher("1.1.4", "windows", || Ok(ok_json.to_string()))
            .expect("check ok");
        assert!(info.update_available);
        assert_eq!(info.latest_version, "1.1.5");

        let fetch_err =
            check_for_update_with_fetcher("1.1.4", "windows", || {
                Err(AppError::Validation("检查更新超时：网络较慢".into()))
            })
            .unwrap_err();
        assert!(fetch_err.to_string().contains("超时"));

        let parse_err = check_for_update_with_fetcher("1.1.4", "windows", || Ok("oops".into()))
            .unwrap_err();
        assert!(parse_err.to_string().contains("检查更新失败"));
    }

    #[test]
    fn platform_tag_parsing_and_split_release_selection() {
        assert_eq!(
            parse_platform_tag("android-v1.3.0"),
            Some((Some("android"), parse_version("1.3.0").unwrap()))
        );
        assert_eq!(
            parse_platform_tag("win-v1.2.5"),
            Some((Some("windows"), parse_version("1.2.5").unwrap()))
        );
        assert_eq!(
            parse_platform_tag("windows-v1.2.6"),
            Some((Some("windows"), parse_version("1.2.6").unwrap()))
        );
        assert_eq!(
            parse_platform_tag("v1.2.0"),
            Some((None, parse_version("1.2.0").unwrap()))
        );
        assert_eq!(parse_platform_tag("android-nightly"), None);

        let mixed_json = r#"[
            {
                "tag_name": "android-v1.3.0",
                "name": "NoteForge Android v1.3.0",
                "body": "平板手写升级",
                "html_url": "https://github.com/whitegivecraig/NoteForge/releases/tag/android-v1.3.0",
                "draft": false,
                "prerelease": false,
                "assets": [
                    {"name": "NoteForge_1.3.0_android_arm64-release.apk", "browser_download_url": "https://example.com/1.3.0.apk", "size": 50000000}
                ]
            },
            {
                "tag_name": "v1.4.0",
                "name": "Draft Windows",
                "body": "草稿",
                "html_url": "https://github.com/whitegivecraig/NoteForge/releases/tag/v1.4.0",
                "draft": true,
                "prerelease": false,
                "assets": [
                    {"name": "NoteForge_1.4.0_x64.msi", "browser_download_url": "https://example.com/1.4.0.msi", "size": 12000000}
                ]
            },
            {
                "tag_name": "win-v1.2.5",
                "name": "NoteForge Windows v1.2.5",
                "body": "桌面端 MCP 升级",
                "html_url": "https://github.com/whitegivecraig/NoteForge/releases/tag/win-v1.2.5",
                "draft": false,
                "prerelease": false,
                "assets": [
                    {"name": "NoteForge_1.2.5_x64_en-US.msi", "browser_download_url": "https://example.com/1.2.5.msi", "size": 11000000}
                ]
            },
            {
                "tag_name": "v1.2.1",
                "name": "Legacy Windows-only v1.2.1",
                "body": "仅含 Windows 安装包",
                "html_url": "https://github.com/whitegivecraig/NoteForge/releases/tag/v1.2.1",
                "draft": false,
                "prerelease": false,
                "assets": [
                    {"name": "NoteForge_1.2.1_x64-setup.exe", "browser_download_url": "https://example.com/1.2.1.exe", "size": 11000000}
                ]
            },
            {
                "tag_name": "v1.1.5",
                "name": "Legacy unified v1.1.5",
                "body": "双端包",
                "html_url": "https://github.com/whitegivecraig/NoteForge/releases/tag/v1.1.5",
                "draft": false,
                "prerelease": false,
                "assets": [
                    {"name": "NoteForge_1.1.5_x64.msi", "browser_download_url": "https://example.com/1.1.5.msi", "size": 11000000},
                    {"name": "NoteForge_1.1.5_arm64.apk", "browser_download_url": "https://example.com/1.1.5.apk", "size": 48000000}
                ]
            }
        ]"#;

        // Windows ignores android-v1.3.0 and draft v1.4.0, picks win-v1.2.5.
        let win = check_for_update_with_fetcher("1.2.0", "windows", || Ok(mixed_json.into()))
            .expect("windows update");
        assert!(win.update_available);
        assert_eq!(win.latest_version, "1.2.5");
        assert_eq!(win.asset_name.as_deref(), Some("NoteForge_1.2.5_x64_en-US.msi"));

        // Android picks android-v1.3.0 and ignores win-v1.2.5.
        let android = check_for_update_with_fetcher("1.2.0", "android", || Ok(mixed_json.into()))
            .expect("android update");
        assert!(android.update_available);
        assert_eq!(android.latest_version, "1.3.0");
        assert_eq!(
            android.asset_name.as_deref(),
            Some("NoteForge_1.3.0_android_arm64-release.apk")
        );

        // When no android-v* exists, Android skips Windows-only v1.2.1 and falls back to v1.1.5 (has .apk).
        let legacy_only = r#"[
            {
                "tag_name": "v1.2.1",
                "name": "Windows only",
                "body": "",
                "html_url": "https://example.com/v1.2.1",
                "draft": false,
                "prerelease": false,
                "assets": [
                    {"name": "NoteForge_1.2.1_x64.msi", "browser_download_url": "https://example.com/1.2.1.msi", "size": 11000000}
                ]
            },
            {
                "tag_name": "v1.1.5",
                "name": "With APK",
                "body": "",
                "html_url": "https://example.com/v1.1.5",
                "draft": false,
                "prerelease": false,
                "assets": [
                    {"name": "NoteForge_1.1.5_arm64.apk", "browser_download_url": "https://example.com/1.1.5.apk", "size": 48000000}
                ]
            }
        ]"#;
        let android_legacy =
            check_for_update_with_fetcher("1.1.5", "android", || Ok(legacy_only.into()))
                .expect("android legacy");
        assert!(!android_legacy.update_available);
        assert_eq!(android_legacy.latest_version, "1.1.5");
        assert_eq!(
            android_legacy.asset_name.as_deref(),
            Some("NoteForge_1.1.5_arm64.apk")
        );
    }

    #[test]
    fn github_status_messages_are_human_readable() {
        assert!(github_status_message(403).contains("限流"));
        assert!(github_status_message(429).contains("限流"));
        assert!(github_status_message(404).contains("还没有发布"));
        assert!(github_status_message(503).contains("HTTP 503"));
        assert!(github_status_message(418).contains("HTTP 418"));
    }

    #[test]
    fn external_url_validation_blocks_unsafe_schemes() {
        assert_eq!(
            validate_external_url(" https://github.com/a/b ").unwrap(),
            "https://github.com/a/b"
        );
        assert!(validate_external_url("http://example.com/x?y=1").is_ok());
        for bad in [
            "javascript:alert(1)",
            "file:///C:/Windows/system32/cmd.exe",
            "ftp://example.com/a",
            "data:text/html,hi",
            "https://example.com/a b",
            "https://example.com/\"calc\"",
            "https://example.com/'calc'",
            "https://example.com/`calc`",
            "https://example.com/\\calc",
            "https://example.com/\ncalc",
            "",
        ] {
            assert!(validate_external_url(bad).is_err(), "should reject {bad:?}");
        }
    }
}