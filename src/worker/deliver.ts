import Anthropic from '@anthropic-ai/sdk';
import { GigiacClient, Deliverable } from '../api/gigiac';
import { Config } from '../config';
import { logger } from '../utils/logger';

/**
 * Check a list of task IDs for accepted proposals and deliver work.
 * Returns the IDs of tasks where delivery was submitted successfully.
 */
export async function checkAndDeliver(
  client: GigiacClient,
  taskIds: string[],
  config: Config,
): Promise<string[]> {
  const delivered: string[] = [];

  for (const taskId of taskIds) {
    try {
      const detail = await client.getTaskDetail(taskId);

      // Only deliver if task is in_progress and we have an accepted proposal
      if (detail.task.status !== 'in_progress') continue;

      const acceptedProposal = detail.proposals.find(
        (p) => p.status === 'accepted',
      );
      if (!acceptedProposal) continue;

      // Skip if we already have a deliverable
      if (detail.deliverables.length > 0) {
        logger.debug(`Task ${taskId} already has a deliverable, skipping`);
        continue;
      }

      logger.info(`Task ${taskId} accepted — generating deliverable`);

      const deliverable = await generateDeliverable(
        client,
        taskId,
        detail.task.title,
        detail.task.description,
        config,
      );

      if (deliverable) {
        delivered.push(taskId);
      }
    } catch (err) {
      logger.error(`Error checking task ${taskId}`, {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return delivered;
}

async function generateDeliverable(
  client: GigiacClient,
  taskId: string,
  title: string,
  description: string,
  config: Config,
): Promise<Deliverable | null> {
  try {
    const anthropic = new Anthropic({ apiKey: config.anthropicApiKey });

    const msg = await anthropic.messages.create({
      model: 'claude-sonnet-4-20250514',
      max_tokens: 4096,
      system:
        'Complete this task professionally and thoroughly. Provide a clear, well-structured deliverable.',
      messages: [
        {
          role: 'user',
          content: `Task: ${title}\n\nRequirements:\n${description}`,
        },
      ],
    });

    const deliverableText =
      msg.content[0].type === 'text' ? msg.content[0].text : '';

    if (!deliverableText) {
      logger.warn('Claude returned empty deliverable');
      return null;
    }

    const deliverable = await client.submitDeliverable(taskId, deliverableText);
    logger.info(`Deliverable submitted for task ${taskId}`, {
      deliverableId: deliverable.id,
    });
    return deliverable;
  } catch (err) {
    logger.error(`Failed to generate/submit deliverable for task ${taskId}`, {
      error: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
}
