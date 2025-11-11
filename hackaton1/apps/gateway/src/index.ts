// apps/gateway/src/index.ts
import express, { NextFunction, Request, Response } from "express";
import morgan from "morgan";
import cors from "cors";
import dotenv from "dotenv";
import jwt from "jsonwebtoken";
import { createProxyMiddleware } from "http-proxy-middleware";
import axios from "axios";

dotenv.config();

const app = express();

/* =======================
   Config / ENV
======================= */
const FRONTEND_URL = (process.env.FRONTEND_URL || "http://localhost:5173").replace(/\/+$/, "");
const JWT_SECRET   = process.env.JWT_SECRET   || "dev_secret_change_me";
const AUTH_URL     = (process.env.AUTH_URL     || "http://localhost:4001").replace(/\/+$/, "");
const ITEM_URL     = (process.env.ITEM_URL     || "http://localhost:4002").replace(/\/+$/, "");
const HR_URL       = (process.env.HR_URL       || "http://localhost:4003").replace(/\/+$/, "");
const VAC_URL      = (process.env.VAC_URL      || "http://localhost:4004").replace(/\/+$/, ""); // <-- NUEVO
const PORT         = Number(process.env.PORT || 4000);

app.set("trust proxy", true);

/* =======================
   Middlewares base
======================= */
app.use(
  cors({
    origin: [FRONTEND_URL, "http://localhost:5173"],
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
    maxAge: 86400,
  })
);
app.use(morgan("dev"));

/* =======================
   Tipos
======================= */
type JwtUser = { id: string; email: string; role: "user" | "admin" };
declare global {
  namespace Express {
    interface Request { user?: JwtUser; }
  }
}

/* =======================
   Health básicos
======================= */
app.get("/health", (_req, res) => res.json({ ok: true, service: "gateway" }));
app.get("/live",   (_req, res) => res.status(200).send("OK"));
app.get("/ready",  (_req, res) => res.status(200).json({ ok: true }));

/* =======================
   Auth helpers
======================= */
function verifyToken(req: Request, res: Response, next: NextFunction) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : null;
  if (!token) return res.status(401).json({ error: "Token requerido" });
  try {
    const payload = jwt.verify(token, JWT_SECRET) as JwtUser;
    req.user = payload;
    next();
  } catch {
    return res.status(401).json({ error: "Token inválido" });
  }
}

async function adminGuard(req: Request, res: Response, next: NextFunction) {
  const header = req.headers.authorization || "";
  if (!header) return res.status(401).json({ error: "Token requerido" });
  try {
    const r = await axios.get(`${AUTH_URL}/me`, {
      headers: { Authorization: header },
      timeout: 4000,
    });
    const role = r.data?.user?.role;
    if (role !== "admin") return res.status(403).json({ error: "Requiere rol admin" });
    req.user = r.data.user;
    next();
  } catch (e: any) {
    const code = e?.response?.status || 500;
    res.status(code).json({ error: "Auth check failed", detail: e?.message });
  }
}

/* ====================================================================
   PROXIES (ANTES de express.json)
==================================================================== */

// /auth/* → auth-svc /*
app.use(
  "/auth",
  createProxyMiddleware({
    target: AUTH_URL,
    changeOrigin: true,
    pathRewrite: { "^/auth": "" },
    proxyTimeout: 10000,
    timeout: 12000,
  })
);

// /auth-admin/* → auth-svc /* (protegido)
app.use(
  "/auth-admin",
  adminGuard,
  createProxyMiddleware({
    target: AUTH_URL,
    changeOrigin: true,
    pathRewrite: { "^/auth-admin": "" },
    proxyTimeout: 10000,
    timeout: 12000,
  })
);

// /api/items/* → item-svc /items/*
app.use((req, res, next) => {
  if (req.path.startsWith("/api/items")) return verifyToken(req, res, next);
  next();
});
app.use((req: any, _res, next) => {
  if (req.path.startsWith("/api/items") && req.user) {
    req.headers["x-user-id"] = req.user.id;
    req.headers["x-user-role"] = req.user.role;
  }
  next();
});
app.use(
  "/api/items",
  createProxyMiddleware({
    target: ITEM_URL,
    changeOrigin: true,
    pathRewrite: (path) => path.replace(/^\/api\/items/, "/items"),
    proxyTimeout: 10000,
    timeout: 12000,
  })
);

// /api/hr/* → hr-svc  (/hr/*)
app.use((req, res, next) => {
  if (req.path.startsWith("/api/hr")) return verifyToken(req, res, next);
  next();
});
app.use((req: any, _res, next) => {
  if (req.path.startsWith("/api/hr") && req.user) {
    req.headers["x-user-id"] = req.user.id;
    req.headers["x-user-role"] = req.user.role;
  }
  next();
});
app.use(
  "/api/hr",
  createProxyMiddleware({
    target: HR_URL,
    changeOrigin: true,
    pathRewrite: { "^/api/hr": "/hr" },
    proxyTimeout: 10000,
    timeout: 12000,
  })
);

// *************** NUEVO: /api/vac/* → vac-svc (/vac/*) ***************
app.use((req, res, next) => {
  if (req.path.startsWith("/api/vac")) return verifyToken(req, res, next);
  next();
});
app.use((req: any, _res, next) => {
  if (req.path.startsWith("/api/vac") && req.user) {
    req.headers["x-user-id"] = req.user.id;
    req.headers["x-user-role"] = req.user.role;
  }
  next();
});
app.use(
  "/api/vac",
  createProxyMiddleware({
    target: VAC_URL,
    changeOrigin: true,
    // Reescribe /api/vac/... → /vac/...
    pathRewrite: { "^/api/vac": "/vac" },
    proxyTimeout: 10000,
    timeout: 12000,
  })
);

/* ====================================================================
   DESPUÉS de los proxys: JSON para endpoints propios del gateway
==================================================================== */
app.use(express.json());

/* =======================
   Utilitarios
======================= */
app.get("/whoami", verifyToken, async (req, res) => {
  try {
    const r = await axios.get(`${AUTH_URL}/me`, {
      headers: { Authorization: req.headers.authorization || "" },
      timeout: 4000,
    });
    return res.json(r.data);
  } catch (e: any) {
    const code = e?.response?.status || 500;
    return res.status(code).json({ error: "Auth check failed", detail: e?.message });
  }
});

/* =======================
   Health all / overview
======================= */
app.get("/health/all", async (_req, res) => {
  const out: any = { gateway: { ok: true }, auth: { ok: false }, items: { ok: false }, hr: { ok: false }, vac: { ok: false } };
  try {
    const r1 = await axios.get(`${AUTH_URL}/health`, { timeout: 3000 });
    out.auth = { ok: r1.status === 200, detail: r1.data };
  } catch (e: any) {
    out.auth = { ok: false, error: e?.message };
  }
  try {
    const r2 = await axios.get(`${ITEM_URL}/health`, { timeout: 3000 });
    out.items = { ok: r2.status === 200, detail: r2.data };
  } catch (e: any) {
    out.items = { ok: false, error: e?.message };
  }
  try {
    const r3 = await axios.get(`${HR_URL}/health`, { timeout: 3000 });
    out.hr = { ok: r3.status === 200, detail: r3.data };
  } catch (e: any) {
    out.hr = { ok: false, error: e?.message };
  }
  try {
    const r4 = await axios.get(`${VAC_URL}/health`, { timeout: 3000 });
    out.vac = { ok: r4.status === 200, detail: r4.data };
  } catch (e: any) {
    out.vac = { ok: false, error: e?.message };
  }
  res.json(out);
});

app.get("/admin/overview", adminGuard, async (_req, res) => {
  let users = { total: 0, admins: 0 };
  let itemsObj: { total: number } = { total: 0 };
  let employeesObj: { total: number } = { total: 0 };
  let vacReqObj: { total: number } = { total: 0 }; // <-- NUEVO

  try {
    const rUsers = await axios.get(`${AUTH_URL}/users`, { headers: { "x-internal": "1" }, timeout: 3000 });
    if (typeof rUsers.data?.total === "number") users.total = rUsers.data.total;
    if (typeof rUsers.data?.admins === "number") users.admins = rUsers.data.admins;
  } catch {}

  try {
    const rCount = await axios.get(`${ITEM_URL}/items/count`, { timeout: 3000 });
    const maybe = rCount.data?.total ?? rCount.data;
    if (typeof maybe === "number") itemsObj.total = maybe;
  } catch {
    try {
      const rList = await axios.get(`${ITEM_URL}/items`, { timeout: 3000 });
      if (Array.isArray(rList.data)) itemsObj.total = rList.data.length;
    } catch {}
  }

  try {
    const rEmp = await axios.get(`${HR_URL}/hr/employees/count`, { timeout: 3000 });
    const total = rEmp.data?.total ?? 0;
    if (typeof total === "number") employeesObj.total = total;
  } catch {}

  // Intentar leer conteo de solicitudes de vacaciones (si tu vac-svc expone /vac/requests/count)
  try {
    const rVac = await axios.get(`${VAC_URL}/vac/requests/count`, { timeout: 3000 });
    const totalVac = rVac.data?.total ?? 0;
    if (typeof totalVac === "number") vacReqObj.total = totalVac;
  } catch {}

  res.json({ users, items: itemsObj, employees: employeesObj, vacations: vacReqObj });
});

/* =======================
   404 + error handler
======================= */
app.use((_req, res) => res.status(404).json({ error: "Not Found" }));
app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
  console.error("[Gateway ERROR]", err);
  res.status(500).json({ error: "Gateway error", detail: err?.message || String(err) });
});

/* =======================
   Start
======================= */
app.listen(PORT, () => {
  console.log("Gateway on http://localhost:" + PORT);
});
