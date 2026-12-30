import 'dotenv/config';
import { createDatabasePool } from '../db/pool.js';
import { createPostsInternalClient } from '../services/postsInternalClient.js';
import { createPostSyncService } from '../services/postSyncService.js';
import { generateEmbedding } from '../services/embeddingService.js';

let pool;

try {
  pool = createDatabasePool();

  const postsClient = createPostsInternalClient();
  const syncService = createPostSyncService({
    pool,
    postsClient,
    embeddingGenerator: generateEmbedding,
  });

  const report = await syncService.synchronize();

  console.log('GS-AI-004 synchronization report:');
  console.log(JSON.stringify(report, null, 2));

  if (report.status !== 'completed' || report.failed > 0) {
    process.exitCode = 1;
  }
} catch (error) {
  console.error('Post synchronization failed:', error.message);
  process.exitCode = 1;
} finally {
  if (pool) {
    await pool.end().catch(() => {
      console.error('Database connection cleanup failed.');
      process.exitCode = 1;
    });
  }
}
