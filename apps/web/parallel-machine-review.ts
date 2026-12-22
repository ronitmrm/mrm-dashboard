import { Worker } from "node:worker_threads"
import {
  calculateParallelMachineReview,
  type CalculateParallelMachineReview,
  type ParallelMachineReview,
} from "@workspace/db/parallel-machine-planning"

type ReviewArguments = Parameters<CalculateParallelMachineReview>
export type ParallelMachineReviewRequest = {
  source: ReviewArguments[0]
  candidate: ReviewArguments[1]
}

// Replanning a floor takes seconds; on the request thread it would hold up
// every other user of the app.
// Both files sit in the app root because Next 16.2 looks for thread files there,
// not next to the file that starts them.
export const reviewParallelMachineInThread: CalculateParallelMachineReview = (
  source,
  candidate
) => {
  // The dev server (webpack) cannot load bundled threads.
  // eslint-disable-next-line turbo/no-undeclared-env-vars -- set by Next itself
  if (process.env.NODE_ENV === "development")
    return calculateParallelMachineReview(source, candidate)
  return new Promise<ParallelMachineReview>((resolve, reject) => {
    const thread = new Worker(
      new URL("./parallel-machine-review-thread.ts", import.meta.url),
      {
        workerData: {
          source,
          candidate,
        } satisfies ParallelMachineReviewRequest,
      }
    )
    thread.once("message", resolve)
    thread.once("error", reject)
    thread.once("exit", () =>
      reject(new Error("The parallel machine review stopped before finishing."))
    )
  })
}
