ARG OPENCLAW_IMAGE=ghcr.io/openclaw/openclaw:2026.12.21-amd64@sha256:ee0992ff501448418bb35d640ce0028d98591f25acf23c30618189e81538fd38
FROM ${OPENCLAW_IMAGE}

USER root
WORKDIR /app

COPY --chown=node:node package.json /app/bridge/package.json
COPY --chown=node:node src/ /app/bridge/src/
COPY --chown=node:node scripts/start-bridge.mjs /app/bridge/scripts/start-bridge.mjs
COPY --chown=node:node scripts/start-stack.mjs /app/bridge/scripts/start-stack.mjs

RUN install -d -m 0700 -o node -g node /data/openclaw /data/workspace /data/auth-profile-secrets /data/bridge

ENV OPENCLAW_STATE_DIR=/data/openclaw
ENV OPENCLAW_WORKSPACE_DIR=/data/workspace
ENV OPENCLAW_AUTH_PROFILE_SECRET_DIR=/data/auth-profile-secrets
ENV OPENCLAW_GATEWAY_PORT=18789
ENV BRIDGE_STATE_DIR=/data/bridge

EXPOSE 8080

USER node
CMD ["node", "/app/bridge/scripts/start-stack.mjs"]