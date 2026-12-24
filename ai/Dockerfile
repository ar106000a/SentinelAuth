# SentinelAuth AI risk engine (FastAPI + XGBoost), served on :8000.
# The model is trained during the build (deterministic seed), so the image
# always ships the model that matches this source.
FROM python:3.13-slim

ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
# XGBoost needs the OpenMP runtime.
RUN apt-get update && apt-get install -y --no-install-recommends libgomp1 \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY requirements.txt .
# Same pinned versions, but the CPU-only XGBoost build: the default Linux
# wheel pulls in ~340 MB of NVIDIA GPU libraries this service never uses.
RUN grep -v '^xgboost==' requirements.txt > /tmp/requirements.txt \
 && pip install --no-cache-dir -r /tmp/requirements.txt \
 && pip install --no-cache-dir "xgboost-cpu==$(sed -n 's/^xgboost==//p' requirements.txt)"

COPY . .
RUN python model/train.py && python -m pytest -q tests

# Serve as an unprivileged user; the model and code stay read-only to it.
RUN useradd --system --uid 10001 --no-create-home app
USER app

EXPOSE 8000
# Every second at first: the API waits for the first yes.
HEALTHCHECK --interval=15s --timeout=3s --retries=5 --start-period=60s --start-interval=1s \
  CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/health')"
CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8000"]
