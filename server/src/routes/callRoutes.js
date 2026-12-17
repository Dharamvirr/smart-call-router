import { Router } from 'express';
import {
  createIncomingCall,
  getAllCalls,
  getCallById,
} from '../services/callService.js';
import { getAllQueuesStatus } from '../services/queueService.js';

const router = Router();

router.post('/incoming', async (req, res) => {
  const {
    caller_name,
    caller_phone,
    caller_tier,
    required_skill,
    language,
  } = req.body ?? {};

  const result = await createIncomingCall({
    caller_name,
    caller_phone,
    caller_tier,
    required_skill,
    language,
  });

  res.status(201).json(result);
});

router.get('/queues', async (_req, res) => {
  const queues = await getAllQueuesStatus();
  res.json(queues);
});

router.get('/', async (req, res) => {
  const { status, required_skill, language } = req.query;
  const calls = await getAllCalls({ status, required_skill, language });
  res.json(calls);
});

router.get('/:id', async (req, res) => {
  const call = await getCallById(req.params.id);
  res.json(call);
});

export default router;
