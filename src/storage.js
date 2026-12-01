import { mkdirSync } from "node:fs";

/** Files on the local disk (development and tests). Completed in Task 5. */
export class LocalStorage {
  constructor(root) { this.root = root; mkdirSync(root, { recursive: true }); }
}
