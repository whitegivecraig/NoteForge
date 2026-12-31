use super::*;
use std::io::{Read, Write};
use std::net::TcpListener;

#[test]
fn transfer_timeout_scales_with_file_size_and_caps() {
    assert_eq!(transfer_timeout_secs(0), 60);
    assert_eq!(transfer_timeout_secs(10 * 1024 * 1024), 140);
    assert!(transfer_timeout_secs(100 * 1024 * 1024) > transfer_timeout_secs(10 * 1024 * 1024));
    assert_eq!(transfer_timeout_secs(1024 * 1024 * 1024), 900);
}

#[test]
fn curl_errors_and_http_codes_are_humanized() {
    assert!(humanize_curl_error("curl: (6) Could not resolve host: example.com").contains("域名解析失败"));
    assert!(humanize_curl_error("curl: (7) Failed to connect: Connection refused").contains("连接被拒绝"));
    assert!(
        humanize_curl_error(
            "curl: (7) Failed to connect to 192.168.2.103:8765 after 2050 ms: Could not connect to server"
        )
        .contains("连接失败")
    );
    assert!(humanize_curl_error("curl: (28) Operation timed out after 60001 ms").contains("超时"));
    assert!(humanize_curl_error("SSL certificate problem: self signed certificate").contains("证书"));
    assert!(humanize_curl_error("curl: (18) weird custom failure").contains("weird custom failure"));
    assert!(http_status_hint(401).contains("账号或密码不正确"));
    assert!(http_status_hint(507).contains("空间不足"));
    assert!(http_status_hint(503).contains("服务器暂时异常"));
    assert_eq!(http_status_hint(418), "HTTP 418");
}

#[test]
fn stored_sync_urls_are_sanitized_before_use() {
    assert_eq!(sanitize_webdav_url(" https://dav.example.com/remote.php/dav/ "), "https://dav.example.com/remote.php/dav");
    assert_eq!(sanitize_webdav_url("http://192.168.2.105:8765"), "http://192.168.2.105:8765");
    // 非 http(s)：视为未配置，避免把主机名当 URL 用后抛出技术化 curl 报错
    assert_eq!(sanitize_webdav_url("dav.example.com/remote.php"), "");
    assert_eq!(sanitize_webdav_url("   "), "");
    assert_eq!(sanitize_webdav_url("ftp://dav.example.com"), "");
}

#[test]
fn peer_label_and_part_path_are_safe() {
    assert_eq!(
        feed_peer_label("https://dav.example.com/noteforge/sync-v2/0123456789abcdef0123456789abcdef.json"),
        "012345…cdef"
    );
    assert_eq!(feed_peer_label("https://dav.example.com/noteforge/sync-v2/short.json"), "short");
    let part = attachment_part_path(Path::new("C:/data/library/book.pdf"));
    assert_eq!(part.file_name().and_then(|n| n.to_str()), Some("book.pdf.part"));
    assert_eq!(part.parent(), Some(Path::new("C:/data/library")));
}

#[test]
fn extract_hrefs_handles_namespaced_nextcloud_propfind() {
    let xml = r#"<?xml version="1.0"?>
<d:multistatus xmlns:d="DAV:">
  <d:response><d:href>/remote.php/dav/files/alice/noteforge/sync-v2/peer.json</d:href></d:response>
  <d:response><d:href>https://cloud.example/noteforge/sync-v2/a%20b.json</d:href></d:response>
  <d:response><d:href>000001</d:href></d:response>
</d:multistatus>"#;
    let hrefs = extract_hrefs(xml);
    assert_eq!(
        hrefs,
        vec![
            "/remote.php/dav/files/alice/noteforge/sync-v2/peer.json",
            "https://cloud.example/noteforge/sync-v2/a%20b.json",
            "000001",
        ]
    );
    let indices = parse_chunk_indices(xml);
    assert!(indices.contains(&1));
    assert_eq!(origin_of("https://cloud.example/remote.php/dav/files/alice"), "https://cloud.example");
    assert_eq!(
        resolve_href(
            "https://cloud.example/remote.php/dav/files/alice/Notes",
            "/remote.php/dav/files/alice/noteforge/sync-v2/peer.json",
            "https://cloud.example/noteforge/sync-v2"
        ),
        "https://cloud.example/remote.php/dav/files/alice/noteforge/sync-v2/peer.json"
    );
}

#[test]
fn attachment_download_resumes_from_partial_file() {
    let listener = TcpListener::bind("127.0.0.1:0").expect("bind local test server");
    let addr = listener.local_addr().expect("local addr");
    let body = b"0123456789ABCDEF".to_vec();
    let expected = body.clone();
    let part = std::env::temp_dir().join(format!("nf-resume-{}.part", uuid::Uuid::new_v4()));
    std::fs::write(&part, &body[..8]).expect("seed partial file");
    let server = std::thread::spawn(move || {
        let (mut stream, _) = listener.accept().expect("accept");
        let mut buf = [0u8; 2048];
        let n = stream.read(&mut buf).unwrap_or(0);
        let req = String::from_utf8_lossy(&buf[..n]);
        let lower = req.to_lowercase();
        if lower.contains("range: bytes=8-") {
            let head = "HTTP/1.1 206 Partial Content\r\nContent-Range: bytes 8-15/16\r\nContent-Length: 8\r\nConnection: close\r\n\r\n";
            let _ = stream.write_all(head.as_bytes());
            let _ = stream.write_all(&body[8..]);
        } else {
            let head = "HTTP/1.1 200 OK\r\nContent-Length: 16\r\nConnection: close\r\n\r\n";
            let _ = stream.write_all(head.as_bytes());
            let _ = stream.write_all(&body);
        }
        let _ = stream.flush();
    });
    let url = format!("http://{addr}/blob");
    let result = fetch_attachment_to_part(&url, "", "", &part, 30);
    let _ = server.join();
    let (code, _) = result.expect("curl resume request");
    assert_eq!(code, 206, "server should see a Range request from curl -C -");
    assert_eq!(std::fs::read(&part).expect("read resumed file"), expected);
    let _ = std::fs::remove_file(&part);
}

use std::collections::HashMap;
use std::sync::{Arc, Mutex};

#[derive(Default)]
struct FakeServerState {
    files: HashMap<String, Vec<u8>>,
    dirs: HashSet<String>,
    fail_puts: HashMap<String, usize>,
    fail_all_puts: usize,
    calls: Vec<String>,
    status_php: Option<String>,
    fail_move: bool,
    fail_mkcol: bool,
}

#[derive(Clone, Default)]
struct FakeStorage {
    state: Arc<Mutex<FakeServerState>>,
}

impl FakeStorage {
    fn with_status(status_json: &str) -> Self {
        let s = Self::default();
        s.state.lock().unwrap().status_php = Some(status_json.to_string());
        s
    }

    fn file(&self, url: &str) -> Option<Vec<u8>> {
        self.state.lock().unwrap().files.get(url).cloned()
    }

    fn keys(&self) -> Vec<String> {
        self.state.lock().unwrap().files.keys().cloned().collect()
    }

    fn put_calls(&self, url: &str) -> usize {
        self.state
            .lock()
            .unwrap()
            .calls
            .iter()
            .filter(|c| c.as_str() == format!("PUT {url}"))
            .count()
    }
}

impl WebDavStorage for FakeStorage {
    fn mkcol(&self, url: &str) -> AppResult<(u16, Vec<u8>)> {
        let mut s = self.state.lock().unwrap();
        s.calls.push(format!("MKCOL {url}"));
        if s.fail_mkcol {
            return Err(AppError::Validation("模拟断网：无法连接 WebDAV 服务器".into()));
        }
        let existed = !s.dirs.insert(url.to_string());
        Ok((if existed { 405 } else { 201 }, Vec::new()))
    }

    fn propfind(&self, url: &str) -> AppResult<(u16, Vec<u8>)> {
        let s = self.state.lock().unwrap();
        let prefix = format!("{}/", url.trim_end_matches('/'));
        let mut xml = String::from("<multistatus>");
        for key in s.files.keys() {
            if let Some(rest) = key.strip_prefix(&prefix) {
                if !rest.is_empty() && !rest.contains('/') {
                    // Real WebDAV servers return the absolute path in <href>;
                    // strip scheme+host so resolve_href() can join it back.
                    let href = key
                        .strip_prefix("http://dav.test")
                        .unwrap_or(key.as_str());
                    xml.push_str(&format!(
                        "<response><href>{href}</href></response>"
                    ));
                }
            }
        }
        xml.push_str("</multistatus>");
        Ok((207, xml.into_bytes()))
    }

    fn get(&self, url: &str) -> AppResult<(u16, Vec<u8>)> {
        let s = self.state.lock().unwrap();
        if url.ends_with("/status.php") {
            if let Some(status) = &s.status_php {
                return Ok((200, status.as_bytes().to_vec()));
            }
            return Ok((404, Vec::new()));
        }
        match s.files.get(url) {
            Some(body) => Ok((200, body.clone())),
            None => Ok((404, Vec::new())),
        }
    }

    fn head(&self, url: &str) -> AppResult<(u16, Vec<u8>)> {
        let s = self.state.lock().unwrap();
        Ok((if s.files.contains_key(url) { 200 } else { 404 }, Vec::new()))
    }

    fn put_file(&self, url: &str, local: &Path, _timeout_secs: u64) -> AppResult<(u16, Vec<u8>)> {
        let bytes = std::fs::read(local)?;
        self.put_bytes(url, &bytes, _timeout_secs)
    }

    fn put_bytes(&self, url: &str, bytes: &[u8], _timeout_secs: u64) -> AppResult<(u16, Vec<u8>)> {
        let mut s = self.state.lock().unwrap();
        s.calls.push(format!("PUT {url}"));
        if s.fail_all_puts > 0 {
            s.fail_all_puts -= 1;
            return Err(AppError::Validation("WebDAV 网络错误：模拟断网".into()));
        }
        if let Some(remaining) = s.fail_puts.get_mut(url) {
            if *remaining > 0 {
                *remaining -= 1;
                return Ok((503, Vec::new()));
            }
        }
        s.files.insert(url.to_string(), bytes.to_vec());
        Ok((201, Vec::new()))
    }

    fn move_to(
        &self,
        url: &str,
        destination: &str,
        extra_headers: &[(&str, String)],
    ) -> AppResult<(u16, Vec<u8>)> {
        let mut s = self.state.lock().unwrap();
        for (name, value) in extra_headers {
            s.calls.push(format!("HEADER {name}={value}"));
        }
        if s.fail_move {
            return Ok((405, Vec::new()));
        }
        if let Some(dir) = url.strip_suffix("/.file") {
            let prefix = format!("{dir}/");
            let mut chunk_names: Vec<String> = s
                .files
                .keys()
                .filter_map(|k| k.strip_prefix(&prefix).map(|r| r.to_string()))
                .filter(|name| name.len() == 6 && name.chars().all(|c| c.is_ascii_digit()))
                .collect();
            chunk_names.sort();
            if chunk_names.is_empty() {
                return Ok((404, Vec::new()));
            }
            let mut assembled = Vec::new();
            for name in &chunk_names {
                let key = format!("{prefix}{name}");
                if let Some(part) = s.files.remove(&key) {
                    assembled.extend_from_slice(&part);
                }
            }
            s.files.insert(destination.to_string(), assembled);
            return Ok((201, Vec::new()));
        }
        match s.files.remove(url) {
            Some(body) => {
                s.files.insert(destination.to_string(), body);
                Ok((201, Vec::new()))
            }
            None => Ok((404, Vec::new())),
        }
    }

    fn delete(&self, url: &str) -> AppResult<(u16, Vec<u8>)> {
        let mut s = self.state.lock().unwrap();
        let prefix = format!("{}/", url.trim_end_matches('/'));
        s.files.retain(|k, _| k != url && !k.starts_with(&prefix));
        Ok((204, Vec::new()))
    }

    fn get_to_file(
        &self,
        url: &str,
        target: &Path,
        _resume: bool,
        _timeout_secs: u64,
    ) -> AppResult<(u16, Vec<u8>)> {
        let s = self.state.lock().unwrap();
        match s.files.get(url) {
            Some(body) => {
                std::fs::write(target, body)?;
                Ok((200, Vec::new()))
            }
            None => Ok((404, Vec::new())),
        }
    }
}

#[test]
fn chunk_upload_detects_nextcloud_and_resumes_after_failure() {
    let fake = FakeStorage::with_status(r#"{"productname":"Nextcloud","versionstring":"30.0.0"}"#);
    let base = "http://cloud.test/remote.php/dav/files/alice/Notes";
    let root = detect_chunk_upload_root(base, "alice", &fake).expect("nextcloud uploads root");
    assert_eq!(root, "http://cloud.test/remote.php/dav/uploads/alice");
    assert!(detect_chunk_upload_root("http://cloud.test/dav", "alice", &FakeStorage::default()).is_none());

    let total = ATTACHMENT_CHUNK_SIZE + 123;
    let mut data = vec![0u8; total];
    for (i, b) in data.iter_mut().enumerate() {
        *b = (i % 251) as u8;
    }
    let local = std::env::temp_dir().join(format!("nf-chunk-src-{}.bin", uuid::Uuid::new_v4()));
    std::fs::write(&local, &data).unwrap();
    let blob_url = "http://cloud.test/noteforge/blobs/abc123";
    let sha = "abc123deadbeef00112233445566778899aabbccddeeff001122334455667788";
    let device = "0123456789abcdef0123456789abcdef";
    let upload_dir = format!("{root}/nf-01234567-abc123deadbeef00");
    let chunk0 = format!("{upload_dir}/000000");
    let chunk1 = format!("{upload_dir}/000001");
    fake.state.lock().unwrap().fail_puts.insert(chunk1.clone(), 2);

    let first = upload_blob_chunked(&fake, &root, blob_url, &local, sha, device, total as u64);
    assert!(first.is_err(), "second chunk fails twice in first run");
    assert!(fake.file(&chunk0).is_some(), "first chunk stays for resume");
    assert!(fake.file(&chunk1).is_none());
    assert_eq!(fake.put_calls(&chunk0), 1);
    assert_eq!(fake.put_calls(&chunk1), 2);

    let second = upload_blob_chunked(&fake, &root, blob_url, &local, sha, device, total as u64);
    assert!(second.is_ok(), "second run should resume and commit: {second:?}");
    assert_eq!(fake.put_calls(&chunk0), 1, "already uploaded chunk must be reused");
    assert_eq!(fake.put_calls(&chunk1), 3, "only the missing chunk is uploaded again");
    assert_eq!(fake.file(blob_url).unwrap(), data, "assembled blob matches source");
    let calls = fake.state.lock().unwrap().calls.clone();
    assert!(calls.contains(&format!("HEADER OC-Total-Length={total}")));
    let _ = std::fs::remove_file(&local);
}

#[test]
fn chunk_upload_falls_back_when_move_unsupported_and_sync_uses_storage_trait() {
    let fake = FakeStorage::default();
    let root_dir = std::env::temp_dir().join(format!("nf-storage-sync-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&root_dir).unwrap();
    let db = Database::open(&root_dir.join("noteforge.db")).unwrap();
    let base = "http://dav.test/noteforge-root";
    let report = webdav_sync_with_storage(&db, base, "", &fake).expect("fake webdav sync");
    assert!(report.warnings.is_empty(), "warnings: {:?}", report.warnings);
    let device = db.with_conn(|conn| sync_v2::device_id(conn)).unwrap();
    let expected_feed = format!("{base}/noteforge/sync-v2/{device}.json");
    assert!(fake.file(&expected_feed).is_some(), "feed uploaded through storage trait");
    assert!(fake.keys().iter().all(|k| !k.contains(".tmp.json")), "temp feed moved away");

    // MOVE unsupported -> feed falls back to direct PUT without error.
    let fake2 = FakeStorage::default();
    fake2.state.lock().unwrap().fail_move = true;
    let root_dir2 = std::env::temp_dir().join(format!("nf-storage-sync-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&root_dir2).unwrap();
    let db2 = Database::open(&root_dir2.join("noteforge.db")).unwrap();
    let report2 = webdav_sync_with_storage(&db2, base, "", &fake2).expect("fallback PUT sync");
    assert!(report2.warnings.is_empty(), "warnings: {:?}", report2.warnings);
    let device2 = db2.with_conn(|conn| sync_v2::device_id(conn)).unwrap();
    assert!(fake2.file(&format!("{base}/noteforge/sync-v2/{device2}.json")).is_some());
    drop(db);
    drop(db2);
    let _ = std::fs::remove_dir_all(&root_dir);
    let _ = std::fs::remove_dir_all(&root_dir2);
}

#[test]
fn sync_surfaces_transport_outage_then_recovers_on_retry() {
    let fake = FakeStorage::default();
    fake.state.lock().unwrap().fail_all_puts = 2;
    let root_dir = std::env::temp_dir().join(format!("nf-outage-sync-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&root_dir).unwrap();
    let db = Database::open(&root_dir.join("noteforge.db")).unwrap();
    let base = "http://dav.test/outage";
    let first = webdav_sync_with_storage(&db, base, "", &fake);
    assert!(first.is_err(), "outage during feed upload must be reported");
    assert!(first.unwrap_err().to_string().contains("模拟断网"));

    let second = webdav_sync_with_storage(&db, base, "", &fake).expect("retry after reconnect");
    assert!(second.warnings.is_empty(), "warnings: {:?}", second.warnings);
    let device = db.with_conn(|conn| sync_v2::device_id(conn)).unwrap();
    assert!(fake.file(&format!("{base}/noteforge/sync-v2/{device}.json")).is_some());
    drop(db);
    let _ = std::fs::remove_dir_all(&root_dir);
}

#[test]
fn sync_fails_fast_when_server_unreachable() {
    // NF-043: an unreachable server must abort on the very first request instead of
    // burning a connect timeout on every directory / legacy / feed request.
    let fake = FakeStorage::default();
    fake.state.lock().unwrap().fail_mkcol = true;
    let root_dir = std::env::temp_dir().join(format!("nf-unreachable-sync-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&root_dir).unwrap();
    let db = Database::open(&root_dir.join("noteforge.db")).unwrap();
    let base = "http://dav.test/unreachable";
    let err = webdav_sync_with_storage(&db, base, "", &fake)
        .expect_err("unreachable server must surface an error")
        .to_string();
    assert!(err.contains("模拟断网"), "unexpected error: {err}");
    assert!(err.contains(base), "error should name the server address: {err}");
    let calls = fake.state.lock().unwrap().calls.clone();
    assert_eq!(calls.len(), 1, "must stop after the first failed request: {calls:?}");
    assert!(fake.keys().is_empty(), "no feed may be uploaded to an unreachable server");
    drop(db);
    let _ = std::fs::remove_dir_all(&root_dir);
}

#[derive(Default)]
struct HttpDavState {
    files: HashMap<String, Vec<u8>>,
    dirs: HashSet<String>,
    status_php: Option<String>,
    fail_put_suffixes: HashMap<String, usize>,
    put_log: Vec<String>,
    move_log: Vec<(String, String)>,
}

fn http_reason(code: u16) -> &'static str {
    match code {
        200 => "OK",
        201 => "Created",
        204 => "No Content",
        206 => "Partial Content",
        207 => "Multi-Status",
        400 => "Bad Request",
        404 => "Not Found",
        405 => "Method Not Allowed",
        503 => "Service Unavailable",
        _ => "Status",
    }
}

fn normalize_request_path(raw: &str) -> String {
    let no_query = raw.split('?').next().unwrap_or(raw);
    if let Some(pos) = no_query.find("://") {
        let rest = &no_query[pos + 3..];
        if let Some(slash) = rest.find('/') {
            return rest[slash..].to_string();
        }
        return "/".into();
    }
    no_query.to_string()
}

fn handle_http_connection(mut stream: std::net::TcpStream, state: Arc<Mutex<HttpDavState>>) {
    use std::io::Read;
    let mut buf: Vec<u8> = Vec::new();
    let mut tmp = [0u8; 8192];
    let header_end;
    loop {
        match stream.read(&mut tmp) {
            Ok(0) | Err(_) => return,
            Ok(n) => {
                buf.extend_from_slice(&tmp[..n]);
                if let Some(pos) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
                    header_end = pos;
                    break;
                }
            }
        }
    }
    let head = String::from_utf8_lossy(&buf[..header_end]).to_string();
    let mut lines = head.split("\r\n");
    let request_line = lines.next().unwrap_or("");
    let mut parts = request_line.split_whitespace();
    let method = parts.next().unwrap_or("").to_uppercase();
    let target = parts.next().unwrap_or("/");
    let path = normalize_request_path(target);
    let mut headers: HashMap<String, String> = HashMap::new();
    for line in lines {
        if let Some((k, v)) = line.split_once(':') {
            headers.insert(k.trim().to_lowercase(), v.trim().to_string());
        }
    }
    if headers
        .get("expect")
        .map(|v| v.to_lowercase().contains("100-continue"))
        .unwrap_or(false)
    {
        let _ = stream.write_all(b"HTTP/1.1 100 Continue\r\n\r\n");
        let _ = stream.flush();
    }
    let content_len = headers
        .get("content-length")
        .and_then(|v| v.parse::<usize>().ok())
        .unwrap_or(0);
    let mut body = buf[header_end + 4..].to_vec();
    while body.len() < content_len {
        match stream.read(&mut tmp) {
            Ok(0) | Err(_) => break,
            Ok(n) => body.extend_from_slice(&tmp[..n]),
        }
    }
    body.truncate(content_len);

    let (status, extra_headers, resp_body) = {
        let mut s = state.lock().unwrap();
        match method.as_str() {
            "MKCOL" => {
                s.dirs.insert(path.clone());
                (201, Vec::new(), Vec::new())
            }
            "PROPFIND" => {
                let prefix = format!("{}/", path.trim_end_matches('/'));
                let mut xml = String::from("<multistatus>");
                for key in s.files.keys() {
                    if let Some(rest) = key.strip_prefix(&prefix) {
                        if !rest.is_empty() && !rest.contains('/') {
                            xml.push_str(&format!("<response><href>{key}</href></response>"));
                        }
                    }
                }
                let mut children: Vec<String> = s
                    .dirs
                    .iter()
                    .filter_map(|d| d.strip_prefix(&prefix).map(|r| r.to_string()))
                    .filter(|r| !r.is_empty() && !r.contains('/'))
                    .collect();
                children.sort();
                for child in children {
                    xml.push_str(&format!(
                        "<response><href>{prefix}{child}/</href></response>"
                    ));
                }
                xml.push_str("</multistatus>");
                (207, Vec::new(), xml.into_bytes())
            }
            "GET" => {
                if path.ends_with("/status.php") {
                    if let Some(status) = &s.status_php {
                        (200, Vec::new(), status.as_bytes().to_vec())
                    } else {
                        (404, Vec::new(), Vec::new())
                    }
                } else if let Some(bytes) = s.files.get(&path).cloned() {
                    if let Some(range) = headers.get("range") {
                        if let Some(rest) = range.strip_prefix("bytes=") {
                            if let Some(start_str) = rest.strip_suffix('-') {
                                if let Ok(start) = start_str.parse::<usize>() {
                                    if start < bytes.len() {
                                        let total = bytes.len();
                                        let part = bytes[start..].to_vec();
                                        return_http(
                                            &mut stream,
                                            206,
                                            vec![(
                                                "Content-Range".into(),
                                                format!(
                                                    "bytes {start}-{}/{}",
                                                    total - 1,
                                                    total
                                                ),
                                            )],
                                            part,
                                            false,
                                        );
                                        return;
                                    }
                                    return_http(
                                        &mut stream,
                                        416,
                                        Vec::new(),
                                        Vec::new(),
                                        false,
                                    );
                                    return;
                                }
                            }
                        }
                    }
                    (200, Vec::new(), bytes)
                } else {
                    (404, Vec::new(), Vec::new())
                }
            }
            "HEAD" => {
                let code = if s.files.contains_key(&path) { 200 } else { 404 };
                (code, Vec::new(), Vec::new())
            }
            "PUT" => {
                s.put_log.push(path.clone());
                let mut failed = false;
                for (suffix, remaining) in s.fail_put_suffixes.iter_mut() {
                    if path.ends_with(suffix.as_str()) && *remaining > 0 {
                        *remaining -= 1;
                        failed = true;
                        break;
                    }
                }
                if failed {
                    (503, Vec::new(), Vec::new())
                } else {
                    s.files.insert(path.clone(), body.clone());
                    (201, Vec::new(), Vec::new())
                }
            }
            "MOVE" => {
                let dest = headers
                    .get("destination")
                    .map(|v| normalize_request_path(v))
                    .unwrap_or_default();
                s.move_log.push((path.clone(), dest.clone()));
                if let Some(dir) = path.strip_suffix("/.file") {
                    let prefix = format!("{dir}/");
                    let mut chunk_names: Vec<String> = s
                        .files
                        .keys()
                        .filter_map(|k| k.strip_prefix(&prefix).map(|r| r.to_string()))
                        .filter(|n| n.len() == 6 && n.chars().all(|c| c.is_ascii_digit()))
                        .collect();
                    chunk_names.sort();
                    if chunk_names.is_empty() {
                        (404, Vec::new(), Vec::new())
                    } else {
                        let mut assembled = Vec::new();
                        for name in &chunk_names {
                            let key = format!("{prefix}{name}");
                            if let Some(part) = s.files.remove(&key) {
                                assembled.extend_from_slice(&part);
                            }
                        }
                        s.files.insert(dest, assembled);
                        (201, Vec::new(), Vec::new())
                    }
                } else if let Some(bytes) = s.files.remove(&path) {
                    s.files.insert(dest, bytes);
                    (201, Vec::new(), Vec::new())
                } else {
                    (404, Vec::new(), Vec::new())
                }
            }
            "DELETE" => {
                let prefix = format!("{}/", path.trim_end_matches('/'));
                s.files.retain(|k, _| k != &path && !k.starts_with(&prefix));
                (204, Vec::new(), Vec::new())
            }
            _ => (405, Vec::new(), Vec::new()),
        }
    };
    return_http(&mut stream, status, extra_headers, resp_body, method == "HEAD");
}

fn return_http(
    stream: &mut std::net::TcpStream,
    status: u16,
    extra_headers: Vec<(String, String)>,
    body: Vec<u8>,
    head_only: bool,
) {
    use std::io::Write;
    let mut out = format!("HTTP/1.1 {status} {}\r\n", http_reason(status));
    for (name, value) in extra_headers {
        out.push_str(&format!("{name}: {value}\r\n"));
    }
    let length = if head_only { 0 } else { body.len() };
    out.push_str(&format!(
        "Content-Length: {length}\r\nConnection: close\r\n\r\n"
    ));
    let _ = stream.write_all(out.as_bytes());
    if !head_only {
        let _ = stream.write_all(&body);
    }
    let _ = stream.flush();
}

struct LocalDavServer {
    base: String,
    state: Arc<Mutex<HttpDavState>>,
    stop: Arc<std::sync::atomic::AtomicBool>,
    handle: Option<std::thread::JoinHandle<()>>,
}

impl LocalDavServer {
    fn start(status_json: Option<&str>) -> Self {
        use std::net::TcpListener;
        use std::sync::atomic::{AtomicBool, Ordering};
        use std::time::Duration;
        let listener = TcpListener::bind("127.0.0.1:0").expect("bind local webdav port");
        let addr = listener.local_addr().unwrap();
        listener.set_nonblocking(true).unwrap();
        let state = Arc::new(Mutex::new(HttpDavState {
            status_php: status_json.map(str::to_string),
            ..Default::default()
        }));
        let stop = Arc::new(AtomicBool::new(false));
        let state_loop = state.clone();
        let stop_loop = stop.clone();
        let handle = std::thread::spawn(move || {
            while !stop_loop.load(Ordering::SeqCst) {
                match listener.accept() {
                    Ok((stream, _)) => {
                        stream.set_nonblocking(false).ok();
                        handle_http_connection(stream, state_loop.clone());
                    }
                    Err(err) if err.kind() == std::io::ErrorKind::WouldBlock => {
                        std::thread::sleep(Duration::from_millis(5));
                    }
                    Err(_) => break,
                }
            }
        });
        Self {
            base: format!("http://{addr}"),
            state,
            stop,
            handle: Some(handle),
        }
    }
}

impl Drop for LocalDavServer {
    fn drop(&mut self) {
        self.stop
            .store(true, std::sync::atomic::Ordering::SeqCst);
        if let Some(handle) = self.handle.take() {
            let _ = handle.join();
        }
    }
}

#[test]
fn real_curl_chunked_upload_fails_then_resumes_against_local_http_dav() {
    let server = LocalDavServer::start(Some(
        r#"{"productname":"Nextcloud","versionstring":"30.0.1"}"#,
    ));
    let root_dir = std::env::temp_dir().join(format!("nf-http-dav-{}", uuid::Uuid::new_v4()));
    let library_dir = root_dir.join("library");
    std::fs::create_dir_all(&library_dir).unwrap();
    let big_path = library_dir.join("big.bin");
    let total = ATTACHMENT_CHUNK_SIZE + 321;
    let mut data = vec![0u8; total];
    for (i, b) in data.iter_mut().enumerate() {
        *b = ((i * 7) % 251) as u8;
    }
    std::fs::write(&big_path, &data).unwrap();
    let (sha, bytes) = sync_v2::sha256_file(&big_path).unwrap();
    assert_eq!(bytes as usize, total);

    let db = Database::open(&root_dir.join("noteforge.db")).unwrap();
    db.with_conn(|conn| -> AppResult<()> {
        let course = crate::db::repo::create_course(
            conn,
            &crate::models::CreateCourseInput {
                name: "真实 HTTP 同步".into(),
                semester: String::new(),
                color: None,
                status: None,
                exam_date: None,
            },
        )?;
        conn.execute(
            "INSERT INTO documents (id, course_id, title, file_type, file_path, file_hash)
             VALUES (?1, ?2, ?3, 'other', ?4, ?5)",
            params![
                "doc-big",
                course.id,
                "big.bin",
                big_path.to_string_lossy().to_string(),
                sha
            ],
        )?;
        Ok(())
    })
    .unwrap();

    let base = format!("{}/remote.php/dav/files/alice", server.base);
    {
        let mut s = server.state.lock().unwrap();
        s.fail_put_suffixes.insert("/000001".into(), 2);
        s.fail_put_suffixes
            .insert(format!("/noteforge/blobs/{sha}"), 2);
    }
    let storage = CurlWebDavStorage::new("alice", "secret");
    let first = webdav_sync_with_storage(&db, &base, "alice", &storage)
        .expect("first sync should still return report");
    assert_eq!(first.uploaded_files, 0);
    assert!(
        first.warnings.iter().any(|w| w.contains("上传附件")),
        "first run should warn about failed attachment: {:?}",
        first.warnings
    );
    let blob_path = format!("/remote.php/dav/files/alice/noteforge/blobs/{sha}");
    {
        let s = server.state.lock().unwrap();
        assert!(!s.files.contains_key(&blob_path), "blob not committed yet");
        assert!(
            s.files
                .keys()
                .any(|k| k.contains("/remote.php/dav/uploads/alice/nf-")
                    && k.ends_with("/000000")),
            "completed first chunk must be kept for resume: {:?}",
            s.files.keys().collect::<Vec<_>>()
        );
    }

    let second = webdav_sync_with_storage(&db, &base, "alice", &storage)
        .expect("second sync resumes chunk upload");
    assert!(second.warnings.is_empty(), "warnings: {:?}", second.warnings);
    assert_eq!(second.uploaded_files, 1);
    {
        let s = server.state.lock().unwrap();
        assert_eq!(s.files.get(&blob_path).map(|v| v.as_slice()), Some(data.as_slice()));
        let chunk0_puts = s.put_log.iter().filter(|p| p.ends_with("/000000")).count();
        let chunk1_puts = s.put_log.iter().filter(|p| p.ends_with("/000001")).count();
        assert_eq!(chunk0_puts, 1, "chunk 0 must be reused instead of re-uploaded");
        assert_eq!(chunk1_puts, 3, "chunk 1 failed twice then succeeded once");
        assert!(
            s.move_log
                .iter()
                .any(|(src, dst)| src.ends_with("/.file") && dst == &blob_path),
            "chunk upload commits via MOVE .file: {:?}",
            s.move_log
        );
        let device = db.with_conn(|conn| sync_v2::device_id(conn)).unwrap();
        assert!(s
            .files
            .contains_key(&format!("/remote.php/dav/files/alice/noteforge/sync-v2/{device}.json")));
    }
    drop(db);
    let _ = std::fs::remove_dir_all(&root_dir);
}

#[test]
fn text_only_mode_skips_attachments_and_single_document_transfer_works_on_demand() {
    let fake = FakeStorage::default();
    let base = "http://dav.test/text-only";

    // Device A: has a local PDF in library/, with attachment sync turned off.
    let root_a = std::env::temp_dir().join(format!("nf-textonly-a-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(root_a.join("library")).unwrap();
    let pdf_a = root_a.join("library/book-a.pdf");
    let pdf_bytes = b"%PDF-1.4 textbook payload".to_vec();
    std::fs::write(&pdf_a, &pdf_bytes).unwrap();
    let (sha, _) = sync_v2::sha256_file(&pdf_a).unwrap();
    let db_a = Database::open(&root_a.join("noteforge.db")).unwrap();
    db_a.with_conn(|conn| -> AppResult<()> {
        let course = crate::db::repo::create_course(
            conn,
            &crate::models::CreateCourseInput {
                name: "仅文字同步".into(),
                semester: String::new(),
                color: None,
                status: None,
                exam_date: None,
            },
        )?;
        conn.execute(
            "INSERT INTO documents (id, course_id, title, file_type, file_path, file_hash)
             VALUES ('doc-a', ?1, '高数教材', 'pdf', ?2, ?3)",
            params![course.id, pdf_a.to_string_lossy().to_string(), sha],
        )?;
        conn.execute(
            "INSERT INTO app_settings (key, value, updated_at) VALUES (?1, '0', ?2)
             ON CONFLICT(key) DO UPDATE SET value = '0'",
            params![WEBDAV_SYNC_ATTACHMENTS_KEY, now_iso()],
        )?;
        Ok(())
    })
    .unwrap();

    let first = webdav_sync_with_storage(&db_a, base, "", &fake).expect("text-only sync A");
    assert!(first.warnings.is_empty(), "warnings: {:?}", first.warnings);
    assert!(!first.sync_attachments);
    assert_eq!(first.uploaded_files, 0);
    assert_eq!(first.skipped_uploads, 1);
    let blob_key = format!("{base}/noteforge/blobs/{sha}");
    assert!(
        fake.file(&blob_key).is_none(),
        "text-only sync must not upload PDF blobs"
    );

    // Device B: fresh library, same WebDAV, also text-only.
    let root_b = std::env::temp_dir().join(format!("nf-textonly-b-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&root_b).unwrap();
    let db_b = Database::open(&root_b.join("noteforge.db")).unwrap();
    db_b.with_conn(|conn| {
        conn.execute(
            "INSERT INTO app_settings (key, value, updated_at) VALUES (?1, '0', ?2)",
            params![WEBDAV_SYNC_ATTACHMENTS_KEY, now_iso()],
        )?;
        Ok(())
    })
    .unwrap();
    let second = webdav_sync_with_storage(&db_b, base, "", &fake).expect("text-only sync B");
    assert!(second.warnings.is_empty(), "warnings: {:?}", second.warnings);
    assert_eq!(second.uploaded_files, 0);
    assert_eq!(second.downloaded_files, 0);
    assert!(second.skipped_downloads >= 1, "attachment download must be skipped");
    assert_eq!(second.merge.courses_inserted, 1, "text still syncs");
    let docs_b = db_b
        .with_conn(|conn| crate::db::documents::list_documents(conn, None))
        .unwrap();
    assert_eq!(docs_b.len(), 1);
    assert_eq!(docs_b[0].title, "高数教材");
    assert!(!docs_b[0].local_available, "PDF must not be downloaded in text-only mode");
    let file_b = std::path::PathBuf::from(&docs_b[0].file_path);
    assert!(!file_b.is_file());
    assert!(
        file_b.starts_with(root_b.join("library")),
        "document path should resolve into this device's library: {file_b:?}"
    );

    // Download before any upload → clear error, nothing written.
    let err = webdav_download_document_with_storage(&db_b, base, &fake, "doc-a")
        .expect_err("cloud has no blob yet")
        .to_string();
    assert!(err.contains("云端没有"), "unexpected error: {err}");
    assert!(!file_b.is_file());

    // On-demand upload from A → blob lands in content-addressed storage.
    let up = webdav_upload_document_with_storage(&db_a, base, "", &fake, "doc-a")
        .expect("manual upload");
    assert_eq!(up.bytes, pdf_bytes.len() as u64);
    assert!(up.message.contains("已上传"), "message: {}", up.message);
    assert_eq!(fake.file(&blob_key).as_deref(), Some(pdf_bytes.as_slice()));
    // Second upload: HEAD hits, no duplicate traffic.
    let up_again = webdav_upload_document_with_storage(&db_a, base, "", &fake, "doc-a")
        .expect("idempotent upload");
    assert!(up_again.message.contains("无需重复上传"));
    assert_eq!(fake.put_calls(&blob_key), 1, "already uploaded blob must not be PUT again");

    // On-demand download on B → verified file appears; list_documents flips to local.
    let down = webdav_download_document_with_storage(&db_b, base, &fake, "doc-a")
        .expect("manual download");
    assert_eq!(down.bytes, pdf_bytes.len() as u64);
    assert!(down.message.contains("已从云端下载"));
    assert_eq!(std::fs::read(&file_b).unwrap(), pdf_bytes);
    let docs_b = db_b
        .with_conn(|conn| crate::db::documents::list_documents(conn, None))
        .unwrap();
    assert!(docs_b[0].local_available);
    let down_again = webdav_download_document_with_storage(&db_b, base, &fake, "doc-a")
        .expect("idempotent download");
    assert!(down_again.message.contains("无需下载"));

    // A normal text-only sync after manual upload/download still touches no blobs.
    let after_a = webdav_sync_with_storage(&db_a, base, "", &fake).expect("sync A again");
    assert_eq!(after_a.uploaded_files, 0);
    let after_b = webdav_sync_with_storage(&db_b, base, "", &fake).expect("sync B again");
    assert_eq!(after_b.downloaded_files, 0);

    drop(db_a);
    drop(db_b);
    let _ = std::fs::remove_dir_all(&root_a);
    let _ = std::fs::remove_dir_all(&root_b);
}

#[test]
fn webdav_sync_relays_native_ink_files_bidirectionally() {
    let root_a = std::env::temp_dir().join(format!("nf-ink-a-{}", uuid::Uuid::new_v4()));
    let root_b = std::env::temp_dir().join(format!("nf-ink-b-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(root_a.join("noteforge_ink")).unwrap();
    std::fs::create_dir_all(&root_b).unwrap();
    let db_a = Database::open(&root_a.join("noteforge.db")).unwrap();
    let db_b = Database::open(&root_b.join("noteforge.db")).unwrap();
    // Even in text-only mode, compact native ink JSON files must still sync.
    db_a.with_conn(|conn| {
        conn.execute(
            "INSERT INTO app_settings (key, value, updated_at) VALUES (?1, '0', ?2)",
            params![WEBDAV_SYNC_ATTACHMENTS_KEY, now_iso()],
        )?;
        Ok(())
    })
    .unwrap();

    let ink_payload = br#"{"version":1,"strokes":[{"tool":"PEN","color":-15457736,"width":4.5,"points":[[100,200,0.5]]}]}"#;
    let ink_a = root_a.join("noteforge_ink").join("doc_1_continuous.json");
    std::fs::write(&ink_a, ink_payload).unwrap();

    let fake = FakeStorage::default();
    let base = "https://dav.example.test/dav";

    let rep_a = webdav_sync_with_storage(&db_a, base, "", &fake).expect("sync A");
    assert_eq!(rep_a.ink_files_uploaded, 1);
    assert_eq!(rep_a.ink_files_downloaded, 0);

    // Second sync on A with unchanged ink must be idempotent (0 uploads).
    let rep_a2 = webdav_sync_with_storage(&db_a, base, "", &fake).expect("sync A again");
    assert_eq!(rep_a2.ink_files_uploaded, 0);

    // Device B downloads the ink file cleanly.
    let rep_b = webdav_sync_with_storage(&db_b, base, "", &fake).expect("sync B");
    assert_eq!(rep_b.ink_files_downloaded, 1);
    let ink_b = root_b.join("noteforge_ink").join("doc_1_continuous.json");
    assert_eq!(std::fs::read(&ink_b).unwrap(), ink_payload);

    // Second sync on B with identical content must not re-download or re-upload.
    let rep_b2 = webdav_sync_with_storage(&db_b, base, "", &fake).expect("sync B again");
    assert_eq!(rep_b2.ink_files_uploaded, 0);
    assert_eq!(rep_b2.ink_files_downloaded, 0);

    drop(db_a);
    drop(db_b);
    let _ = std::fs::remove_dir_all(&root_a);
    let _ = std::fs::remove_dir_all(&root_b);
}
