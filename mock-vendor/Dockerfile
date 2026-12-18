# syntax=docker/dockerfile:1
# Mock vendor API (T15). No dependencies and no build step: Node 24 runs the TypeScript sources
# directly with its built-in type stripping.
FROM node:24-alpine
ENV NODE_ENV=production \
    MOCK_VENDOR_PORT=4000
WORKDIR /app
COPY --chown=node:node package.json ./
COPY --chown=node:node src ./src
USER node
EXPOSE 4000
HEALTHCHECK --interval=10s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -qO- "http://127.0.0.1:${MOCK_VENDOR_PORT}/health" > /dev/null || exit 1
# mock-vendor.ts has no "type" in package.json so ts-jest can load it from tests as CommonJS;
# Node detects its ESM syntax at runtime, which is expected here.
CMD ["node", "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", "src/main.mts"]
