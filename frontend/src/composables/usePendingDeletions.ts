import { shallowRef } from "vue";

export function usePendingDeletions() {
  const pendingIds = shallowRef<ReadonlySet<string>>(new Set());
  const pendingCounts = new Map<string, number>();
  let generation = 0;

  function clear() {
    generation += 1;
    pendingCounts.clear();
    pendingIds.value = new Set();
  }

  async function run<T>(
    id: string,
    operation: () => Promise<T>,
    isCurrent: () => boolean = () => true,
  ): Promise<T> {
    const operationGeneration = generation;
    pendingCounts.set(id, (pendingCounts.get(id) ?? 0) + 1);
    pendingIds.value = new Set(pendingIds.value).add(id);

    try {
      return await operation();
    } finally {
      if (operationGeneration === generation && isCurrent()) {
        const remainingCount = (pendingCounts.get(id) ?? 1) - 1;
        if (remainingCount > 0) {
          pendingCounts.set(id, remainingCount);
        } else {
          pendingCounts.delete(id);
          const remainingIds = new Set(pendingIds.value);
          remainingIds.delete(id);
          pendingIds.value = remainingIds;
        }
      }
    }
  }

  return { pendingIds, clear, run };
}
