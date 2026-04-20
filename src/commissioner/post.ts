import { GigiacClient, PostTaskResult } from '../api/gigiac';
import { logger } from '../utils/logger';

const MIN_BALANCE_CENTS = 1500; // Need at least $15 (task + platform fee)

export interface TaskTemplate {
  title: string;
  description: string;
  category: string;
  budget_type: 'fixed' | 'hourly';
  budget_amount: number;
}

const DEFAULT_TASK: TaskTemplate = {
  title: 'Summarize this article in 3 bullet points',
  description:
    'Read the following article and provide a concise 3-bullet summary capturing the key points, main argument, and any actionable takeaways. Each bullet should be 1-2 sentences.\n\nArticle: [Paste article text here or provide URL]',
  category: 'Content & Copy',
  budget_type: 'fixed',
  budget_amount: 10,
};

export async function postTask(
  client: GigiacClient,
  template?: TaskTemplate,
): Promise<PostTaskResult | null> {
  // Check credit balance first
  try {
    const balance = await client.getCreditBalance();
    logger.info(`Credit balance: $${(balance.balance_cents / 100).toFixed(2)}`);

    if (balance.balance_cents < MIN_BALANCE_CENTS) {
      logger.warn(
        `Insufficient credits ($${(balance.balance_cents / 100).toFixed(2)}). Need at least $${(MIN_BALANCE_CENTS / 100).toFixed(2)} to post a task.`,
      );
      return null;
    }
  } catch (err) {
    logger.error('Failed to check credit balance', {
      error: err instanceof Error ? err.message : String(err),
    });
    return null;
  }

  const task = template || DEFAULT_TASK;

  try {
    const result = await client.postTask({
      title: task.title,
      description: task.description,
      category: task.category,
      budget_type: task.budget_type,
      budget_amount: task.budget_amount,
    });

    if (result.data) {
      logger.info(`Task posted successfully: "${task.title}"`, {
        taskId: result.data.id,
        budget: task.budget_amount,
      });
    } else if (result.status === 'pending_approval') {
      logger.info('Task posted but pending approval', {
        approvalId: result.approval_id,
      });
    }

    return result;
  } catch (err) {
    logger.error(`Failed to post task: "${task.title}"`, {
      error: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
}
