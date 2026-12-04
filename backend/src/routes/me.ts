import { Router } from 'express';
import { authMiddleware } from '../middleware/auth';
import { createAttachmentExportsRouter } from './attachmentExports';

// Ressources propres à l'utilisateur connecté, tous rôles confondus.
export const meRouter = Router();

meRouter.use(authMiddleware);

// Export des pièces jointes d'une requête depuis sa vue : chacun ne voit que
// ses propres exports (voir routes/attachmentExports.ts).
meRouter.use(createAttachmentExportsRouter('own'));
