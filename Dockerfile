FROM python:3.12-slim-bookworm

WORKDIR /app
ENV PYTHONUNBUFFERED=1
RUN pip install --no-cache-dir websockets==15.0.1

COPY --chown=65534:65534 server.py smbserver.py container-entrypoint.py ./
COPY --chown=65534:65534 novnc/ ./novnc/

USER 65534:65534
EXPOSE 8080 6080
ENTRYPOINT ["python", "container-entrypoint.py"]
