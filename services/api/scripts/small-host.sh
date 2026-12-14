#!/usr/bin/env bash
# Runs the built image as Render's free plan does (D37): 512 MB and 0.1 CPU, API and worker in one process.
# Then makes a PDF with Chromium in the same container, and shows the time and memory it took. Needs Docker.
set -euo pipefail
docker compose up -d --wait
trap 'docker logs small-host 2>&1 | tail -20; docker rm -f small-host >/dev/null' EXIT
docker run -d --name small-host --network host --memory 512m --memory-swap 512m --cpus 0.1 \
  -e NODE_ENV=production -e NODE_OPTIONS=--max-old-space-size=256 -e PORT=8085 \
  -e RENDER_EXTERNAL_URL=https://small-host.test -e FIREBASE_PROJECT_ID=demo-invoicepal \
  -e MONGODB_URI='mongodb://localhost:27017/small-host?replicaSet=rs0' -e REDIS_URL=redis://localhost:6379 \
  -e S3_ENDPOINT=https://s3.small-host.test -e S3_REGION=none -e S3_ACCESS_KEY_ID=none \
  -e S3_SECRET_ACCESS_KEY=none -e S3_BUCKET=none \
  invoicepal-api:ci node dist/all.js
start=$SECONDS
until docker logs small-host 2>&1 | grep -q 'worker ready' && curl -sf http://localhost:8085/v1/health; do
  [ "$(docker inspect -f '{{.State.Running}}' small-host)" = true ] && [ $((SECONDS - start)) -lt 240 ] || exit 1
  sleep 2
done
echo; echo "ready after $((SECONDS - start)) s"
start=$SECONDS
# In a second Node process, so this needs more memory than the worker itself.
docker exec small-host node --input-type=module -e "
  import { createPdfMaker } from './dist/worker/pdf.js';
  const maker = createPdfMaker(process.env.CHROME_PATH, { noSandbox: true });
  const pdf = await maker.make('<h1>Bill</h1>'.repeat(40));
  await maker.close();
  if (Buffer.from(pdf.slice(0, 5)).toString() !== '%PDF-') throw new Error('not a PDF');
  console.log('PDF of', pdf.length, 'bytes');
"
echo "PDF after $((SECONDS - start)) s"
docker exec small-host sh -c 'echo "most memory used: $(($(cat /sys/fs/cgroup/memory.peak) / 1048576)) MB"; cat /sys/fs/cgroup/memory.events'
curl -sf http://localhost:8085/v1/health >/dev/null
