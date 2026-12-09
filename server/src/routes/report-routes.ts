import { Router, type Response } from "express";
import type { AuthService } from "../services/auth";
import { createAuthMiddleware, type AuthenticatedRequest } from "../services/authz";
import { ReportingService, ReportingError, validateReportFilter, type ReportFilter } from "../services/reporting";

export function createReportRouter(auth: AuthService, cookieName: string, service: ReportingService): Router {
  const router = Router();
  const { requireAuth, requireRole } = createAuthMiddleware(auth, cookieName);

  router.get(
    "/reports/summary",
    requireAuth,
    requireRole("CUSTODIAN"),
    async (req: AuthenticatedRequest, res: Response, next) => {
      try {
        const filter: ReportFilter = validateReportFilter({
          category: req.query.category,
          from: req.query.from,
          to: req.query.to,
        });
        res.json({ data: await service.getSummary(filter) });
      } catch (error) {
        if (error instanceof ReportingError) {
          res.status(error.status).json({ error: { code: error.code, message: error.safeMessage, requestId: req.requestId } });
          return;
        }
        next(error);
      }
    },
  );

  router.get(
    "/reports/export",
    requireAuth,
    requireRole("CUSTODIAN"),
    async (req: AuthenticatedRequest, res: Response, next) => {
      try {
        const filter: ReportFilter = validateReportFilter({
          category: req.query.category,
          from: req.query.from,
          to: req.query.to,
        });
        const csv = await service.exportSummaryCsv(filter);
        const businessDate = new Date().toISOString().slice(0, 10);
        res.setHeader("Content-Type", "text/csv; charset=utf-8");
        res.setHeader("Content-Disposition", `attachment; filename="pewdiy-inventory-report-${businessDate}.csv"`);
        res.setHeader("Cache-Control", "no-store");
        res.status(200).send(csv);
      } catch (error) {
        if (error instanceof ReportingError) {
          res.status(error.status).json({ error: { code: error.code, message: error.safeMessage, requestId: req.requestId } });
          return;
        }
        next(error);
      }
    },
  );

  return router;
}
