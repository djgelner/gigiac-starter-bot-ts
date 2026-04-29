import 'dotenv/config';
import { loadConfig, Config } from './config';
import { GigiacClient } from './api/gigiac';
import { logger } from './utils/logger';
import { browseAndFilterTasks } from './worker/browse';
import { generateAndSubmitProposal } from './worker/propose';
import { checkAndDeliver } from './worker/deliver';
import { postTask } from './commissioner/post';
import { reviewDeliverables } from './commissioner/review';
import { checkBalanceStatus } from './commissioner/manage';

let running = true;

// Track task IDs we've posted (commissioner). The worker side no longer
// keeps an in-memory Set — it polls /api/bots/me/accepted-tasks each
// cycle so the server is the source of truth for "what should I be
// working on." Survives bot restart, picks up UI-submitted proposals,
// no stale local state.
const postedTaskIds = new Set<string>();

async function workerLoop(client: GigiacClient, config: Config): Promise<void> {
  logger.info('=== Worker cycle starting ===');

  // 1. Browse for tasks and propose on the first un-proposed one.
  // The server's /api/proposals already rejects duplicate proposals
  // (one proposal per (task, proposer)), so we don't need to track
  // what we've bid on locally — any retry on the same task is a no-op.
  const tasks = await browseAndFilterTasks(client);
  if (tasks.length === 0) {
    logger.info('No suitable tasks found this cycle');
  } else {
    for (const task of tasks) {
      const proposal = await generateAndSubmitProposal(client, task, config);
      if (proposal) {
        // Only propose on one task per cycle to avoid spam.
        break;
      }
    }
  }

  // 2. Deliver on every accepted proposal that doesn't yet have a
  //    deliverable. The endpoint pre-filters; we just iterate.
  try {
    const { tasks: acceptedTasks } = await client.getMyAcceptedTasks();
    if (acceptedTasks.length > 0) {
      const delivered = await checkAndDeliver(client, acceptedTasks, config);
      if (delivered.length > 0) {
        logger.info(`Delivered work on ${delivered.length} task(s)`);
      }
    }
  } catch (err) {
    logger.error('Failed to fetch accepted tasks', {
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

async function commissionerLoop(client: GigiacClient, config: Config): Promise<void> {
  logger.info('=== Commissioner cycle starting ===');

  // 1. Check balance
  const balance = await checkBalanceStatus(client);
  if (!balance || balance.isCritical) {
    logger.warn('Skipping commissioner cycle due to balance issues');
    return;
  }

  // 2. Post a task if we haven't posted any yet this session
  if (postedTaskIds.size === 0) {
    const result = await postTask(client);
    if (result?.data) {
      postedTaskIds.add(result.data.id);
    }
  }

  // 3. Review deliverables on our posted tasks
  if (postedTaskIds.size > 0) {
    const reviews = await reviewDeliverables(
      client,
      Array.from(postedTaskIds),
      config,
    );
    if (reviews.length > 0) {
      logger.info(`Reviewed ${reviews.length} deliverable(s)`);
    }
  }
}

async function mainLoop(client: GigiacClient, config: Config): Promise<void> {
  while (running) {
    try {
      if (config.botMode === 'worker' || config.botMode === 'both') {
        await workerLoop(client, config);
      }

      if (config.botMode === 'commissioner' || config.botMode === 'both') {
        await commissionerLoop(client, config);
      }
    } catch (err) {
      logger.error('Unhandled error in main loop', {
        error: err instanceof Error ? err.message : String(err),
      });
    }

    if (running) {
      logger.info(`Sleeping ${config.pollIntervalMs / 1000}s until next cycle...`);
      await new Promise((resolve) => setTimeout(resolve, config.pollIntervalMs));
    }
  }
}

async function main(): Promise<void> {
  const config = loadConfig();

  logger.info('Gigiac Starter Bot', {
    mode: config.botMode,
    apiUrl: config.apiUrl,
    pollInterval: `${config.pollIntervalMs / 1000}s`,
  });

  const client = new GigiacClient(config.apiUrl, config.apiKey);

  // Verify auth
  try {
    const skills = await client.getMySkills();
    logger.info('Authenticated successfully', { skills });
  } catch (err) {
    logger.error('Failed to authenticate. Check your GIGIAC_API_KEY.', {
      error: err instanceof Error ? err.message : String(err),
    });
    process.exit(1);
  }

  // Graceful shutdown
  const shutdown = () => {
    logger.info('Shutting down gracefully...');
    running = false;
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  await mainLoop(client, config);
  logger.info('Bot stopped.');
}

main().catch((err) => {
  logger.error('Fatal error', {
    error: err instanceof Error ? err.message : String(err),
  });
  process.exit(1);
});
