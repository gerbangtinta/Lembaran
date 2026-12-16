let counter = 0;

/** A fresh generated id for an editor-created paragraph, table, picture or section break. */
export function newNodeId(prefix: string): string {
  counter += 1;
  return `gen-${prefix}-${Date.now().toString(36)}-${counter}`;
}
