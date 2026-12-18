import { Router } from 'express';
import {
  acceptCall,
  createIncomingCall,
  endCall,
  getAllCalls,
  getCallById,
  rejectCall,
} from '../services/callService.js';
import { getAllQueuesStatus } from '../services/queueService.js';
import { getCallHistory } from '../services/analyticsService.js';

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

router.get('/history', async (req, res) => {
  const { skill, sentiment, tier, status, search, limit } = req.query;
  const history = await getCallHistory({
    skill,
    sentiment,
    tier,
    status,
    search,
    limit,
  });
  res.json(history);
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

router.post('/:id/accept', async (req, res) => {
  const result = await acceptCall(req.params.id);
  res.json(result);
});

router.post('/:id/reject', async (req, res) => {
  const result = await rejectCall(req.params.id);
  res.json(result);
});

router.post('/:id/end', async (req, res) => {
  const { transcript } = req.body ?? {};
  const result = await endCall(req.params.id, { transcript });
  res.json(result);
});

export default router;
