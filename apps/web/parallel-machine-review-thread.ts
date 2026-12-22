import { parentPort, workerData } from "node:worker_threads"
import { calculateParallelMachineReview } from "@workspace/db/parallel-machine-planning"
import type { ParallelMachineReviewRequest } from "./parallel-machine-review"

const { candidate, source } = workerData as ParallelMachineReviewRequest
parentPort?.postMessage(calculateParallelMachineReview(source, candidate))
