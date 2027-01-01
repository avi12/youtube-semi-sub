import { createSerialQueue } from "@/lib/state/serial-queue";

/**
 * Takes turns on the local model on disk: deleting it, starting its download, and reading whether it is there, which
 * would otherwise still find the bytes of one being deleted. A step never waits for a classification pass: a pass
 * waits for its turn in here
 */
export const enqueueModelStep = createSerialQueue();
