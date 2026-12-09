/**
 * Authorization guard — deny-by-default, role and record-scope enforcement
 * (contract §2.2, SDS §6.2, AC-F01-04/05/08/09).
 *
 * Every protected route must resolve the authenticated principal from trusted
 * server state and apply role/ownership checks before returning data or
 * executing writes. A hidden UI control is NOT authorization.
 */
import type { Request, Response, NextFunction } from "express";
import { AuthService } from "../services/auth";
import { SessionUser } from "../services/session";

export interface AuthenticatedRequest extends Request {
  user?: SessionUser;
}

export type Role = "BORROWER" | "CUSTODIAN";

/**
 * Protected route registry — TEST-F01-05/06/09 iterate this inventory so new
 * routes are automatically covered (contract §2.2: "Expand the
 * route-parameterized tests whenever a protected route is added").
 */
export const PROTECTED_ROUTES: ReadonlyArray<{
  method: "GET" | "POST" | "PATCH" | "DELETE";
  path: string;
  allowedRoles: ReadonlyArray<Role>;
}> = [
  { method: "GET", path: "/api/auth/me", allowedRoles: ["BORROWER", "CUSTODIAN"] },
  { method: "POST", path: "/api/auth/logout", allowedRoles: ["BORROWER", "CUSTODIAN"] },
  // F-02 / F-08 catalog routes: both roles read; Custodian creates/updates.
  { method: "GET", path: "/api/equipment", allowedRoles: ["BORROWER", "CUSTODIAN"] },
  { method: "GET", path: "/api/equipment/{equipmentId}", allowedRoles: ["BORROWER", "CUSTODIAN"] },
  { method: "POST", path: "/api/equipment", allowedRoles: ["CUSTODIAN"] },
  { method: "PATCH", path: "/api/equipment/{equipmentId}", allowedRoles: ["CUSTODIAN"] },
  { method: "POST", path: "/api/requests", allowedRoles: ["BORROWER"] },
  { method: "POST", path: "/api/request-bundles", allowedRoles: ["BORROWER"] },
  { method: "POST", path: "/api/requests/{requestId}/approve", allowedRoles: ["CUSTODIAN"] },
  { method: "POST", path: "/api/requests/{requestId}/reject", allowedRoles: ["CUSTODIAN"] },
  { method: "POST", path: "/api/requests/{requestId}/cancel", allowedRoles: ["BORROWER"] },
  { method: "POST", path: "/api/request-bundles/{bundleId}/approve", allowedRoles: ["CUSTODIAN"] },
  { method: "POST", path: "/api/request-bundles/{bundleId}/reject", allowedRoles: ["CUSTODIAN"] },
  { method: "POST", path: "/api/request-bundles/{bundleId}/cancel", allowedRoles: ["BORROWER"] },
  { method: "POST", path: "/api/requests/{requestId}/checkout", allowedRoles: ["CUSTODIAN"] },
  { method: "POST", path: "/api/request-bundles/{bundleId}/checkout", allowedRoles: ["CUSTODIAN"] },
  { method: "GET", path: "/api/loans", allowedRoles: ["BORROWER", "CUSTODIAN"] },
  { method: "GET", path: "/api/loans/{loanId}", allowedRoles: ["BORROWER", "CUSTODIAN"] },
  { method: "POST", path: "/api/loans/{loanId}/request-return", allowedRoles: ["BORROWER"] },
  { method: "POST", path: "/api/loan-bundles/{bundleId}/request-return", allowedRoles: ["BORROWER"] },
  { method: "POST", path: "/api/loans/{loanId}/return", allowedRoles: ["CUSTODIAN"] },
  { method: "POST", path: "/api/loan-bundles/{bundleId}/return", allowedRoles: ["CUSTODIAN"] },
  { method: "GET", path: "/api/requests", allowedRoles: ["BORROWER", "CUSTODIAN"] },
  { method: "GET", path: "/api/requests/{requestId}", allowedRoles: ["BORROWER", "CUSTODIAN"] },
  { method: "GET", path: "/api/notifications", allowedRoles: ["BORROWER", "CUSTODIAN"] },
  { method: "POST", path: "/api/notifications/{notificationId}/read", allowedRoles: ["BORROWER", "CUSTODIAN"] },
  { method: "DELETE", path: "/api/notifications", allowedRoles: ["BORROWER", "CUSTODIAN"] },
  { method: "GET", path: "/api/reports/summary", allowedRoles: ["CUSTODIAN"] },
  { method: "GET", path: "/api/reports/export", allowedRoles: ["CUSTODIAN"] },
];

export function createAuthMiddleware(auth: AuthService, cookieName: string) {
  /** Deny-by-default authentication guard (AC-F01-05). */
  async function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> {
    // Type-check the cookie before hashing: cookie-parser may decode JSON
    // cookies (`j%3A%7B%7D`) into objects; a non-string must deny (401), not
    // throw inside the digest (PR #22 review, P2-2 / TEST-F01-06).
    const raw = req.cookies?.[cookieName];
    const rawSessionId = typeof raw === "string" ? raw : undefined;
    const user = await auth.currentUser(rawSessionId);
    if (!user) {
      res.status(401).json({
        error: { code: "UNAUTHENTICATED", message: "Authentication required.", requestId: req.requestId },
      });
      return;
    }
    req.user = user;
    next();
  }

  /** Role guard (AC-F01-08, BR-04/BR-06). */
  function requireRole(...allowed: Role[]) {
    return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
      if (!req.user) {
        res.status(401).json({
          error: { code: "UNAUTHENTICATED", message: "Authentication required.", requestId: req.requestId },
        });
        return;
      }
      if (!allowed.includes(req.user.role)) {
        res.status(403).json({
          error: { code: "FORBIDDEN", message: "Access denied.", requestId: req.requestId },
        });
        return;
      }
      next();
    };
  }

  /**
   * Ownership guard for record-scope queries (AC-F01-09, BR-05).
   * Verifies the caller owns the target record before returning it; another
   * borrower's existing record yields 403 (not 404 — existence is not leaked).
   */
  async function verifyOwnership(
    req: AuthenticatedRequest,
    recordOwnerId: string,
  ): Promise<boolean> {
    return req.user?.id === recordOwnerId;
  }

  return { requireAuth, requireRole, verifyOwnership };
}

declare module "express-serve-static-core" {
  interface Request {
    requestId?: string;
  }
}
