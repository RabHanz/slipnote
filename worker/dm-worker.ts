import { startWorkerProcess } from "@/lib/queue/worker-process";
import { LOG } from "@/lib/queue/dm-worker/shared";

const running = startWorkerProcess();

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    console.log(`${LOG} ${signal} received, closing worker`);
    void running.stop().then(() => process.exit(0));
  });
}
