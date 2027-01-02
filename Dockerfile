FROM node:24-bookworm-slim AS source
WORKDIR /source
COPY .gitignore .gitattributes .dockerignore Dockerfile compose.yaml CONTRIBUTING.md LICENSE README.md README.en.md CODE_OF_CONDUCT.md SECURITY.md package.json ./
COPY .github/workflows/verify.yml .github/workflows/verify.yml
COPY .github/workflows/browser.yml .github/workflows/browser.yml
COPY .github/workflows/release.yml .github/workflows/release.yml
COPY .github/dependabot.yml .github/dependabot.yml
COPY .github/ISSUE_TEMPLATE/ .github/ISSUE_TEMPLATE/
COPY .github/PULL_REQUEST_TEMPLATE.md .github/PULL_REQUEST_TEMPLATE.md
COPY docs/ docs/
COPY packaging/ packaging/
COPY drizzle/ drizzle/
COPY public/ public/
COPY scripts/ scripts/
COPY server/ server/
COPY src/ src/
COPY tests/ tests/
RUN node scripts/release.mjs

FROM node:24-bookworm-slim
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000 DATABASE_PATH=/var/lib/rendeloom/main.sqlite
WORKDIR /app
COPY --from=source --chown=root:root /source/package.json /source/LICENSE ./
COPY --from=source --chown=root:root /source/docs/SECURITY.md /source/docs/password-list-license.txt docs/
COPY --from=source --chown=root:root /source/public/ public/
COPY --from=source --chown=root:root /source/drizzle/ drizzle/
COPY --from=source --chown=root:root /source/server/ server/
COPY --from=source --chown=root:root /source/src/ src/
COPY --from=source --chown=root:root /source/scripts/backup.mjs /source/scripts/maintenance.mjs /source/scripts/upgrade-preflight.mjs scripts/
RUN mkdir -p /var/lib/rendeloom && chown node:node /var/lib/rendeloom && chmod 0700 /var/lib/rendeloom
USER node
EXPOSE 3000
VOLUME /var/lib/rendeloom
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node","server/start.mjs"]
