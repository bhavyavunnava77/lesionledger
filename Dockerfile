# The public copy of LesionLedger: the web app and its display files, nothing else.
#
# What goes in is an allow-list (.dockerignore): source, the display files, and the result
# records the pages read. No .env file, no key, no scripts, no raw data. LESIONLEDGER_PUBLIC=1
# also switches off, in code, everything that sends or keeps: the hackathon-server key, saved
# corrections, and the AWS connection. Claude is not connected on this copy (no key), so the
# two Claude steps say so and the rule-based checks still work.
#
# Built on AWS by CodeBuild (scripts/aws/site/buildspec.yml); see scripts/aws/deploy_site.sh.
FROM public.ecr.aws/docker/library/node:24-bookworm-slim
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1 LESIONLEDGER_PUBLIC=1
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build && chown -R node:node .next
ENV NODE_ENV=production PORT=3000 HOSTNAME=0.0.0.0
USER node
EXPOSE 3000
CMD ["node_modules/.bin/next", "start"]
