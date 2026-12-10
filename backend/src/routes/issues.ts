import { Router } from 'express';
import { authMiddleware } from '../middleware/auth';
import { asyncHandler } from '../lib/asyncHandler';
import { logAction } from '../services/audit';
import { isWorkStatus, markSeen, MAX_KEYS_PER_REQUEST, setWorkStatus } from '../services/issueTracking';

// Suivi des dossiers, indépendant des requêtes sauvegardées : un même
// dossier peut apparaître dans plusieurs vues et garde le même suivi.
export const issuesRouter = Router();

issuesRouter.use(authMiddleware);

const ISSUE_KEY = /^[A-Z][A-Z0-9_]*-\d+$/i;

function isIssueKey(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 100 && ISSUE_KEY.test(value);
}

// « Marquer comme lu » : une ou plusieurs clés de dossier.
issuesRouter.post(
  '/seen',
  asyncHandler(async (req, res) => {
    const keys: unknown = req.body?.keys;
    if (!Array.isArray(keys) || keys.length === 0 || keys.length > MAX_KEYS_PER_REQUEST || !keys.every(isIssueKey)) {
      res.status(400).json({ error: 'Liste de dossiers invalide' });
      return;
    }
    await markSeen(req.user!.sub, keys);
    res.status(204).end();
  }),
);

// Statut de traitement partagé ; status: null retire le suivi.
issuesRouter.put(
  '/:key/work-status',
  asyncHandler(async (req, res) => {
    const key = req.params.key;
    const status: unknown = req.body?.status;
    if (!isIssueKey(key)) {
      res.status(400).json({ error: 'Clé de dossier invalide' });
      return;
    }
    if (status !== null && !isWorkStatus(status)) {
      res.status(400).json({ error: 'Statut de suivi invalide' });
      return;
    }

    const workStatus = await setWorkStatus(key, req.user!.sub, status);

    await logAction({
      userId: req.user!.sub,
      action: 'SET_WORK_STATUS',
      entityType: 'issue',
      entityKey: key,
      details: { status },
      req,
    });

    res.json({ workStatus });
  }),
);
