import { Router } from 'express';
import { AppError } from '../services/agentService.js';
import {
  findCandidateAgents,
  tryRouteQueue,
} from '../services/routingService.js';

const router = Router();

router.get('/candidates', async (req, res) => {
  const { skill, language, tier } = req.query;
  const candidates = await findCandidateAgents({
    requiredSkill: skill,
    language,
    callerTier: tier || 'REGULAR',
  });
  res.json(candidates);
});

router.post('/trigger', async (req, res) => {
  const { required_skill, language } = req.body ?? {};

  if (
    typeof required_skill !== 'string' ||
    required_skill.trim().length === 0
  ) {
    throw new AppError(
      'required_skill is required and must be a non-empty string.',
      400
    );
  }

  if (typeof language !== 'string' || language.trim().length === 0) {
    throw new AppError(
      'language is required and must be a non-empty string.',
      400
    );
  }

  const result = await tryRouteQueue(
    required_skill.trim().toUpperCase(),
    language.trim().toUpperCase()
  );

  res.json(result);
});

export default router;
