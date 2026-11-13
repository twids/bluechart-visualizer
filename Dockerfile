FROM rust:1-bookworm AS build
WORKDIR /build
COPY Cargo.toml Cargo.lock ./
COPY src ./src
COPY web ./web
RUN --mount=type=cache,id=bluechart-rust-registry,target=/usr/local/cargo/registry \
    --mount=type=cache,id=bluechart-rust-target,target=/build/target \
    cargo test --release --locked -j 2 && cargo build --release --locked -j 2 && cp target/release/bluechart /build/bluechart

FROM debian:bookworm-slim
WORKDIR /app
COPY --from=build /build/bluechart /usr/local/bin/bluechart
COPY LICENSE THIRD_PARTY.md ./
USER 10001:10001
EXPOSE 8765
ENTRYPOINT ["bluechart"]
CMD ["serve", "--bind", "0.0.0.0", "--chart", "/charts/chart.img", "--charts-dir", "/charts", "--cache-dir", "/cache", "--overview", "/cache/overview.sqlite3"]
