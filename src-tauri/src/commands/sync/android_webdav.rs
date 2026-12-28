//! Android WebDAV transport implemented with `attohttpc` (pure Rust + rustls).
//!
//! Android has no `/system/bin/curl`, so the desktop `CurlWebDavStorage` fails with
//! `Permission denied (os error 13)` there. This module implements the exact same
//! `WebDavStorage` surface over `HttpURLConnection`-equivalent native Rust HTTP,
//! letting Android run the v2 incremental sync engine against the same WebDAV
//! cloud (and the same 6-digit pairing-code LAN hub).

#![cfg(target_os = "android")]

use super::{AppError, AppResult, WebDavStorage};
use attohttpc::{body, header, Method, RequestBuilder, Response};
use base64::Engine;
use std::fs::{File, OpenOptions};
use std::io::{Seek, SeekFrom, Write};
use std::path::Path;
use std::time::Duration;

const CONNECT_TIMEOUT: Duration = Duration::from_secs(10);
/// Control requests (MKCOL/PROPFIND/GET feed/HEAD) use a shorter timeout than
/// large attachment transfers so one stalled request cannot block a whole sync.
const DEFAULT_TIMEOUT: Duration = Duration::from_secs(25);

fn method(name: &'static str) -> Method {
    Method::from_bytes(name.as_bytes()).expect("static WebDAV method")
}

fn translate_error(err: attohttpc::Error) -> AppError {
    let text = err.to_string().to_lowercase();
    let reason = if text.contains("dns") || text.contains("resolve") || text.contains("name") {
        "无法连接 WebDAV 服务器：域名解析失败，请检查服务器地址和网络"
    } else if text.contains("refused") {
        "无法连接 WebDAV 服务器：连接被拒绝，请确认地址和端口正确"
    } else if text.contains("timed out") || text.contains("timeout") {
        "连接 WebDAV 服务器超时，请检查网络或稍后重试"
    } else if text.contains("certificate") || text.contains("tls") || text.contains("ssl") {
        "HTTPS 证书校验失败，请检查服务器证书或地址是否正确"
    } else {
        "WebDAV 网络错误"
    };
    AppError::Validation(format!("{reason}：{err}"))
}

pub struct AttoWebDavStorage {
    user: String,
    pass: String,
}

impl AttoWebDavStorage {
    pub fn new(user: impl Into<String>, pass: impl Into<String>) -> Self {
        Self {
            user: user.into(),
            pass: pass.into(),
        }
    }

    fn request(&self, method: Method, url: &str, timeout: Duration) -> RequestBuilder<body::Empty> {
        let credentials = base64::engine::general_purpose::STANDARD
            .encode(format!("{}:{}", self.user, self.pass).as_bytes());
        RequestBuilder::new(method, url)
            .header("Authorization", format!("Basic {credentials}"))
            .connect_timeout(CONNECT_TIMEOUT)
            .read_timeout(timeout)
            .timeout(timeout)
    }

    fn send(
        &self,
        method: Method,
        url: &str,
        timeout: Duration,
    ) -> AppResult<(u16, Vec<u8>)> {
        let resp = self.request(method, url, timeout).send().map_err(translate_error)?;
        let code = resp.status().as_u16();
        let bytes = resp.bytes().unwrap_or_default();
        Ok((code, bytes))
    }
}

impl WebDavStorage for AttoWebDavStorage {
    fn mkcol(&self, url: &str) -> AppResult<(u16, Vec<u8>)> {
        self.send(method("MKCOL"), url, DEFAULT_TIMEOUT)
    }

    fn propfind(&self, url: &str) -> AppResult<(u16, Vec<u8>)> {
        let resp = self
            .request(method("PROPFIND"), url, DEFAULT_TIMEOUT)
            .header("Depth", "1")
            .send()
            .map_err(translate_error)?;
        let code = resp.status().as_u16();
        let bytes = resp.bytes().unwrap_or_default();
        Ok((code, bytes))
    }

    fn get(&self, url: &str) -> AppResult<(u16, Vec<u8>)> {
        self.send(Method::GET, url, DEFAULT_TIMEOUT)
    }

    fn head(&self, url: &str) -> AppResult<(u16, Vec<u8>)> {
        let resp = self
            .request(Method::HEAD, url, DEFAULT_TIMEOUT)
            .send()
            .map_err(translate_error)?;
        Ok((resp.status().as_u16(), Vec::new()))
    }

    fn put_file(&self, url: &str, local: &Path, timeout_secs: u64) -> AppResult<(u16, Vec<u8>)> {
        let file = File::open(local)?;
        let resp = self
            .request(Method::PUT, url, Duration::from_secs(timeout_secs))
            .file(file)
            .send()
            .map_err(translate_error)?;
        let code = resp.status().as_u16();
        let body = resp.bytes().unwrap_or_default();
        Ok((code, body))
    }

    fn put_bytes(&self, url: &str, bytes: &[u8], timeout_secs: u64) -> AppResult<(u16, Vec<u8>)> {
        let resp = self
            .request(Method::PUT, url, Duration::from_secs(timeout_secs))
            .bytes(bytes.to_vec())
            .send()
            .map_err(translate_error)?;
        let code = resp.status().as_u16();
        let body = resp.bytes().unwrap_or_default();
        Ok((code, body))
    }

    fn move_to(
        &self,
        url: &str,
        destination: &str,
        extra_headers: &[(&str, String)],
    ) -> AppResult<(u16, Vec<u8>)> {
        let mut req = self
            .request(method("MOVE"), url, DEFAULT_TIMEOUT)
            .header("Destination", destination);
        for (name, value) in extra_headers {
            if let Ok(header_name) = header::HeaderName::from_bytes(name.as_bytes()) {
                req = req.header(header_name, value.as_str());
            }
        }
        let resp = req.send().map_err(translate_error)?;
        let code = resp.status().as_u16();
        let body = resp.bytes().unwrap_or_default();
        Ok((code, body))
    }

    fn delete(&self, url: &str) -> AppResult<(u16, Vec<u8>)> {
        self.send(Method::DELETE, url, DEFAULT_TIMEOUT)
    }

    fn get_to_file(
        &self,
        url: &str,
        target: &Path,
        resume: bool,
        timeout_secs: u64,
    ) -> AppResult<(u16, Vec<u8>)> {
        let timeout = Duration::from_secs(timeout_secs);
        let existing: u64 = if resume {
            std::fs::metadata(target).map(|m| m.len()).unwrap_or(0)
        } else {
            0
        };
        let mut req = self.request(Method::GET, url, timeout);
        if existing > 0 {
            req = req.header(header::RANGE, format!("bytes={existing}-"));
        }
        let resp: Response = req.send().map_err(translate_error)?;
        let code = resp.status().as_u16();
        if code == 416 {
            // Range no longer satisfiable: caller treats 416 as "already complete".
            return Ok((code, Vec::new()));
        }
        if !(200..300).contains(&code) {
            let body = resp.bytes().unwrap_or_default();
            return Ok((code, body));
        }
        let append = existing > 0 && code == 206;
        if let Some(parent) = target.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        let mut out = if append {
            let mut f = OpenOptions::new().write(true).append(true).open(target)?;
            f.seek(SeekFrom::End(0))?;
            f
        } else {
            File::create(target)?
        };
        resp.write_to(&mut out).map_err(translate_error)?;
        out.flush()?;
        if !append && resume && existing > 0 && code == 200 {
            // Server ignored Range and sent the full body; the file is already complete.
        }
        Ok((code, Vec::new()))
    }
}
