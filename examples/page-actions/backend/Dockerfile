FROM python:3.12-slim
WORKDIR /app

# Install the local host package (build context is the bsquare/ monorepo root).
# pydantic-ai<2: 2.x removed Agent.to_ag_ui (used by mount_agent_app) and the google-gla: model prefix.
# starlette<1.0: pydantic-ai's AGUIApp still uses Starlette's on_startup kwarg.
COPY packages/host /app/packages/host
RUN pip install --no-cache-dir /app/packages/host "pydantic-ai<2" "uvicorn[standard]" "starlette<1.0"

COPY examples/page-actions/backend /app/backend
WORKDIR /app/backend
CMD ["uvicorn", "app:app", "--host", "0.0.0.0", "--port", "8000", "--proxy-headers", "--forwarded-allow-ips", "*"]
