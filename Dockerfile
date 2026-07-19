FROM denoland/deno:alpine-2.6.0

WORKDIR /app

COPY deno.json deno.lock ./
COPY main.ts ./
COPY lib ./lib

RUN deno cache main.ts \
  && mkdir -p /data \
  && chown -R deno:deno /data

ENV KV_PATH=/data/vlm.sqlite3

EXPOSE 8000

USER deno

CMD ["run", "--allow-net", "--allow-env", "--allow-read=/app,/data", "--allow-write=/data", "--unstable-kv", "main.ts"]
