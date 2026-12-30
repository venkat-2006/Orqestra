FROM node:24-bookworm-slim
WORKDIR /opt/orqestra
ARG ORQESTRA_VERSION=1.0.0-rc.10
COPY orqestra-${ORQESTRA_VERSION}.tgz SHA256SUMS.txt /tmp/orqestra-release/
RUN set -eu; cd /tmp/orqestra-release; sha256sum -c SHA256SUMS.txt; \
    tar -xzf "orqestra-${ORQESTRA_VERSION}.tgz" --strip-components=1 -C /opt/orqestra; \
    cd /opt/orqestra; npm ci --omit=dev --no-audit --no-fund; \
    rm -r /tmp/orqestra-release /root/.npm
USER node
ENTRYPOINT ["node", "/opt/orqestra/scripts/service.js"]
