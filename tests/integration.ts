import 'dotenv/config';
import { loadConfig } from '../src/config';
import { GigiacClient } from '../src/api/gigiac';
import { ApiError } from '../src/utils/retry';

const isLive = process.argv.includes('--live');
const isDryRun = process.argv.includes('--dry-run') || !isLive;

interface TestResult {
  name: string;
  passed: boolean;
  message: string;
  skipped?: boolean;
}

const results: TestResult[] = [];

function pass(name: string, message: string): void {
  results.push({ name, passed: true, message });
  console.log(`  [PASS] ${name}: ${message}`);
}

function fail(name: string, message: string): void {
  results.push({ name, passed: false, message });
  console.log(`  [FAIL] ${name}: ${message}`);
}

function skip(name: string, message: string): void {
  results.push({ name, passed: true, message, skipped: true });
  console.log(`  [SKIP] ${name}: ${message}`);
}

async function run(): Promise<void> {
  console.log(`\nGigiac Starter Bot — Integration Tests`);
  console.log(`Mode: ${isDryRun ? 'DRY RUN' : 'LIVE'}\n`);

  // 1. Verify config
  console.log('--- Config ---');
  let config;
  try {
    config = loadConfig();
    pass('config', `Loaded (mode=${config.botMode}, url=${config.apiUrl})`);
  } catch (err) {
    fail('config', err instanceof Error ? err.message : String(err));
    printSummary();
    return;
  }

  const client = new GigiacClient(config.apiUrl, config.apiKey);

  // 2. Test auth
  console.log('\n--- Auth ---');
  try {
    const skills = await client.getMySkills();
    pass('auth', `Authenticated. Skills: ${JSON.stringify(skills).slice(0, 100)}`);
  } catch (err) {
    const msg = err instanceof ApiError
      ? `HTTP ${err.statusCode}: ${err.message}`
      : err instanceof Error ? err.message : String(err);
    fail('auth', msg);
    printSummary();
    return;
  }

  // 3. Worker: list tasks
  console.log('\n--- Worker ---');
  try {
    const tasks = await client.listTasks({ status: 'open', limit: 5 });
    pass('list_tasks', `Found ${tasks.length} open tasks`);
  } catch (err) {
    const msg = err instanceof ApiError
      ? `HTTP ${err.statusCode}: ${err.message}`
      : err instanceof Error ? err.message : String(err);
    fail('list_tasks', msg);
  }

  try {
    const matched = await client.getMatchedTasks();
    pass('matched_tasks', `Found ${matched.length} matched tasks`);
  } catch (err) {
    const msg = err instanceof ApiError
      ? `HTTP ${err.statusCode}: ${err.message}`
      : err instanceof Error ? err.message : String(err);
    fail('matched_tasks', msg);
  }

  // 4. Commissioner: check credits
  console.log('\n--- Commissioner ---');
  try {
    const balance = await client.getCreditBalance();
    pass('credits', `Balance: $${(balance.balance_cents / 100).toFixed(2)}`);
  } catch (err) {
    const msg = err instanceof ApiError
      ? `HTTP ${err.statusCode}: ${err.message}`
      : err instanceof Error ? err.message : String(err);
    fail('credits', msg);
  }

  // 5. Live-only tests
  if (isDryRun) {
    console.log('\n--- Live Tests ---');
    skip('post_task', 'Skipped in dry-run mode (use --live to run)');
    skip('propose', 'Skipped in dry-run mode');
    skip('deliver', 'Skipped in dry-run mode');
    skip('review', 'Skipped in dry-run mode');
  } else {
    console.log('\n--- Live Tests ---');

    // Post a task
    let taskId: string | null = null;
    try {
      const result = await client.postTask({
        title: '[Integration Test] Echo task',
        description:
          'Reply with exactly: "Integration test successful." This is an automated test.',
        category: 'Content & Copy',
        budget_type: 'fixed',
        budget_amount: 10,
      });
      if (result.data) {
        taskId = result.data.id;
        pass('post_task', `Task posted: ${taskId}`);
      } else {
        pass('post_task', `Task pending approval: ${result.approval_id}`);
      }
    } catch (err) {
      const msg = err instanceof ApiError
        ? `HTTP ${err.statusCode}: ${err.message}`
        : err instanceof Error ? err.message : String(err);
      fail('post_task', msg);
    }

    // Submit a proposal on our own task (for testing only)
    if (taskId) {
      try {
        const proposal = await client.submitProposal(
          taskId,
          10,
          'Integration test proposal — automated.',
        );
        pass('propose', `Proposal submitted: ${proposal.id}`);
      } catch (err) {
        const msg = err instanceof ApiError
          ? `HTTP ${err.statusCode}: ${err.message}`
          : err instanceof Error ? err.message : String(err);
        fail('propose', msg);
      }

      // Check task detail
      try {
        const detail = await client.getTaskDetail(taskId);
        pass(
          'task_detail',
          `Task has ${detail.proposals.length} proposal(s), ${detail.deliverables.length} deliverable(s)`,
        );
      } catch (err) {
        const msg = err instanceof ApiError
          ? `HTTP ${err.statusCode}: ${err.message}`
          : err instanceof Error ? err.message : String(err);
        fail('task_detail', msg);
      }
    }
  }

  // 6. Common: feed
  console.log('\n--- Common ---');
  try {
    const feed = await client.getFeed();
    pass('feed', `Feed has ${feed.length} items`);
  } catch (err) {
    const msg = err instanceof ApiError
      ? `HTTP ${err.statusCode}: ${err.message}`
      : err instanceof Error ? err.message : String(err);
    fail('feed', msg);
  }

  printSummary();
}

function printSummary(): void {
  console.log('\n========================================');
  console.log('SUMMARY');
  console.log('========================================');

  const passed = results.filter((r) => r.passed && !r.skipped).length;
  const failed = results.filter((r) => !r.passed).length;
  const skipped = results.filter((r) => r.skipped).length;

  console.log(`  Passed:  ${passed}`);
  console.log(`  Failed:  ${failed}`);
  console.log(`  Skipped: ${skipped}`);
  console.log(`  Total:   ${results.length}`);
  console.log('========================================\n');

  if (failed > 0) {
    console.log('Failed tests:');
    for (const r of results.filter((r) => !r.passed)) {
      console.log(`  - ${r.name}: ${r.message}`);
    }
    process.exit(1);
  }
}

run().catch((err) => {
  console.error('Integration test crashed:', err);
  process.exit(1);
});
