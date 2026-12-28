use serde::{Serialize, Serializer};

/// Unified error type for all Tauri commands.
///
/// It serializes to a plain string so the frontend can display the message
/// directly (`invoke(...)` rejects with that string).
#[derive(Debug, thiserror::Error)]
pub enum AppError {
    #[error("数据库错误：{0}")]
    Sqlite(#[from] rusqlite::Error),

    #[error("文件系统错误：{0}")]
    Io(#[from] std::io::Error),

    #[error("参数无效：{0}")]
    Validation(String),

    #[error("未找到：{0}")]
    NotFound(String),

    #[error("数据库连接暂时不可用，请重试")]
    Lock,

    #[error("数据库迁移失败：{0}")]
    Migration(String),
}

impl Serialize for AppError {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: Serializer,
    {
        serializer.serialize_str(&self.to_string())
    }
}

pub type AppResult<T> = Result<T, AppError>;
