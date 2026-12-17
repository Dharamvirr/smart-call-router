import { Router } from 'express';
import {
  AppError,
  getAllAgents,
  getAgentById,
  createAgent,
  updateAgentStatus,
} from '../services/agentService.js';

const router = Router();

router.get('/', async (req, res) => {
  const { status, skill, language } = req.query;
  const agents = await getAllAgents({ status, skill, language });
  res.json(agents);
});

router.get('/:id', async (req, res) => {
  const agent = await getAgentById(req.params.id);
  if (!agent) {
    throw new AppError('Agent not found.', 404);
  }
  res.json(agent);
});

router.post('/', async (req, res) => {
  const { name, email, skills, languages, tier } = req.body ?? {};
  const createdAgent = await createAgent({
    name,
    email,
    skills,
    languages,
    tier,
  });
  res.status(201).json(createdAgent);
});

router.patch('/:id/status', async (req, res) => {
  const { status } = req.body ?? {};
  const updatedAgent = await updateAgentStatus(req.params.id, status);
  res.json(updatedAgent);
});

export default router;
