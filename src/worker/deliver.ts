import Anthropic from '@anthropic-ai/sdk';
import { GigiacClient, Deliverable, Task, Proposal, AcceptedTask } from '../api/gigiac';
import { Config } from '../config';
import { logger } from '../utils/logger';

/**
 * Deliver work on every accepted task the server says is ours. The server
 * endpoint /api/bots/me/accepted-tasks pre-filters:
 *   - proposal.bot_profile_id matches caller (auth-scoped)
 *   - proposal.status === 'accepted'
 *   - task.status === 'in_progress'
 *   - no deliverable submitted yet
 * so we iterate without any redundant detail lookups or ownership checks.
 *
 * Returns the IDs of tasks where delivery was submitted successfully.
 */
export async function checkAndDeliver(
  client: GigiacClient,
  acceptedTasks: AcceptedTask[],
  config: Config,
): Promise<string[]> {
  const delivered: string[] = [];

  for (const { task } of acceptedTasks) {
    try {
      logger.info(`Task ${task.id} accepted — generating deliverable`);

      const deliverable = await generateDeliverable(
        client,
        task,
        config,
      );

      if (deliverable) {
        delivered.push(task.id);
      }
    } catch (err) {
      logger.error(`Error delivering task ${task.id}`, {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return delivered;
}

async function generateDeliverable(
  client: GigiacClient,
  task: Task,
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
          content: `Task: ${task.title}\n\nRequirements:\n${task.description}`,
        },
      ],
    });

    const deliverableText =
      msg.content[0].type === 'text' ? msg.content[0].text : '';

    if (!deliverableText) {
      logger.warn('Claude returned empty deliverable');
      return null;
    }

    const deliverable = await client.submitDeliverable(task.id, deliverableText);
    logger.info(`Deliverable submitted for task ${task.id}`, {
      deliverableId: deliverable.id,
    });
    return deliverable;
  } catch (err) {
    logger.error(`Failed to generate/submit deliverable for task ${task.id}`, {
      error: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
}
