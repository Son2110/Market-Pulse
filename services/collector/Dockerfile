FROM python:3.12-slim AS builder

WORKDIR /workspace
RUN python -m venv /opt/venv
COPY requirements-dev.txt ./
RUN /opt/venv/bin/pip install --no-cache-dir -r requirements-dev.txt

FROM python:3.12-slim AS runtime

WORKDIR /workspace
RUN useradd --create-home --uid 10001 collector
COPY --from=builder /opt/venv /opt/venv
COPY scripts scripts
COPY packages/schemas packages/schemas
COPY fixtures/market fixtures/market
COPY services/collector/collector services/collector/collector

ENV PATH="/opt/venv/bin:$PATH"
ENV PYTHONPATH=/workspace:/workspace/services/collector
USER collector
ENTRYPOINT ["python", "-m", "collector.cli"]
