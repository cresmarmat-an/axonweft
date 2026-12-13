use serde::Serialize;
use thiserror::Error;

#[derive(Debug, Error)]
pub enum AxonError {
    #[error("I/O error: {0}")]
    Io(#[from] std::io::Error),

    #[error("Serialization error: {0}")]
    Serialization(#[from] serde_json::Error),

    #[error("Path escapes workspace root: {0}")]
    PathEscape(String),

    #[error("Workspace is not trusted: {0}")]
    UntrustedWorkspace(String),

    #[error("Another mutating run is already active in this workspace: {0}")]
    RunLocked(String),

    #[error("Provider unavailable: {0}")]
    ProviderUnavailable(String),

    #[error("Process execution failed: {0}")]
    ProcessFailed(String),

    #[error("Operation canceled")]
    Canceled,

    #[error("Not found: {0}")]
    NotFound(String),

    #[error("Invalid input: {0}")]
    InvalidInput(String),

    #[error("Credential vault error: {0}")]
    Keyring(String),

    #[error("HTTP request failed: {0}")]
    Http(String),
}

#[derive(Serialize)]
struct SerializedError {
    code: &'static str,
    message: String,
}

impl AxonError {
    pub fn code(&self) -> &'static str {
        match self {
            Self::Io(_) => "IO_ERROR",
            Self::Serialization(_) => "SERIALIZATION_ERROR",
            Self::PathEscape(_) => "PATH_ESCAPE",
            Self::UntrustedWorkspace(_) => "UNTRUSTED_WORKSPACE",
            Self::RunLocked(_) => "RUN_LOCKED",
            Self::ProviderUnavailable(_) => "PROVIDER_UNAVAILABLE",
            Self::ProcessFailed(_) => "PROCESS_FAILED",
            Self::Canceled => "CANCELED",
            Self::NotFound(_) => "NOT_FOUND",
            Self::InvalidInput(_) => "INVALID_INPUT",
            Self::Keyring(_) => "KEYRING_ERROR",
            Self::Http(_) => "HTTP_ERROR",
        }
    }
}

impl Serialize for AxonError {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: serde::Serializer,
    {
        let payload = SerializedError {
            code: self.code(),
            message: self.to_string(),
        };
        payload.serialize(serializer)
    }
}

pub type AxonResult<T> = Result<T, AxonError>;
