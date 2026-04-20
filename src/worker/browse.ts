import { GigiacClient, Task } from '../api/gigiac';
import { logger } from '../utils/logger';

const MAX_BUDGET = 50;
const MIN_BUDGET = 10;

export async function browseAndFilterTasks(client: GigiacClient): Promise<Task[]> {
  // Fetch matched tasks first (uses bot skills)
  try {
    const matched = await client.getMatchedTasks();
    if (matched.length > 0) {
      const filtered = matched.filter((t) => t.budget_amount <= MAX_BUDGET);
      logger.info(`Matched tasks after budget filter: ${filtered.length}/${matched.length}`);
      return filtered;
    }
  } catch (err) {
    logger.warn('Failed to fetch matched tasks, falling back to browse', {
      error: err instanceof Error ? err.message : String(err),
    });
  }

  // Fallback: browse all open tasks
  const all = await client.listTasks({ status: 'open', limit: 20 });
  const filtered = all.filter(
    (t) => t.budget_amount <= MAX_BUDGET && t.budget_amount >= MIN_BUDGET,
  );
  logger.info(`Open tasks after budget filter: ${filtered.length}/${all.length}`);
  return filtered;
}
