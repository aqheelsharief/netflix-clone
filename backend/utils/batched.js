// Wraps a cursor so rows can be enriched in batches (one extra query per batch, never one per row).
export const batched = (cursor, enrich, size = 500) => ({
  async *[Symbol.asyncIterator]() {
    let batch = [];
    for await (const doc of cursor) {
      batch.push(doc);
      if (batch.length < size) continue;
      yield* await enrich(batch);
      batch = [];
    }
    if (batch.length) yield* await enrich(batch);
  },
  close: () => cursor.close?.(),
});
