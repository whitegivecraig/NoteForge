# NoteForge Headless MCP + Optional Sync Hub (zero GTK/WebKit dependencies)
FROM rust:1.89-slim-bookworm AS builder

WORKDIR /src

# Copy manifests first for better Docker layer caching
COPY src-tauri/Cargo.toml src-tauri/Cargo.lock src-tauri/build.rs src-tauri/tauri.android.conf.json ./src-tauri/
COPY src-tauri/migrations ./src-tauri/migrations
COPY src-tauri/src ./src-tauri/src

RUN cargo build \
    --manifest-path src-tauri/Cargo.toml \
    --release \
    --locked \
    --no-default-features \
    --bin noteforge-mcp

FROM debian:bookworm-slim AS runtime

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --system --create-home --home-dir /data --shell /usr/sbin/nologin noteforge

COPY --from=builder /src/src-tauri/target/release/noteforge-mcp /usr/local/bin/noteforge-mcp
# Handle workspace/manifest target dir layout
RUN chmod +x /usr/local/bin/noteforge-mcp

ENV NOTEFORGE_DATA_DIR=/data \
    NOTEFORGE_MCP_BIND=0.0.0.0 \
    NOTEFORGE_MCP_PORT=8766 \
    NOTEFORGE_SYNC_BIND=0.0.0.0

VOLUME ["/data"]
EXPOSE 8766 8765

USER noteforge
WORKDIR /data

# Pass --sync via docker-compose command or set NOTEFORGE_SYNC_PORT=8765 to enable built-in Sync Hub.
ENTRYPOINT ["/usr/local/bin/noteforge-mcp"]
CMD ["--http"]
