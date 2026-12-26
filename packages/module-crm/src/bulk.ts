/**
 * How many contacts of one bulk request are written at the same time. Each
 * contact still makes its own requests, so this caps the load that one bulk
 * action can put on the shared database API.
 */
export const CRM_BULK_CONCURRENCY = 5;

/** Runs `task` for every item, at most `CRM_BULK_CONCURRENCY` at once, and returns results in item order. */
export async function mapCrmBulk<Item, Result>(
  items: readonly Item[],
  task: (item: Item) => Promise<Result>,
): Promise<Result[]> {
  const results = new Array<Result>(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const index = next++;
      results[index] = await task(items[index]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(CRM_BULK_CONCURRENCY, items.length) }, worker));
  return results;
}
