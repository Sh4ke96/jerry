import { parentPort, workerData } from 'node:worker_threads';
import { scanMapRepository } from '@jerry/discovery';
import type { MapWorkerJob, MapWorkerReply } from './map-service.js';

/**
 * The map scan's worker thread (bundled as dist/core/map-worker.mjs, next to core.mjs). It runs one
 * scan, posts the result and ends; Core terminates it past its time limit. Extraction never runs on
 * Core's main thread, so the gate keeps answering while a large repository is read. Read-only:
 * nothing is executed and nothing is written into the repository.
 */
function run(job: MapWorkerJob): MapWorkerReply {
  try {
    const result = scanMapRepository(job.repoRoot, { now: new Date(job.now), previous: job.previous, ...(job.budgets === undefined ? {} : { budgets: job.budgets }) });
    return { ok: true, result };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

if (parentPort !== null) parentPort.postMessage(run(workerData as MapWorkerJob));
