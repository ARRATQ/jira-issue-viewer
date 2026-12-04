import { Router } from 'express';
import { asyncHandler } from '../lib/asyncHandler';
import { JiraClient } from '../lib/jira';
import { getJiraClientConfig } from '../services/config';
import { getQueryById } from '../services/savedQueries';
import { logAction } from '../services/audit';
import { fetchIssueAttachments, planExport } from '../services/attachmentExport';
import {
  ExportBusyError,
  cancelExportJob,
  getExportJob,
  listExportJobsFor,
  startExportJob,
  type ExportJob,
  toJobView,
} from '../services/exportJobs';

// Export des pièces jointes d'une requête, en tâche de fond. L'archive est
// construite sur le disque du serveur (voir services/exportJobs.ts), puis
// téléchargée via routes/downloads.ts.
//
// Deux montages, authMiddleware déjà appliqué :
// - 'admin' sous /api/admin (Admin › Requêtes) : exports complets, partagés
//   entre admins ;
// - 'own' sous /api/me (vue d'une requête, tous rôles) : chacun ne voit et ne
//   gère que ses propres exports.
// Dans les deux cas le contenu suit le rôle du lanceur : un USER n'exporte que
// les pièces jointes du rapporteur, comme dans le drawer.
type ExportScope = 'admin' | 'own';

export function createAttachmentExportsRouter(scope: ExportScope): Router {
  const router = Router();

  function visibleJobs(userId: string): ExportJob[] {
    return listExportJobsFor(scope === 'admin' ? 'admin' : { userId });
  }

  // Lance l'export de toutes les pièces jointes visibles des tickets d'une
  // requête. Les vérifications rapides sont faites ici pour renvoyer des
  // erreurs JSON ; la collecte des métadonnées Jira et la construction du zip
  // ont lieu dans la tâche.
  router.post(
    '/queries/:queryId/attachments-export',
    asyncHandler(async (req, res) => {
      const savedQuery = await getQueryById(req.params.queryId!);
      if (!savedQuery) {
        res.status(404).json({ error: 'Requête introuvable' });
        return;
      }
      if (!savedQuery.jql) {
        res.status(400).json({ error: "Aucune requête JQL n'est configurée pour cette vue" });
        return;
      }

      // Recherche non mise en cache : l'export doit refléter l'état actuel.
      const client = new JiraClient(await getJiraClientConfig());
      const { issues, total } = await client.searchIssues(savedQuery.jql);
      // Un export partiel serait trompeur pour la plateforme cible : on refuse
      // plutôt que d'omettre silencieusement des tickets.
      if (issues.length < total) {
        res.status(422).json({
          error: `La requête renvoie ${total} tickets, au-delà de la limite de ${issues.length} : affinez le JQL pour exporter en plusieurs fois.`,
        });
        return;
      }
      const role = req.user!.role;
      const keysWithAttachments = issues
        .filter((i) => (role === 'ADMIN' ? i.attachmentCounts.all : i.attachmentCounts.fromReporter) > 0)
        .map((i) => i.key);
      if (keysWithAttachments.length === 0) {
        res.status(404).json({ error: 'Aucune pièce jointe à exporter pour cette requête' });
        return;
      }

      let job;
      try {
        job = startExportJob({
          userId: req.user!.sub,
          role,
          queryId: savedQuery.id,
          queryName: savedQuery.name,
          jql: savedQuery.jql,
          loadEntries: async () => planExport(await fetchIssueAttachments(client, keysWithAttachments, role)),
          openStream: (a) => client.getAttachmentStream(a.contentUrl),
        });
      } catch (err) {
        if (err instanceof ExportBusyError) {
          res.status(409).json({ error: err.message });
          return;
        }
        throw err;
      }

      await logAction({
        userId: req.user!.sub,
        action: 'EXPORT_ATTACHMENTS',
        entityType: 'saved_query',
        entityKey: savedQuery.id,
        details: { jql: savedQuery.jql, issueCount: keysWithAttachments.length, jobId: job.id },
        req,
      });

      res.status(202).json(toJobView(job));
    }),
  );

  // État des exports visibles (en cours et terminés), interrogé
  // périodiquement pour afficher la progression.
  router.get('/attachments-exports', (req, res) => {
    res.json({ exports: visibleJobs(req.user!.sub).map(toJobView) });
  });

  // Annule un export en cours, ou supprime un export terminé et son fichier.
  // Un export hors de portée répond 404, comme un export inexistant.
  router.delete(
    '/attachments-exports/:id',
    asyncHandler(async (req, res) => {
      const job = getExportJob(req.params.id!);
      if (!job || !visibleJobs(req.user!.sub).includes(job) || !(await cancelExportJob(job.id))) {
        res.status(404).json({ error: 'Export introuvable' });
        return;
      }
      res.status(204).end();
    }),
  );

  return router;
}
