import { Router } from 'express';
import { getAnalyticsSummary } from '../services/analyticsService.js';

const router = Router();

router.get('/summary', async (_req, res) => {
  const summary = await getAnalyticsSummary();
  res.json(summary);
});

export default router;
