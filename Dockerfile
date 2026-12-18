# This will build the necessary webgme stack needed for plugin execution (including the JavaBIP engine, which needs Java 8).
#
# 1. Copy this file to the root of your webgme repository (a clean copy, no node_modules, blobstorage etc.)
# 2. Build the image (tag should match the one in config.deployment.js image).
#     $ docker build -t webgme-docker-worker:0.1.1 .

FROM eclipse-temurin:8-jdk

ARG NODE_VERSION=24.24.0
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates curl git xz-utils \
    && rm -rf /var/lib/apt/lists/* \
    && curl -fsSL https://nodejs.org/dist/v${NODE_VERSION}/node-v${NODE_VERSION}-linux-x64.tar.xz | tar -xJ -C /usr/local --strip-components=1

WORKDIR /usr/app

# copy app source
COPY . /usr/app/

# Install the node-modules (bower runs as the postinstall script; it needs git).
RUN npm ci --no-audit --no-fund

RUN cp /usr/app/node_modules/webgme-docker-worker-manager/dockerworker.js /usr/app/dockerworker.js
