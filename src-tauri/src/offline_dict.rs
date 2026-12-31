//! v2.0 Batch 3：独立本地离线英汉词典（`<app_data_dir>/offline_dict.db`）。
//!
//! 设计约束：
//! - 与 `noteforge.db` 彻底隔离，不参与 WebDAV / 局域网同步、不进入备份包、不修改主库表结构；
//! - 仓库不内置任何版权词库，由用户自行导入开源词典（如 MIT 许可的 ECDICT CSV）或自备 CSV / TSV；
//! - 查词走主键 + 常见词形回退，单次命中通常 < 1ms，完全离线、0 API 费。

use std::fs::{self, File};
use std::io::{BufRead, BufReader, Read};
use std::path::{Path, PathBuf};

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use crate::error::{AppError, AppResult};

pub const OFFLINE_DICT_FILE_NAME: &str = "offline_dict.db";

const SCHEMA_SQL: &str = "
CREATE TABLE IF NOT EXISTS entries (
  word TEXT PRIMARY KEY,
  phonetic TEXT NOT NULL DEFAULT '',
  definition TEXT NOT NULL DEFAULT '',
  translation TEXT NOT NULL DEFAULT '',
  tag TEXT NOT NULL DEFAULT ''
);
";

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct OfflineDictEntry {
    pub word: String,
    pub phonetic: String,
    pub definition: String,
    pub translation: String,
    pub tag: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct OfflineDictImportReport {
    pub imported: u64,
    pub skipped: u64,
    pub total: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct OfflineDictStats {
    pub count: u64,
    pub bytes: u64,
}

/// 计算离线词典文件路径：与主库同目录但独立文件；`:memory:`（单测）回退到系统临时目录。
pub fn offline_dict_path_for_db(db_path: &Path) -> PathBuf {
    if db_path == Path::new(":memory:") {
        return std::env::temp_dir().join(OFFLINE_DICT_FILE_NAME);
    }
    match db_path.parent() {
        Some(parent) if !parent.as_os_str().is_empty() => parent.join(OFFLINE_DICT_FILE_NAME),
        _ => std::env::temp_dir().join(OFFLINE_DICT_FILE_NAME),
    }
}

pub struct OfflineDict {
    conn: Connection,
    path: PathBuf,
    in_memory: bool,
}

impl OfflineDict {
    /// 打开（不存在时创建）独立离线词典库。
    pub fn open(path: &Path) -> AppResult<Self> {
        if let Some(parent) = path.parent() {
            if !parent.as_os_str().is_empty() {
                fs::create_dir_all(parent).map_err(|err| {
                    AppError::Validation(format!("创建离线词典目录失败：{err}"))
                })?;
            }
        }
        let conn = Connection::open(path)
            .map_err(|err| AppError::Validation(format!("打开离线词典失败：{err}")))?;
        Self::init(conn, path.to_path_buf(), false)
    }

    #[cfg(test)]
    pub fn open_in_memory() -> AppResult<Self> {
        let conn = Connection::open_in_memory()
            .map_err(|err| AppError::Validation(format!("打开内存离线词典失败：{err}")))?;
        Self::init(conn, PathBuf::from(":memory:"), true)
    }

    fn init(conn: Connection, path: PathBuf, in_memory: bool) -> AppResult<Self> {
        let _ = conn.busy_timeout(std::time::Duration::from_secs(3));
        conn.execute_batch(SCHEMA_SQL)?;
        Ok(Self {
            conn,
            path,
            in_memory,
        })
    }

    /// 从任意字节流按 CSV / TSV 流式导入，自动识别 ECDICT 表头与通用 2~4 列词表。
    pub fn import_reader<R: Read>(&mut self, reader: R) -> AppResult<OfflineDictImportReport> {
        let mut reader = BufReader::with_capacity(64 * 1024, reader);
        strip_utf8_bom(&mut reader)?;
        let delimiter = detect_delimiter(&mut reader);
        let mut parser = RecordParser::new(reader, delimiter);

        let first = parser.next_record()?;
        let (header_map, first_data) = match first {
            None => {
                return Ok(OfflineDictImportReport {
                    imported: 0,
                    skipped: 0,
                    total: 0,
                });
            }
            Some(record) => match detect_header_map(&record) {
                Some(map) => (Some(map), None),
                None => (None, Some(record)),
            },
        };

        // 批量导入：关闭同步刷盘，单事务 INSERT OR REPLACE。
        self.conn.execute_batch("PRAGMA synchronous = OFF;")?;
        let tx = self.conn.transaction()?;
        let mut imported: u64 = 0;
        let mut skipped: u64 = 0;
        let mut total: u64 = 0;
        {
            let mut stmt = tx.prepare(
                "INSERT OR REPLACE INTO entries (word, phonetic, definition, translation, tag) \
                 VALUES (?1, ?2, ?3, ?4, ?5)",
            )?;
            let mut pending: Option<Option<Vec<String>>> = Some(first_data);
            loop {
                let record = match pending.take() {
                    Some(Some(record)) => record,
                    Some(None) => continue,
                    None => match parser.next_record()? {
                        Some(record) => record,
                        None => break,
                    },
                };
                total += 1;
                let map = match header_map.clone().or_else(|| positional_map(record.len())) {
                    Some(map) => map,
                    None => {
                        skipped += 1;
                        continue;
                    }
                };
                let word = normalize_headword(cell_at(&record, Some(map.word)));
                if word.is_empty() {
                    skipped += 1;
                    continue;
                }
                let phonetic = normalize_cell(cell_at(&record, map.phonetic));
                let definition = normalize_cell(cell_at(&record, map.definition));
                let translation = normalize_cell(cell_at(&record, map.translation));
                let tag = normalize_cell(cell_at(&record, map.tag));
                if translation.is_empty() && definition.is_empty() && phonetic.is_empty() {
                    // 只有词头、没有任何释义信息的行没有查词价值，记为跳过。
                    skipped += 1;
                    continue;
                }
                stmt.execute(params![
                    word,
                    phonetic,
                    definition,
                    translation,
                    tag
                ])?;
                imported += 1;
            }
        }
        tx.commit()?;
        let _ = self.conn.execute_batch("PRAGMA synchronous = NORMAL;");
        Ok(OfflineDictImportReport {
            imported,
            skipped,
            total,
        })
    }

    pub fn import_csv_str(&mut self, content: &str) -> AppResult<OfflineDictImportReport> {
        self.import_reader(content.as_bytes())
    }

    /// 查词：小写归一精确匹配；未命中按常见词形回退（'s / ies→y / ied→y / es / s / ing / ed / ly）。
    pub fn lookup_word(&self, raw_word: &str) -> Option<OfflineDictEntry> {
        let key = normalize_lookup_key(raw_word)?;
        for candidate in lookup_candidates(&key) {
            if let Ok(Some(entry)) = self.find_exact(&candidate) {
                return Some(entry);
            }
        }
        None
    }

    fn find_exact(&self, word: &str) -> rusqlite::Result<Option<OfflineDictEntry>> {
        self.conn
            .query_row(
                "SELECT word, phonetic, definition, translation, tag FROM entries WHERE word = ?1",
                params![word],
                |row| {
                    Ok(OfflineDictEntry {
                        word: row.get(0)?,
                        phonetic: row.get(1)?,
                        definition: row.get(2)?,
                        translation: row.get(3)?,
                        tag: row.get(4)?,
                    })
                },
            )
            .optional()
    }

    pub fn stats(&self) -> AppResult<OfflineDictStats> {
        let raw_count: i64 = self.conn.query_row("SELECT COUNT(*) FROM entries", [], |row| row.get(0))?;
        let count = raw_count.max(0) as u64;
        // 清空后 SQLite 仍会保留空表头页（通常 12 KB），条目归零时口径统一返回 0 B。
        let bytes = if self.in_memory || count == 0 {
            0
        } else {
            fs::metadata(&self.path).map(|meta| meta.len()).unwrap_or(0)
        };
        Ok(OfflineDictStats { count, bytes })
    }

    pub fn clear(&self) -> AppResult<()> {
        self.conn.execute("DELETE FROM entries", [])?;
        if !self.in_memory {
            // 清空后回收磁盘空间，stats.bytes 同步回落。
            let _ = self.conn.execute_batch("VACUUM;");
        }
        Ok(())
    }
}

#[derive(Debug, Clone)]
struct ColumnMap {
    word: usize,
    phonetic: Option<usize>,
    definition: Option<usize>,
    translation: Option<usize>,
    tag: Option<usize>,
}

fn detect_header_map(record: &[String]) -> Option<ColumnMap> {
    let cols: Vec<String> = record
        .iter()
        .map(|cell| {
            cell.trim()
                .trim_start_matches('\u{feff}')
                .trim()
                .to_lowercase()
        })
        .collect();
    let word = cols.iter().position(|col| {
        matches!(
            col.as_str(),
            "word" | "单词" | "term" | "vocabulary" | "headword" | "英文单词"
        )
    })?;
    let mut map = ColumnMap {
        word,
        phonetic: None,
        definition: None,
        translation: None,
        tag: None,
    };
    let mut has_payload_col = false;
    for (idx, col) in cols.iter().enumerate() {
        if idx == word {
            continue;
        }
        match col.as_str() {
            "phonetic" | "phonetics" | "ipa" | "音标" => {
                if map.phonetic.is_none() {
                    map.phonetic = Some(idx);
                    has_payload_col = true;
                }
            }
            "definition" | "definitions" | "def" | "en" | "英文释义" | "英释" => {
                if map.definition.is_none() {
                    map.definition = Some(idx);
                    has_payload_col = true;
                }
            }
            "translation"
            | "translations"
            | "trans"
            | "meaning"
            | "meanings"
            | "zh"
            | "cn"
            | "chinese"
            | "中文"
            | "中文释义"
            | "释义"
            | "翻译"
            | "解释" => {
                if map.translation.is_none() {
                    map.translation = Some(idx);
                    has_payload_col = true;
                }
            }
            "tag" | "tags" | "标签" | "词书" | "词频" | "category" => {
                if map.tag.is_none() {
                    map.tag = Some(idx);
                }
            }
            _ => {}
        }
    }
    // 只有「word」一列的表头不当作有效表头，回退为普通数据行处理。
    if has_payload_col {
        Some(map)
    } else {
        None
    }
}

/// 通用 2~4 列词表：
/// - 2 列：word, translation
/// - 3 列：word, phonetic, translation
/// - 4 列及以上：word, phonetic, definition, translation[, ...]
fn positional_map(width: usize) -> Option<ColumnMap> {
    match width {
        2 => Some(ColumnMap {
            word: 0,
            phonetic: None,
            definition: None,
            translation: Some(1),
            tag: None,
        }),
        3 => Some(ColumnMap {
            word: 0,
            phonetic: Some(1),
            definition: None,
            translation: Some(2),
            tag: None,
        }),
        n if n >= 4 => Some(ColumnMap {
            word: 0,
            phonetic: Some(1),
            definition: Some(2),
            translation: Some(3),
            tag: None,
        }),
        _ => None,
    }
}

fn cell_at(record: &[String], idx: Option<usize>) -> &str {
    idx.and_then(|i| record.get(i))
        .map(|value| value.as_str())
        .unwrap_or("")
}

/// 词头归一：去首尾空白、小写化、折叠内部空白；过长或为空的词头丢弃。
fn normalize_headword(raw: &str) -> String {
    let cleaned = raw
        .trim()
        .trim_start_matches('\u{feff}')
        .trim()
        .to_lowercase();
    if cleaned.is_empty() || cleaned.chars().count() > 96 {
        return String::new();
    }
    cleaned.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// 单元格清洗：统一换行，并把 ECDICT 里字面量 `\n` 还原为真实换行。
fn normalize_cell(raw: &str) -> String {
    let unified = raw.replace("\r\n", "\n").replace('\r', "\n");
    let restored = unified.replace("\\n", "\n");
    restored.trim().to_string()
}

fn normalize_lookup_key(raw: &str) -> Option<String> {
    let lower = raw.trim().trim_start_matches('\u{feff}').to_lowercase();
    let curly_fixed = lower.replace(['’', '‘'], "'");
    let trimmed = curly_fixed.trim_matches(|c: char| {
        !c.is_ascii_alphanumeric() && c != '\'' && c != '-' && !('\u{4e00}'..='\u{9fff}').contains(&c)
    });
    if trimmed.is_empty() {
        return None;
    }
    let cleaned: String = trimmed
        .chars()
        .filter(|c| c.is_alphanumeric() || *c == '\'' || *c == '-')
        .collect();
    if cleaned.is_empty() || cleaned.chars().count() > 96 {
        None
    } else {
        Some(cleaned)
    }
}

/// 常见英文词形回退候选（按顺序尝试，包含原词）。
fn lookup_candidates(word: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let mut push = |candidate: String| {
        if !candidate.is_empty() && !out.iter().any(|item| item == &candidate) {
            out.push(candidate);
        }
    };
    push(word.to_string());
    // 's 所有格
    if let Some(stem) = word.strip_suffix("'s") {
        if stem.chars().count() >= 2 {
            push(stem.to_string());
        }
    }
    // ies -> y（studies -> study）
    if let Some(stem) = word.strip_suffix("ies") {
        if stem.chars().count() >= 2 {
            push(format!("{stem}y"));
        }
    }
    // ied -> y（studied -> study、tried -> try）
    if let Some(stem) = word.strip_suffix("ied") {
        if stem.chars().count() >= 2 {
            push(format!("{stem}y"));
        }
    }
    // es 复数/三单（boxes -> box）
    if let Some(stem) = word.strip_suffix("es") {
        if stem.chars().count() >= 2 {
            push(stem.to_string());
        }
    }
    // s 复数/三单（houses -> house；保留 ss 结尾如 class 不误删）
    if !word.ends_with("ss") {
        if let Some(stem) = word.strip_suffix('s') {
            if stem.chars().count() >= 2 {
                push(stem.to_string());
            }
        }
    }
    // ing（making -> make、running -> run）
    if let Some(stem) = word.strip_suffix("ing") {
        if stem.chars().count() >= 2 {
            push(stem.to_string());
            push(format!("{stem}e"));
            if let Some(undoubled) = undouble(stem) {
                push(undoubled.to_string());
            }
        }
    }
    // ed（liked -> like、stopped -> stop）
    if let Some(stem) = word.strip_suffix("ed") {
        if stem.chars().count() >= 2 {
            push(stem.to_string());
            push(format!("{stem}e"));
            if let Some(undoubled) = undouble(stem) {
                push(undoubled.to_string());
            }
        }
    }
    // ily -> y（happily -> happy、easily -> easy）
    if let Some(stem) = word.strip_suffix("ily") {
        if stem.chars().count() >= 2 {
            push(format!("{stem}y"));
        }
    }
    // ly（quickly -> quick、likely -> like）
    if let Some(stem) = word.strip_suffix("ly") {
        if stem.chars().count() >= 2 {
            push(stem.to_string());
        }
    }
    out
}

fn undouble(stem: &str) -> Option<&str> {
    let bytes = stem.as_bytes();
    if bytes.len() >= 3 {
        let last = bytes[bytes.len() - 1];
        let prev = bytes[bytes.len() - 2];
        if last == prev && last.is_ascii_alphabetic() && !matches!(last, b's' | b'l' | b'z') {
            return Some(&stem[..stem.len() - 1]);
        }
    }
    None
}

fn strip_utf8_bom<R: BufRead>(reader: &mut R) -> AppResult<()> {
    let buf = reader
        .fill_buf()
        .map_err(|err| AppError::Validation(format!("读取离线词典失败：{err}")))?;
    if buf.starts_with(&[0xEF, 0xBB, 0xBF]) {
        reader.consume(3);
    }
    Ok(())
}

fn detect_delimiter<R: BufRead>(reader: &mut R) -> u8 {
    let buf = match reader.fill_buf() {
        Ok(buf) => buf,
        Err(_) => return b',',
    };
    let first_line_end = buf
        .iter()
        .position(|&b| b == b'\n')
        .unwrap_or(buf.len().min(64 * 1024));
    let line = &buf[..first_line_end];
    let tabs = line.iter().filter(|&&b| b == b'\t').count();
    let commas = line.iter().filter(|&&b| b == b',').count();
    if tabs > commas {
        b'\t'
    } else {
        b','
    }
}

/// 流式 CSV / TSV 记录解析器：支持双引号字段、`""` 转义、单元格内真实换行。
struct RecordParser<R: Read> {
    reader: R,
    buf: Vec<u8>,
    pos: usize,
    len: usize,
    eof: bool,
    delimiter: u8,
}

impl<R: Read> RecordParser<R> {
    fn new(reader: R, delimiter: u8) -> Self {
        Self {
            reader,
            buf: vec![0u8; 64 * 1024],
            pos: 0,
            len: 0,
            eof: false,
            delimiter,
        }
    }

    fn read_byte(&mut self) -> AppResult<Option<u8>> {
        if self.pos >= self.len {
            if self.eof {
                return Ok(None);
            }
            let read = self
                .reader
                .read(&mut self.buf)
                .map_err(|err| AppError::Validation(format!("读取离线词典失败：{err}")))?;
            self.pos = 0;
            self.len = read;
            if read == 0 {
                self.eof = true;
                return Ok(None);
            }
        }
        let byte = self.buf[self.pos];
        self.pos += 1;
        Ok(Some(byte))
    }

    fn next_record(&mut self) -> AppResult<Option<Vec<String>>> {
        let mut fields: Vec<String> = Vec::new();
        let mut field: Vec<u8> = Vec::new();
        let mut in_quotes = false;
        let mut pending_quote = false;
        let mut at_field_start = true;
        let mut saw_any = false;

        let finish_field = |fields: &mut Vec<String>, field: &mut Vec<u8>| {
            let text = String::from_utf8_lossy(field).into_owned();
            fields.push(text);
            field.clear();
        };

        loop {
            let byte = match self.read_byte()? {
                Some(byte) => byte,
                None => {
                    if !saw_any {
                        return Ok(None);
                    }
                    finish_field(&mut fields, &mut field);
                    return Ok(Some(fields));
                }
            };
            saw_any = true;

            if in_quotes {
                if byte == b'"' {
                    if pending_quote {
                        field.push(b'"');
                        pending_quote = false;
                    } else {
                        pending_quote = true;
                    }
                } else if pending_quote {
                    // 上一个引号是闭合引号，当前字节回到非引号上下文处理。
                    pending_quote = false;
                    in_quotes = false;
                    if byte == self.delimiter {
                        finish_field(&mut fields, &mut field);
                        at_field_start = true;
                    } else if byte == b'\n' {
                        finish_field(&mut fields, &mut field);
                        return Ok(Some(fields));
                    } else if byte != b'\r' {
                        field.push(byte);
                        at_field_start = false;
                    }
                } else {
                    field.push(byte);
                }
                continue;
            }

            if at_field_start && byte == b'"' {
                in_quotes = true;
                at_field_start = false;
                continue;
            }

            if byte == self.delimiter {
                finish_field(&mut fields, &mut field);
                at_field_start = true;
            } else if byte == b'\n' {
                finish_field(&mut fields, &mut field);
                return Ok(Some(fields));
            } else if byte != b'\r' {
                field.push(byte);
                at_field_start = false;
            }
        }
    }
}

/// 便捷入口：按本机路径流式导入（桌面端大文件零 IPC 内存拷贝）。
pub fn import_from_path(path: &Path, db_path: &Path) -> AppResult<OfflineDictImportReport> {
    let file = File::open(path)
        .map_err(|err| AppError::Validation(format!("打开词表文件失败：{err}")))?;
    let mut dict = OfflineDict::open(db_path)?;
    dict.import_reader(file)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_db_path(tag: &str) -> PathBuf {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        std::env::temp_dir().join(format!(
            "noteforge_offline_dict_{}_{}_{}.db",
            tag,
            std::process::id(),
            nanos
        ))
    }

    fn open_temp(tag: &str) -> (OfflineDict, PathBuf) {
        let path = temp_db_path(tag);
        let dict = OfflineDict::open(&path).expect("open temp offline dict");
        (dict, path)
    }

    fn cleanup(path: &Path) {
        let _ = fs::remove_file(path);
        let _ = fs::remove_file(path.with_extension("db-wal"));
        let _ = fs::remove_file(path.with_extension("db-shm"));
    }

    #[test]
    fn imports_ecdict_header_and_reports_stats() {
        let (mut dict, path) = open_temp("ecdict");
        let csv = concat!(
            "\u{feff}word,phonetic,definition,translation,exchange,tag\n",
            "apple,ˈæpl,\"n. fruit\\nand firm flesh\",\"n. 苹果；苹果树\",\"s:apples\",\"cet4 zk\"\n",
            ",,,,,\n",
            "run,rʌn,\"v. move fast\",\"v. 跑；奔跑\",\"p:ran g:running\",\"gk\"\n"
        );
        let report = dict.import_csv_str(csv).expect("import ecdict csv");
        assert_eq!(report.imported, 2);
        assert_eq!(report.skipped, 1);
        assert_eq!(report.total, 3);

        let apple = dict.lookup_word("Apple").expect("apple entry");
        assert_eq!(apple.word, "apple");
        assert_eq!(apple.phonetic, "ˈæpl");
        assert_eq!(apple.definition, "n. fruit\nand firm flesh");
        assert!(!apple.definition.contains("\\n"));
        assert!(apple.translation.contains("苹果"));
        assert_eq!(apple.tag, "cet4 zk");

        let stats = dict.stats().expect("stats");
        assert_eq!(stats.count, 2);
        assert!(stats.bytes > 0);

        dict.clear().expect("clear");
        assert!(dict.lookup_word("apple").is_none());
        let cleared = dict.stats().unwrap();
        assert_eq!(cleared.count, 0);
        assert_eq!(cleared.bytes, 0);
        drop(dict);
        cleanup(&path);
    }

    #[test]
    fn imports_generic_csv_and_tsv_without_header() {
        // 2 列 CSV（带表头）
        let mut dict2 = OfflineDict::open_in_memory().unwrap();
        let r2 = dict2
            .import_csv_str("word,translation\nresilient,有韧性的\ncuriosity,好奇心\n")
            .unwrap();
        assert_eq!((r2.imported, r2.skipped, r2.total), (2, 0, 2));
        let resilient = dict2.lookup_word("resilient").unwrap();
        assert_eq!(resilient.translation, "有韧性的");
        assert_eq!(resilient.phonetic, "");

        // 3 列 TSV（无表头）：word, phonetic, translation
        let mut dict3 = OfflineDict::open_in_memory().unwrap();
        let r3 = dict3
            .import_csv_str("algorithm\tˈælɡərɪðəm\t算法\n")
            .unwrap();
        assert_eq!((r3.imported, r3.skipped), (1, 0));
        let algorithm = dict3.lookup_word("algorithm").unwrap();
        assert_eq!(algorithm.phonetic, "ˈælɡərɪðəm");
        assert_eq!(algorithm.translation, "算法");
        assert_eq!(algorithm.definition, "");

        // 4 列 CSV（无表头）：word, phonetic, definition, translation
        let mut dict4 = OfflineDict::open_in_memory().unwrap();
        let r4 = dict4
            .import_csv_str("matrix,mˈeɪtrɪks,a rectangular array,矩阵\n")
            .unwrap();
        assert_eq!(r4.imported, 1);
        let matrix = dict4.lookup_word("matrix").unwrap();
        assert_eq!(matrix.phonetic, "mˈeɪtrɪks");
        assert_eq!(matrix.definition, "a rectangular array");
        assert_eq!(matrix.translation, "矩阵");
    }

    #[test]
    fn parses_quoted_newlines_and_escaped_quotes() {
        let mut dict = OfflineDict::open_in_memory().unwrap();
        let csv = "word,translation\n\"quote\",\"He said \"\"hello\"\"\nnext line\"\n";
        let report = dict.import_csv_str(csv).unwrap();
        assert_eq!((report.imported, report.skipped, report.total), (1, 0, 1));
        let entry = dict.lookup_word("quote").unwrap();
        assert!(entry.translation.contains("He said \"hello\""));
        assert!(entry.translation.contains('\n'));
        assert!(entry.translation.ends_with("next line"));

        let mut dict2 = OfflineDict::open_in_memory().unwrap();
        dict2
            .import_csv_str("word,translation\nline,第一行\\n第二行\n")
            .unwrap();
        let entry2 = dict2.lookup_word("line").unwrap();
        assert_eq!(entry2.translation, "第一行\n第二行");
    }

    #[test]
    fn lookup_falls_back_through_common_word_forms() {
        let mut dict = OfflineDict::open_in_memory().unwrap();
        let report = dict
            .import_csv_str(concat!(
                "word,phonetic,translation\n",
                "study,,学习\n",
                "box,,盒子\n",
                "house,,房子\n",
                "make,,制作\n",
                "run,,跑\n",
                "stop,,停止\n",
                "happy,,快乐的\n",
                "student,,学生\n",
                "try,,尝试\n",
                "fly,,飞\n",
                "quick,,快的\n"
            ))
            .unwrap();
        assert_eq!(report.imported, 11);

        let cases = [
            ("studies", "study"),
            ("studied", "study"),
            ("boxes", "box"),
            ("houses", "house"),
            ("making", "make"),
            ("running", "run"),
            ("stopped", "stop"),
            ("happily", "happy"),
            ("quickly", "quick"),
            ("student's", "student"),
            ("tried", "try"),
            ("flies", "fly"),
        ];
        for (query, expected) in cases {
            let hit = dict
                .lookup_word(query)
                .unwrap_or_else(|| panic!("expected fallback hit for {query}"));
            assert_eq!(hit.word, expected, "query {query}");
        }
        assert!(dict.lookup_word("nonexistentword").is_none());
        assert!(dict.lookup_word("   ").is_none());
    }

    #[test]
    fn offline_dict_path_is_isolated_from_main_db() {
        // 跨平台：Linux/macOS 没有盘符与反斜杠语义，按当前平台构造真实数据目录再断言
        let main_db = if cfg!(windows) {
            std::path::PathBuf::from(r"C:\Users\demo\AppData\Roaming\NoteForge\noteforge.db")
        } else {
            std::path::PathBuf::from("/home/demo/.local/share/com.noteforge.zhishu/noteforge.db")
        };
        let dict_path = offline_dict_path_for_db(&main_db);
        assert_eq!(dict_path.file_name().unwrap(), OFFLINE_DICT_FILE_NAME);
        assert_eq!(dict_path.parent(), main_db.parent());
        assert_ne!(dict_path, main_db);

        let memory_path = offline_dict_path_for_db(Path::new(":memory:"));
        assert!(memory_path.ends_with(OFFLINE_DICT_FILE_NAME));
        assert_eq!(memory_path.parent(), Some(std::env::temp_dir().as_path()));
    }
}